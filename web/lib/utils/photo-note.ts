/**
 * What is left of the log bar's text without the note a photo was sent with, or
 * `null` when the note is no longer there. Words may have been added before or
 * after it; a word that only begins or ends like the note is another word.
 */
export function withoutNote(text: string, note: string): string | null {
  if (!note) return null
  const start = text.trimStart()
  if (start.startsWith(note)) {
    const rest = start.slice(note.length)
    // The end stays as it is: the user may be in the middle of typing.
    if (/^[,;.!?]?(\s|$)/.test(rest)) return rest.replace(/^[\s,;.!?]+/, '')
  }
  const end = text.trimEnd()
  if (end.endsWith(note)) {
    const rest = end.slice(0, -note.length)
    if (/\s$/.test(rest)) return rest.replace(/[\s,;]+$/, '')
  }
  return null
}
