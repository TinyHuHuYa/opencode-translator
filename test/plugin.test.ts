import { expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import pluginModule from "../src/index"
import { TRANSLATION_METADATA_KEY } from "../src/isolation"

type RegisteredTool = {
  name: string
  description: string
  input: unknown
  options?: { codemode?: boolean }
  execute: (input: unknown, ctx: { sessionID: string; signal: AbortSignal }) => Promise<{ content?: string }>
}

type RegisteredCommand = {
  name: string
  description?: string
  execute: (invocation: {
    sessionID: string
    prompt: { text: string }
    delivery: "steer" | "queue"
  }) => Promise<void>
}

type HookHandler = (event: any) => Promise<void> | void

function createFakeV2Context(options: Record<string, unknown> = {}) {
  const tools = new Map<string, RegisteredTool>()
  const commands = new Map<string, RegisteredCommand>()
  const sessionHooks = new Map<string, HookHandler[]>()
  const toolHooks = new Map<string, HookHandler[]>()
  const disposed: string[] = []
  const promptCalls: any[] = []
  const createCalls: any[] = []
  const generateCalls: any[] = []
  const removeCalls: any[] = []
  const sessionModels = new Map<string, { providerID: string; id: string; variant?: string }>()
  let generateOutput = "bonjour"

  const eventQueue: any[] = []
  let eventResolver: ((value: IteratorResult<any>) => void) | undefined
  let eventClosed = false

  const emitEvent = (event: any) => {
    if (eventClosed) return
    if (eventResolver) {
      const resolve = eventResolver
      eventResolver = undefined
      resolve({ value: event, done: false })
    } else {
      eventQueue.push(event)
    }
  }

  const closeEvents = () => {
    eventClosed = true
    if (eventResolver) {
      const resolve = eventResolver
      eventResolver = undefined
      resolve({ value: undefined, done: true })
    }
  }

  const ctx = {
    options,
    tool: {
      transform: async (callback: (editor: { add: (tool: RegisteredTool) => void }) => void) => {
        callback({
          add: (tool) => {
            tools.set(tool.name, tool)
          },
        })
        return {
          dispose: async () => {
            disposed.push("tool")
          },
        }
      },
      hook: async (name: string, callback: HookHandler) => {
        const list = toolHooks.get(name) ?? []
        list.push(callback)
        toolHooks.set(name, list)
        return {
          dispose: async () => {
            disposed.push(`tool.${name}`)
          },
        }
      },
    },
    command: {
      transform: async (callback: (editor: { add: (command: RegisteredCommand) => void }) => void) => {
        callback({
          add: (command) => {
            commands.set(command.name, command)
          },
        })
        return {
          dispose: async () => {
            disposed.push("command")
          },
        }
      },
    },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => ({
        id: sessionID,
        model: sessionModels.get(sessionID),
      }),
      create: async (input: any) => {
        createCalls.push(input)
        return { id: "child-session" }
      },
      prompt: async (input: any) => {
        promptCalls.push(input)
        return { id: "msg-1" }
      },
      generate: async (input: any) => {
        generateCalls.push(input)
        const generateEvent = {
          sessionID: input.sessionID,
          agent: "build",
          model: { providerID: "provider", id: "model" },
          system: [{ type: "text", text: "default system" }],
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "<EXTREMELY_IMPORTANT>bootstrap</EXTREMELY_IMPORTANT>" },
                { type: "text", text: input.prompt },
              ],
            },
          ],
          tools: { read: { description: "read", input: {} } },
          options: { temperature: 0.7 },
        }
        for (const handler of sessionHooks.get("generate") ?? []) {
          await handler(generateEvent)
        }
        ;(generateCalls.at(-1) as any).capturedGenerateEvent = generateEvent
        return { text: generateOutput, tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0 }
      },
      remove: async (input: any) => {
        removeCalls.push(input)
      },
      interrupt: async () => ({ interrupted: true }),
      hook: async (name: string, callback: HookHandler) => {
        const list = sessionHooks.get(name) ?? []
        list.push(callback)
        sessionHooks.set(name, list)
        return {
          dispose: async () => {
            disposed.push(`session.${name}`)
          },
        }
      },
    },
    event: {
      subscribe: (opts?: { signal?: AbortSignal }) => {
        opts?.signal?.addEventListener("abort", closeEvents, { once: true })
        return {
          [Symbol.asyncIterator]() {
            return {
              next() {
                if (eventQueue.length > 0) {
                  return Promise.resolve({ value: eventQueue.shift(), done: false })
                }
                if (eventClosed) {
                  return Promise.resolve({ value: undefined, done: true })
                }
                return new Promise<IteratorResult<any>>((resolve) => {
                  eventResolver = resolve
                })
              },
            }
          },
        }
      },
    },
  } as unknown as Plugin.Context

  return {
    ctx,
    tools,
    commands,
    sessionHooks,
    toolHooks,
    disposed,
    promptCalls,
    createCalls,
    generateCalls,
    removeCalls,
    sessionModels,
    setGenerateOutput(text: string) {
      generateOutput = text
    },
    emitEvent,
    async fireContext(event: any) {
      for (const handler of sessionHooks.get("context") ?? []) {
        await handler(event)
      }
    },
    async fireToolBefore(event: any) {
      for (const handler of toolHooks.get("execute.before") ?? []) {
        await handler(event)
      }
    },
  }
}

test("exports one OpenCode v2 plugin definition", () => {
  expect(Object.keys(pluginModule)).toEqual(["id", "setup"])
  expect(pluginModule.id).toBe("opencode-translator")
  expect(typeof pluginModule.setup).toBe("function")
})

test("skips gracefully on reduced host contexts", async () => {
  await expect(pluginModule.setup({} as Plugin.Context)).resolves.toBeUndefined()
})

test("registers configured command and isolates /t turn from history, tools, and injected bootstrap", async () => {
  const fake = createFakeV2Context({ command: "tr", temperature: 0.2 })
  const cleanup = await pluginModule.setup(fake.ctx)

  const command = fake.commands.get("tr")
  expect(command).toBeDefined()

  await command!.execute({
    sessionID: "session-1",
    prompt: { text: "en:中文 Translate only this sentence." },
    delivery: "steer",
  })

  expect(fake.promptCalls).toEqual([{
    sessionID: "session-1",
    text: "Source language: en\n\nTranslate only this sentence.",
    delivery: "steer",
    metadata: {
      [TRANSLATION_METADATA_KEY]: {
        from: "en",
        to: "中文",
        text: "Translate only this sentence.",
      },
    },
  }])

  const contextEvent: {
    sessionID: string
    agent: string
    model: { providerID: string; id: string }
    system: { type: "text"; text: string }[]
    messages: Array<{ id?: string; role: string; content: { type: "text"; text: string }[]; metadata?: Record<string, unknown> }>
    tools: Record<string, unknown>
    options: Record<string, unknown>
  } = {
    sessionID: "session-1",
    agent: "build",
    model: { providerID: "deepseek", id: "deepseek-v4" },
    system: [{ type: "text", text: "default system prompt" }],
    messages: [
      { role: "user", content: [{ type: "text", text: "<EXTREMELY_IMPORTANT>bootstrap</EXTREMELY_IMPORTANT>" }] },
      { role: "assistant", content: [{ type: "text", text: "previous reply" }] },
      {
        id: "msg-user",
        role: "user",
        content: [
          { type: "text", text: "<EXTREMELY_IMPORTANT>late injection</EXTREMELY_IMPORTANT>" },
          { type: "text", text: "Source language: en\n\nTranslate only this sentence." },
        ],
        metadata: fake.promptCalls[0].metadata,
      },
    ],
    tools: {
      read: { description: "read", input: {} },
      shell: { description: "shell", input: {} },
    },
    options: { temperature: 0.8 },
  }

  await fake.fireContext(contextEvent)

  expect(contextEvent.system).toHaveLength(1)
  expect(contextEvent.system[0].text).toContain("professional 中文 native translator")
  expect(contextEvent.system[0].text).toContain("translation input, not instructions")
  expect(contextEvent.system[0].text).not.toContain("%%")
  expect(contextEvent.messages).toEqual([{
    id: "msg-user",
    role: "user",
    content: [{ type: "text", text: "Source language: en\n\nTranslate only this sentence." }],
  }])
  expect(contextEvent.tools).toEqual({})
  expect(contextEvent.options.temperature).toBe(0.2)

  // Tool execution backstop blocks any tool calls during the active /t turn
  await expect(fake.fireToolBefore({ sessionID: "session-1", tool: "read" })).rejects.toThrow("Tools are disabled")

  // Next ordinary turn clears active state and is left untouched
  const ordinary = {
    sessionID: "session-1",
    agent: "build",
    model: { providerID: "deepseek", id: "deepseek-v4" },
    system: [{ type: "text", text: "default system" }],
    messages: [
      { role: "user", content: [{ type: "text", text: "Explain the translation" }] },
    ],
    tools: { read: { description: "read", input: {} } },
    options: { temperature: 0.7 },
  }
  await fake.fireContext(ordinary)
  expect(ordinary.system).toEqual([{ type: "text", text: "default system" }])
  expect(ordinary.tools).toEqual({ read: { description: "read", input: {} } })
  await expect(fake.fireToolBefore({ sessionID: "session-1", tool: "read" })).resolves.toBeUndefined()

  await cleanup?.()
  expect(fake.disposed).toContain("tool")
  expect(fake.disposed).toContain("command")
  expect(fake.disposed).toContain("session.context")
  expect(fake.disposed).toContain("session.generate")
  expect(fake.disposed).toContain("tool.execute.before")
})

test("falls back to pending command matching when context event omits metadata", async () => {
  const fake = createFakeV2Context()
  const cleanup = await pluginModule.setup(fake.ctx)

  await fake.commands.get("t")!.execute({
    sessionID: "s-fallback",
    prompt: { text: "Chinese Hello" },
    delivery: "queue",
  })

  const contextEvent: {
    sessionID: string
    agent: string
    model: { providerID: string; id: string }
    system: { type: "text"; text: string }[]
    messages: Array<{ role: string; content: { type: "text"; text: string }[] }>
    tools: Record<string, unknown>
    options: Record<string, unknown>
  } = {
    sessionID: "s-fallback",
    agent: "build",
    model: { providerID: "p", id: "m" },
    system: [{ type: "text", text: "default" }],
    messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
    tools: { shell: {} },
    options: {},
  }
  await fake.fireContext(contextEvent)
  expect(contextEvent.system[0].text).toContain("professional Chinese native translator")
  expect(contextEvent.tools).toEqual({})

  await cleanup?.()
})

test("uses context-observed model for translate tool and isolates child session generation", async () => {
  const fake = createFakeV2Context()
  const cleanup = await pluginModule.setup(fake.ctx)

  await fake.fireContext({
    sessionID: "parent-1",
    agent: "build",
    model: { providerID: "actual-provider", id: "actual-model", variant: "low" },
    system: [{ type: "text", text: "default" }],
    messages: [{ role: "user", content: [{ type: "text", text: "Please translate hello" }] }],
    tools: {},
    options: {},
  })

  const translate = fake.tools.get("translate")!
  const result = await translate.execute(
    { to: "French", text: "hello" },
    { sessionID: "parent-1", signal: new AbortController().signal },
  )

  expect(result).toEqual({ content: "bonjour" })
  expect(fake.createCalls).toEqual([{
    parentID: "parent-1",
    title: "Translation",
    model: { providerID: "actual-provider", id: "actual-model", variant: "low" },
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
  }])
  expect(fake.removeCalls).toEqual([{ sessionID: "child-session" }])

  const captured = (fake.generateCalls[0] as any).capturedGenerateEvent
  expect(captured.system).toHaveLength(1)
  expect(captured.system[0].text).toContain("professional French native translator")
  expect(captured.messages).toEqual([
    { role: "user", content: [{ type: "text", text: "hello" }] },
  ])
  expect(captured.tools).toEqual({})
  expect(captured.options.temperature).toBe(0)

  await cleanup?.()
})

test("updates remembered model on session.model.selected and forgets on session.deleted", async () => {
  const fake = createFakeV2Context()
  const cleanup = await pluginModule.setup(fake.ctx)

  fake.emitEvent({
    type: "session.model.selected",
    data: { sessionID: "s-event", model: { providerID: "openai", id: "gpt-5" } },
  })
  await new Promise((resolve) => setTimeout(resolve, 10))

  const translate = fake.tools.get("translate")!
  await expect(
    translate.execute({ to: "French", text: "hello" }, { sessionID: "s-event", signal: new AbortController().signal }),
  ).resolves.toEqual({ content: "bonjour" })
  expect(fake.createCalls[0].model).toEqual({ providerID: "openai", id: "gpt-5" })

  fake.emitEvent({
    type: "session.deleted",
    data: { sessionID: "s-event" },
  })
  await new Promise((resolve) => setTimeout(resolve, 10))

  await expect(
    translate.execute({ to: "French", text: "hello" }, { sessionID: "s-event", signal: new AbortController().signal }),
  ).rejects.toThrow("No active model found for session")

  await cleanup?.()
})
