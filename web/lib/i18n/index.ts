import { en, type Dictionary } from './dictionaries/en'
import type { Language } from './config'
import type { BodyUnits } from '@/lib/units'

export type { Dictionary } from './dictionaries/en'
export type { Language } from './config'
export { DEFAULT_LANGUAGE } from './config'

const DICTIONARIES: Record<Language, Dictionary> = { en }

export function getDictionary(language: Language): Dictionary {
  return DICTIONARIES[language]
}

/**
 * Resolve a server-action error code to a localized message. Unknown values
 * (e.g. raw technical DB errors) pass through unchanged so nothing is hidden.
 */
export function tError(
  t: Dictionary,
  code: string | null | undefined,
  /** For errors that name a height or weight limit. */
  bodyUnits: BodyUnits = 'metric'
): string {
  if (!code) return ''
  const imperial = (t.units.imperialErrors as Record<string, string>)[code]
  if (bodyUnits === 'imperial' && imperial) return imperial
  return (t.errors as Record<string, string>)[code] ?? code
}
