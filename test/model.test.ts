import { expect, test } from "bun:test"
import { ModelTracker } from "../src/model"

test("returns the latest remembered model", async () => {
  const tracker = new ModelTracker()
  tracker.remember("session", { providerID: "a", id: "one" })
  tracker.remember("session", { providerID: "b", id: "two", variant: "fast" })
  expect(await tracker.resolve("session", async () => undefined)).toEqual({
    providerID: "b",
    id: "two",
    variant: "fast",
  })
})

test("keeps models isolated between sessions", async () => {
  const tracker = new ModelTracker()
  tracker.remember("first", { providerID: "a", id: "one" })

  await expect(tracker.resolve("second", async () => undefined)).rejects.toThrow("No active model found")
})

test("falls back to the session model loader when uncached", async () => {
  const tracker = new ModelTracker()
  expect(
    await tracker.resolve("session", async () => ({ providerID: "b", id: "new", variant: "high" })),
  ).toEqual({ providerID: "b", id: "new", variant: "high" })
})

test("ignores incomplete models", async () => {
  const tracker = new ModelTracker()
  tracker.remember("session", { providerID: "", id: "empty-provider" })

  await expect(
    tracker.resolve("session", async () => ({ providerID: "a", id: "" })),
  ).rejects.toThrow("No active model found")
})

test("forgets a session model", async () => {
  const tracker = new ModelTracker()
  tracker.remember("session", { providerID: "a", id: "one" })
  tracker.forget("session")

  await expect(tracker.resolve("session", async () => undefined)).rejects.toThrow("No active model found")
})

test("copies models when remembering and resolving", async () => {
  const tracker = new ModelTracker()
  const model = { providerID: "a", id: "one" }
  tracker.remember("session", model)
  model.providerID = "changed"

  const resolved = await tracker.resolve("session", async () => undefined)
  expect(resolved).toEqual({ providerID: "a", id: "one" })
  resolved.id = "changed"
  expect(await tracker.resolve("session", async () => undefined)).toEqual({ providerID: "a", id: "one" })
})

test("fails instead of choosing a global default", async () => {
  const tracker = new ModelTracker()
  await expect(tracker.resolve("missing", async () => undefined)).rejects.toThrow("No active model found")
})
