import { expect, test } from "bun:test"
import {
  applyTranslationIsolation,
  latestUserHasPrompt,
  readLatestCommandMetadata,
  TRANSLATION_METADATA_KEY,
  type RequestMessage,
  type TranslationRequestTarget,
} from "../src/isolation"

function userMsg(parts: string[], metadata?: Record<string, unknown>, id?: string): RequestMessage {
  return {
    ...(id ? { id } : {}),
    role: "user",
    content: parts.map((text) => ({ type: "text", text })),
    ...(metadata ? { metadata } : {}),
  }
}

function assistantMsg(text: string): RequestMessage {
  return { role: "assistant", content: [{ type: "text", text }] }
}

test("replaces system, drops history and injected parts, empties tools, and sets temperature", () => {
  const request: TranslationRequestTarget = {
    system: [{ type: "text", text: "default system" }, { type: "text", text: "extra instructions" }],
    messages: [
      userMsg(["<EXTREMELY_IMPORTANT>bootstrap</EXTREMELY_IMPORTANT>", "earlier question"]),
      assistantMsg("earlier answer"),
      userMsg(["<EXTREMELY_IMPORTANT>bootstrap</EXTREMELY_IMPORTANT>", "Translate this."], undefined, "msg-3"),
    ],
    tools: {
      read: { description: "read files" },
      shell: { description: "run commands" },
    },
    options: { temperature: 0.7 },
  }

  applyTranslationIsolation(request, {
    system: "translator system",
    prompt: "Translate this.",
    temperature: 0,
  })

  expect(request.system).toEqual([{ type: "text", text: "translator system" }])
  expect(request.messages).toEqual([
    { id: "msg-3", role: "user", content: [{ type: "text", text: "Translate this." }] },
  ])
  expect(request.tools).toEqual({})
  expect(request.options.temperature).toBe(0)
})

test("reads valid command metadata only from the newest user message", () => {
  const messages: RequestMessage[] = [
    userMsg(["old"], { [TRANSLATION_METADATA_KEY]: { to: "Chinese", text: "old" } }),
    assistantMsg("旧"),
    userMsg(["plain follow-up"]),
  ]
  expect(readLatestCommandMetadata(messages)).toBeUndefined()

  const active: RequestMessage[] = [
    ...messages,
    userMsg(["Source language: en\n\nHello"], {
      [TRANSLATION_METADATA_KEY]: { from: "en", to: "Chinese", text: "Hello" },
    }),
  ]
  expect(readLatestCommandMetadata(active)).toEqual({ from: "en", to: "Chinese", text: "Hello" })
})

test("rejects malformed or extra-field command metadata", () => {
  expect(
    readLatestCommandMetadata([
      userMsg(["Hi"], { [TRANSLATION_METADATA_KEY]: { to: "Chinese", text: "Hi", evil: "x" } }),
    ]),
  ).toBeUndefined()
  expect(
    readLatestCommandMetadata([
      userMsg(["Hi"], { [TRANSLATION_METADATA_KEY]: { to: "", text: "Hi" } }),
    ]),
  ).toBeUndefined()
})

test("checks exact prompt match on the latest user message", () => {
  const messages = [
    userMsg(["earlier"]),
    userMsg(["<EXTREMELY_IMPORTANT>bootstrap</EXTREMELY_IMPORTANT>", "Only this."]),
  ]
  expect(latestUserHasPrompt(messages, "Only this.")).toBeTrue()
  expect(latestUserHasPrompt(messages, "earlier")).toBeFalse()
  expect(latestUserHasPrompt([assistantMsg("Only this.")], "Only this.")).toBeFalse()
})
