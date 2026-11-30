import type { ModelRef } from "./result"

export type SessionModelRef = {
  providerID: string
  id: string
  variant?: string
}

export function toModelRef(model: SessionModelRef): ModelRef {
  return { providerID: model.providerID, modelID: model.id }
}

function copyModel(model: SessionModelRef): SessionModelRef {
  return model.variant !== undefined
    ? { providerID: model.providerID, id: model.id, variant: model.variant }
    : { providerID: model.providerID, id: model.id }
}

export function isCompleteModel(
  model: { providerID?: unknown; id?: unknown; variant?: unknown } | null | undefined,
): model is SessionModelRef {
  return typeof model?.providerID === "string" && model.providerID.length > 0 &&
    typeof model?.id === "string" && model.id.length > 0 &&
    (model.variant === undefined || typeof model.variant === "string")
}

export class ModelTracker {
  private readonly models = new Map<string, SessionModelRef>()

  remember(sessionID: string, model: SessionModelRef): void {
    if (!isCompleteModel(model)) return
    this.models.set(sessionID, copyModel(model))
  }

  forget(sessionID: string): void {
    this.models.delete(sessionID)
  }

  clear(): void {
    this.models.clear()
  }

  async resolve(
    sessionID: string,
    loadSessionModel: () => Promise<SessionModelRef | undefined>,
  ): Promise<SessionModelRef> {
    const remembered = this.models.get(sessionID)
    if (remembered) return copyModel(remembered)

    const loaded = await loadSessionModel()
    if (isCompleteModel(loaded)) {
      const model = copyModel(loaded)
      this.models.set(sessionID, model)
      return copyModel(model)
    }

    throw new Error("No active model found for session")
  }
}
