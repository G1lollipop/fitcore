/**
 * A model's JSON reply, also when it is inside a code fence or is the only entry
 * of a list, as Gemma writes it, or when only the end of a fence follows it, as
 * Gemini 3.1 Flash Lite sometimes does. Throws for anything that is not JSON; what the
 * values are is for the caller to check.
 */
export function parseModelJson(text: string): unknown {
  const value: unknown = JSON.parse(text.replace(/^\s*```(?:json)?/i, '').replace(/`+\s*$/, ''))
  if (!Array.isArray(value) || value.length !== 1) return value
  const [only] = value
  // A list of one Quick Log item is a list of items, which the parser reads as it is.
  return only && typeof only === 'object' && !('kind' in only) ? only : value
}
