/** Meals the AI was not sure about. Until they are saved they are only on this page. */
const unsaved = new Set<object>()

/** Another meal is waiting, until the function it returns is called. */
export function meanToSave(): () => void {
  const meal = {}
  unsaved.add(meal)
  return () => void unsaved.delete(meal)
}

/**
 * Whether the user may be taken to another page of the app. The browser asks about a
 * reload, but not about this. False when the user would rather keep the meal.
 */
export const mayLeaveMeals = (question: string): boolean =>
  unsaved.size === 0 || window.confirm(question)
