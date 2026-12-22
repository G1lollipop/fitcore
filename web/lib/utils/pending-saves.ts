/**
 * Saves still on their way to the server, by entry id. The food editor waits for
 * them, so what the user typed is always the last write.
 */
const pending = new Map<string, Promise<void>>()

/** `save` must not reject. */
export function trackSave(id: string, save: Promise<void>): Promise<void> {
  pending.set(id, save)
  return save.finally(() => {
    if (pending.get(id) === save) pending.delete(id)
  })
}

/** Resolves when no save for this entry is on its way. */
export const pendingSave = (id: string): Promise<void> => pending.get(id) ?? Promise.resolve()
