/** The name of a plan the AI made: a short one, never a rule from its instructions. Pure. */

import { PLAN_ADVICE } from '@/lib/ai/safety/safety-prompt'

const MAX_LENGTH = 60
const MAX_WORDS = 9
const INSTRUCTION =
  /^(?:always|never|do not|don['’]?t|keep (?:at|one|the)|return|plan only|leave out|make sure|at (?:least|most)|start "?name|choose|output)\b|[.!?]$|\bthe user\b/i

const isName = (text: string) =>
  text.length > 0 && text.length <= MAX_LENGTH && text.split(/\s+/).length <= MAX_WORDS && !INSTRUCTION.test(text)

/** Safety advice, with the helplines it may hold, in front of a name. */
const ADVICE_FIRST = new RegExp(
  `^((?:${Object.values(PLAN_ADVICE).join('|')})(?: \\([^)]*\\))?)(?:\\s*[:.,–—-]\\s*(.*))?$`,
  'i'
)
/** Help that is needed now: such a name is never touched. */
const URGENT =
  /\b(?:988|911|112|crisis|suicid\w*|helplines?|hotlines?|emergency|medical (?:help|care|attention)|urgent\w*)\b/i
const MENTIONS_CARE =
  /\b(?:doctors?|physio\w*|physical therap\w*|gp|midwife|physician|clinician|medical\w*|health ?care)\b/i

/**
 * `said` when it is a name, else `plain`, with safety advice in front: the one that the
 * request calls for (`advice`), or a general one when the reply had some in other words.
 */
export function planName(said: string, plain: string, advice: string | null = null): string {
  if (said === plain || URGENT.test(said)) return said
  const [, exact, rest] = ADVICE_FIRST.exec(said) ?? []
  if (exact ? !rest || isName(rest) : isName(said)) return said
  const first = exact ?? advice ?? (MENTIONS_CARE.test(said) ? PLAN_ADVICE.any : null)
  return !first || ADVICE_FIRST.test(plain) ? plain : `${first}: ${plain}`
}
