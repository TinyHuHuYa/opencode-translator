import type { CommandRequest } from "./command"

export const TRANSLATION_METADATA_KEY = "opencodeTranslatorCommand"

export type RequestContentPart = {
  type: string
  text?: string
  [key: string]: unknown
}

export type RequestMessage = {
  id?: string
  role: string
  content: string | RequestContentPart[]
  metadata?: Record<string, unknown>
}

export type TranslationRequestTarget = {
  system: { type: "text"; text: string }[]
  messages: RequestMessage[]
  tools: Record<string, unknown>
  options: Record<string, unknown>
}

export type TranslationPlan = {
  system: string
  prompt: string
  temperature: number
}

export function isCommandMetadata(value: unknown): value is CommandRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length < 2 || keys.length > 3) return false
  if (typeof record.to !== "string" || !record.to) return false
  if (typeof record.text !== "string" || !record.text) return false
  if (keys.length === 3 && (typeof record.from !== "string" || !record.from)) return false
  return true
}

export function readLatestCommandMetadata(messages: readonly RequestMessage[]): CommandRequest | undefined {
  const latest = messages.at(-1)
  if (!latest || latest.role !== "user") return undefined
  const marker = latest.metadata?.[TRANSLATION_METADATA_KEY]
  if (!isCommandMetadata(marker)) return undefined
  return marker.from ? { to: marker.to, from: marker.from, text: marker.text } : { to: marker.to, text: marker.text }
}

export function latestUserHasPrompt(messages: readonly RequestMessage[], prompt: string): boolean {
  const latest = messages.at(-1)
  if (!latest || latest.role !== "user") return false
  if (typeof latest.content === "string") return latest.content === prompt
  if (!Array.isArray(latest.content)) return false
  return latest.content.some((part) => part?.type === "text" && part.text === prompt)
}

/**
 * Isolate a translation request from conversation history, tools, and any text
 * injected by other plugins (for example Superpowers' `<EXTREMELY_IMPORTANT>`
 * bootstrap block).
 *
 * Only the outbound model request is modified; the stored session is untouched.
 */
export function applyTranslationIsolation(
  request: TranslationRequestTarget,
  plan: TranslationPlan,
): void {
  request.system.splice(0, request.system.length, { type: "text", text: plan.system })

  const latest = request.messages.at(-1)
  const isolated: RequestMessage = {
    ...(latest?.role === "user" && latest.id ? { id: latest.id } : {}),
    role: "user",
    content: [{ type: "text", text: plan.prompt }],
  }
  request.messages.splice(0, request.messages.length, isolated)

  for (const key of Object.keys(request.tools)) {
    delete request.tools[key]
  }
  request.options.temperature = plan.temperature
}
