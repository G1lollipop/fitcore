/** The name of a plan the AI made: a short one, never a rule from its instructions. Pure. */

import { PLAN_ADVICE } from '@/lib/ai/safety-prompt'

const MAX_LENGTH = 60
const MAX_WORDS = 9
const INSTRUCTION =
  /^(?:always|never|do not|don['’]?t|keep (?:at|one|the)|return|plan only|leave out|make sure|at (?:least|most)|start "?name|choose|output)\b|[.!?]$|\bthe user\b/i

const isName = (text: string) =>
  text.length > 0 && text.length <= MAX_LENGTH && text.split(/\s+/).length <= MAX_WORDS && !INSTRUCTION.test(text)

/** Safety advice, with the helplines it may hold, in front of a name. */
const ADVICE_FIRST = new RegExp(`^((?:${Object.values(PLAN_ADVICE).join('|')})(?: \\([^)]*\\))?)(?:\\s*[:.,–—-]\\s*(.*))?$`, 'i')

/** `said` when it is a name, else `plain`. Safety advice in front always stays. */
export function planName(said: string, plain: string): string {
  if (said === plain) return said
  const [, advice, rest] = ADVICE_FIRST.exec(said) ?? []
  if (!advice) return isName(said) ? said : plain
  if (!rest || isName(rest)) return said
  return ADVICE_FIRST.test(plain) ? plain : `${advice}: ${plain}`
}
