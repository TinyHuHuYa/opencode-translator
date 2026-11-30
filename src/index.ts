import type { Plugin } from "@opencode/plugin"
import { parseCommandArguments } from "./command"
import { normalizeOptions, PLUGIN_ID, type NormalizedOptions } from "./config"
import {
  applyTranslationIsolation,
  latestUserHasPrompt,
  readLatestCommandMetadata,
  TRANSLATION_METADATA_KEY,
  type RequestMessage,
  type TranslationPlan,
  type TranslationRequestTarget,
} from "./isolation"
import { isCompleteModel, ModelTracker } from "./model"
import { renderSystemPrompt, renderUserPrompt } from "./prompt"
import { createSessionGateway, createTranslateTool } from "./tool"

function buildCommandPlan(
  request: { to: string; from?: string; text: string },
  options: NormalizedOptions,
): TranslationPlan {
  return {
    system: renderSystemPrompt({
      to: request.to,
      text: request.text,
      terms: options.terms,
      styleGuide: options.styleGuide,
    }),
    prompt: renderUserPrompt({
      to: request.to,
      from: request.from,
      text: request.text,
    }),
    temperature: options.temperature,
  }
}

const setup: Plugin.Plugin["setup"] = async (ctx) => {
  if (
    !ctx ||
    typeof ctx.command?.transform !== "function" ||
    typeof ctx.tool?.transform !== "function" ||
    typeof ctx.session?.hook !== "function"
  ) {
    return
  }

  const options = normalizeOptions(ctx.options ?? {})
  const models = new ModelTracker()
  const gateway = createSessionGateway(ctx.session)
  const childPlans = new Map<string, TranslationPlan>()
  const pendingCommands = new Map<string, TranslationPlan>()
  const activeCommandSessions = new Set<string>()
  const disposers: Array<() => Promise<void> | void> = []

  const forgetSession = (sessionID: string) => {
    pendingCommands.delete(sessionID)
    childPlans.delete(sessionID)
    activeCommandSessions.delete(sessionID)
  }

  const translateTool = createTranslateTool({
    gateway,
    models,
    options,
    plans: {
      register: (sessionID, plan) => {
        childPlans.set(sessionID, plan)
      },
      release: (sessionID) => {
        childPlans.delete(sessionID)
      },
    },
  })

  const toolReg = await ctx.tool.transform((editor) => {
    editor.add(translateTool as Parameters<typeof editor.add>[0])
  })
  disposers.push(() => toolReg.dispose())

  const commandReg = await ctx.command.transform((editor) => {
    editor.add({
      name: options.command,
      description: `Translate text: /${options.command} <target> <text> or /${options.command} <source>:<target> <text>`,
      execute: async (invocation) => {
        const request = parseCommandArguments(invocation.prompt.text)
        const plan = buildCommandPlan(request, options)
        pendingCommands.set(invocation.sessionID, plan)
        try {
          await ctx.session.prompt({
            sessionID: invocation.sessionID,
            text: plan.prompt,
            delivery: invocation.delivery,
            metadata: {
              [TRANSLATION_METADATA_KEY]: request,
            },
          })
        } catch (error) {
          pendingCommands.delete(invocation.sessionID)
          throw error
        }
      },
    })
  })
  disposers.push(() => commandReg.dispose())

  const contextReg = await ctx.session.hook("context", (event) => {
    if (isCompleteModel(event.model)) {
      models.remember(event.sessionID, event.model)
    }

    const messages = event.messages as unknown as RequestMessage[]
    const metadataRequest = readLatestCommandMetadata(messages)
    let plan: TranslationPlan | undefined

    if (metadataRequest) {
      plan = buildCommandPlan(metadataRequest, options)
      pendingCommands.delete(event.sessionID)
    } else {
      const pending = pendingCommands.get(event.sessionID)
      if (pending && latestUserHasPrompt(messages, pending.prompt)) {
        plan = pending
        pendingCommands.delete(event.sessionID)
      }
    }

    if (!plan) {
      activeCommandSessions.delete(event.sessionID)
      return
    }

    activeCommandSessions.add(event.sessionID)
    applyTranslationIsolation(event as unknown as TranslationRequestTarget, plan)
  })
  disposers.push(() => contextReg.dispose())

  const generateReg = await ctx.session.hook("generate", (event) => {
    const plan = childPlans.get(event.sessionID)
    if (!plan) return
    applyTranslationIsolation(event as unknown as TranslationRequestTarget, plan)
  })
  disposers.push(() => generateReg.dispose())

  if (typeof ctx.tool.hook === "function") {
    const toolHookReg = await ctx.tool.hook("execute.before", (event) => {
      if (activeCommandSessions.has(event.sessionID) || childPlans.has(event.sessionID)) {
        throw new Error("Tools are disabled while translating.")
      }
    })
    disposers.push(() => toolHookReg.dispose())
  }

  if (typeof ctx.event?.subscribe === "function") {
    const controller = new AbortController()
    disposers.push(() => controller.abort())
    void (async () => {
      try {
        const stream = ctx.event.subscribe({
          types: [
            "session.model.selected",
            "session.deleted",
            "session.execution.succeeded",
            "session.execution.failed",
            "session.execution.interrupted",
          ],
          signal: controller.signal,
        })
        for await (const event of stream) {
          if (event.type === "session.model.selected") {
            const { sessionID, model } = event.data
            if (sessionID && isCompleteModel(model)) {
              models.remember(sessionID, model)
            }
          } else if (event.type === "session.deleted") {
            const { sessionID } = event.data
            if (sessionID) {
              forgetSession(sessionID)
              models.forget(sessionID)
            }
          } else if (
            event.type === "session.execution.succeeded" ||
            event.type === "session.execution.failed" ||
            event.type === "session.execution.interrupted"
          ) {
            const { sessionID } = event.data
            if (sessionID) {
              activeCommandSessions.delete(sessionID)
            }
          }
        }
      } catch {
        // Subscription aborted or ended during plugin unload.
      }
    })()
  }

  return async () => {
    const current = disposers.splice(0).reverse()
    for (const dispose of current) {
      try {
        await dispose()
      } catch {
        // Best-effort cleanup on unload.
      }
    }
    childPlans.clear()
    pendingCommands.clear()
    activeCommandSessions.clear()
    models.clear()
  }
}

export default {
  id: PLUGIN_ID,
  setup,
} satisfies Plugin.Plugin
