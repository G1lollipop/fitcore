/**
 * Whether a meal page may open by itself: not over a workout or another window, and not
 * while the user is writing in the log bar, where the next words would be lost.
 */
export const pageIsFree = (writing: boolean): boolean =>
  !writing && !document.querySelector('[data-covers-today], [role=dialog]:not([data-meal-page])')
