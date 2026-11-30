import type { Plugin } from "@opencode/plugin"
import { isTerms, PLUGIN_ID, type NormalizedOptions, type Terms } from "./config"
import type { TranslationPlan } from "./isolation"
import { isCompleteModel, ModelTracker, toModelRef, type SessionModelRef } from "./model"
import { renderSystemPrompt, renderUserPrompt } from "./prompt"
import { toPublicError, TranslationFormatError, validateTranslation } from "./result"

export type TranslateToolArgs = {
  to: string
  text: string
  from?: string
  title?: string
  summary?: string
  terms?: Terms
  styleGuide?: string
}

export const TRANSLATE_TOOL_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["to", "text"],
  properties: {
    to: { type: "string", minLength: 1, description: "Target language" },
    text: { type: "string", minLength: 1, description: "Text to translate" },
    from: { type: "string", description: "Source language; omit to auto-detect" },
    title: { type: "string", description: "Page title, as reference context" },
    summary: { type: "string", description: "Page summary, as reference context" },
    terms: {
      anyOf: [
        { type: "object", additionalProperties: { type: "string" } },
        { type: "array", items: { type: "string" } },
      ],
      description: "Preferred terms: { source: target } or a list to keep as written",
    },
    styleGuide: { type: "string", description: "Style guide for this call" },
  },
} as const

export type SessionGateway = {
  getSessionModel(sessionID: string): Promise<SessionModelRef | undefined>
  createChild(input: { parentID: string; model: SessionModelRef }): Promise<string>
  generateChild(input: { sessionID: string; prompt: string; signal?: AbortSignal }): Promise<string>
  deleteSession(sessionID: string): Promise<void>
  logCleanupFailure(sessionID: string, message: string): Promise<void>
}

export type CleanupLogger = {
  warn(message: string, extra?: Record<string, unknown>): void
}

export function createSessionGateway(
  session: Pick<Plugin.Context["session"], "get" | "create" | "generate" | "remove" | "interrupt">,
  logger: CleanupLogger = console,
): SessionGateway {
  return {
    async getSessionModel(sessionID) {
      const info = await session.get({ sessionID })
      if (!info || typeof info !== "object") throw new Error("OpenCode session request failed")
      return isCompleteModel(info.model)
        ? info.model.variant !== undefined
          ? { providerID: info.model.providerID, id: info.model.id, variant: info.model.variant }
          : { providerID: info.model.providerID, id: info.model.id }
        : undefined
    },

    async createChild(input) {
      const created = await session.create({
        parentID: input.parentID,
        title: "Translation",
        model: input.model,
        permissions: [{ action: "*", resource: "*", effect: "deny" }],
      })
      if (typeof created?.id !== "string" || !created.id) {
        throw new Error("OpenCode session request failed")
      }
      return created.id
    },

    async generateChild(input) {
      if (input.signal?.aborted) {
        throw new DOMException("Translation cancelled", "AbortError")
      }
      const onAbort = () => {
        void session.interrupt({ sessionID: input.sessionID }).catch(() => {})
      }
      input.signal?.addEventListener("abort", onAbort, { once: true })
      try {
        const result = await session.generate({
          sessionID: input.sessionID,
          prompt: input.prompt,
        })
        if (input.signal?.aborted) {
          throw new DOMException("Translation cancelled", "AbortError")
        }
        if (typeof result?.text !== "string") {
          throw new Error("OpenCode session request failed")
        }
        return result.text
      } finally {
        input.signal?.removeEventListener("abort", onAbort)
      }
    },

    async deleteSession(sessionID) {
      await session.remove({ sessionID })
    },

    async logCleanupFailure(sessionID, message) {
      logger.warn(`[${PLUGIN_ID}] ${message}`, { service: PLUGIN_ID, sessionID })
    },
  }
}

export type PlanRegistry = {
  register(sessionID: string, plan: TranslationPlan): void
  release(sessionID: string): void
}

export type TranslateToolDependencies = {
  gateway: SessionGateway
  models: ModelTracker
  options: NormalizedOptions
  plans?: PlanRegistry
}

export type TranslateToolContext = {
  readonly sessionID: string
  readonly signal?: AbortSignal
}

export type TranslateToolDefinition = {
  readonly name: "translate"
  readonly description: string
  readonly input: typeof TRANSLATE_TOOL_INPUT_SCHEMA
  readonly options: { readonly codemode: false }
  readonly execute: (
    args: unknown,
    context: TranslateToolContext,
  ) => Promise<{ readonly content: string }>
}

function validateArgs(raw: unknown): TranslateToolArgs {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Invalid to: expected a non-empty string")
  }
  const value = raw as Record<string, unknown>
  if (typeof value.to !== "string" || !value.to.trim()) {
    throw new Error("Invalid to: expected a non-empty string")
  }
  if (typeof value.text !== "string" || !value.text.trim()) {
    throw new Error("Invalid text: expected a non-empty string")
  }
  if (value.from !== undefined && typeof value.from !== "string") {
    throw new Error("Invalid from: expected a string")
  }
  if (value.title !== undefined && typeof value.title !== "string") {
    throw new Error("Invalid title: expected a string")
  }
  if (value.summary !== undefined && typeof value.summary !== "string") {
    throw new Error("Invalid summary: expected a string")
  }
  if (value.terms !== undefined && !isTerms(value.terms)) {
    throw new Error("Invalid terms: expected string[] or a string-to-string object")
  }
  if (value.styleGuide !== undefined && typeof value.styleGuide !== "string") {
    throw new Error("Invalid styleGuide: expected a string")
  }
  return {
    to: value.to,
    text: value.text,
    ...(value.from !== undefined ? { from: value.from } : {}),
    ...(value.title !== undefined ? { title: value.title } : {}),
    ...(value.summary !== undefined ? { summary: value.summary } : {}),
    ...(value.terms !== undefined ? { terms: value.terms } : {}),
    ...(value.styleGuide !== undefined ? { styleGuide: value.styleGuide } : {}),
  }
}

function publicToolError(error: unknown, model?: SessionModelRef): Error {
  if (error instanceof Error && (
    error.message === "No active model found for session" ||
    error.message.startsWith("Invalid to:") ||
    error.message.startsWith("Invalid text:") ||
    error.message.startsWith("Invalid from:") ||
    error.message.startsWith("Invalid title:") ||
    error.message.startsWith("Invalid summary:") ||
    error.message.startsWith("Invalid terms:") ||
    error.message.startsWith("Invalid styleGuide:")
  )) return error
  const publicError = toPublicError(error, model ? toModelRef(model) : undefined)
  if (error instanceof TranslationFormatError) {
    return new Error(publicError.message, { cause: error })
  }
  return publicError
}

async function logCleanupFailure(
  gateway: SessionGateway,
  sessionID: string,
  cleanupError: unknown,
): Promise<void> {
  const message = cleanupDiagnostic(cleanupError)
  try {
    await gateway.logCleanupFailure(sessionID, message)
  } catch (loggingError) {
    // A failed diagnostic sink cannot replace a translation result or primary error.
    void loggingError
  }
}

function cleanupDiagnostic(error: unknown): string {
  const prefix = "Failed to delete translation child session: "
  if (typeof error !== "object" || error === null) return `${prefix}cleanup failed`

  try {
    const value = error as { status?: unknown }
    if (typeof value.status === "number" && Number.isInteger(value.status) && value.status >= 100 && value.status <= 599) {
      return `${prefix}status=${value.status}`
    }
    return `${prefix}cleanup failed`
  } catch (summaryError) {
    void summaryError
    return `${prefix}cleanup failed`
  }
}

export function createTranslateTool(dependencies: TranslateToolDependencies): TranslateToolDefinition {
  return {
    name: "translate",
    description: "Translate text to the requested language. Return the tool result verbatim, without commentary.",
    input: TRANSLATE_TOOL_INPUT_SCHEMA,
    options: { codemode: false },
    async execute(rawArgs, context) {
      let childSessionID: string | undefined
      let model: SessionModelRef | undefined

      try {
        const args = validateArgs(rawArgs)
        model = await dependencies.models.resolve(context.sessionID, () =>
          dependencies.gateway.getSessionModel(context.sessionID),
        )
        childSessionID = await dependencies.gateway.createChild({
          parentID: context.sessionID,
          model,
        })
        const terms: Terms = args.terms ?? dependencies.options.terms
        const styleGuide = args.styleGuide ?? dependencies.options.styleGuide
        const prompt = renderUserPrompt({ to: args.to, text: args.text, from: args.from })
        const system = renderSystemPrompt({
          to: args.to,
          text: args.text,
          title: args.title,
          summary: args.summary,
          terms,
          styleGuide,
        })
        dependencies.plans?.register(childSessionID, {
          system,
          prompt,
          temperature: dependencies.options.temperature,
        })
        const rawText = await dependencies.gateway.generateChild({
          sessionID: childSessionID,
          prompt,
          signal: context.signal,
        })
        const translated = validateTranslation(args.text, rawText)
        return { content: translated }
      } catch (error) {
        throw publicToolError(error, model)
      } finally {
        if (childSessionID) {
          dependencies.plans?.release(childSessionID)
          try {
            await dependencies.gateway.deleteSession(childSessionID)
          } catch (cleanupError) {
            await logCleanupFailure(dependencies.gateway, childSessionID, cleanupError)
          }
        }
      }
    },
  }
}
