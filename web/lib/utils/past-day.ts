/** Wording that puts at least part of a sentence on the day before. */
export interface PastDayHint {
  /** The sentence is also about today, or about more than one part of a day. */
  mixed: boolean
  /** `HH:MM` to offer on that day. */
  time: string
}

const DAY =
  /\b(?:(yesterday|yesturday)(?:\s+(morning|afternoon|evening|night))?|last\s+(night|nite|evening))(['’]?s)?\b/gi

const TODAY =
  /\b(?:today|tonight|this\s+(?:morning|afternoon|evening)|(?:just|right)\s+now|just\s+(?:had|ate|did|finished|ran))\b/i

const EVENT =
  'breakfast|brunch|lunch|dinner|supper|snacks?|meals?|food|calories|workout|training|session|run|ride|walk|swim|gym|lift(?:ing)?|log|entry'
const COOKED = 'made|cooked|baked|prepped|prepared|bought|grilled|roasted'

/** Before the day: the words belong to a name, a place or a comparison. */
const NOT_A_TIME = /(?:\b(?:a|an|the|at|called|named|as|like|than|since|until|before)|["“«])\s*$/i
const FROM = /\b(?:from|of)\s+(?:the\s+)?$/i
/** "chili I made …": when the food was cooked, not when it was eaten. */
const COOKED_THEN = new RegExp(
  `(\\S+)\\s+(?:that\\s+|which\\s+)?(?:(?:i|we|he|she|they|you)\\s+)?(?:${COOKED})\\s+(?:it\\s+)?$`,
  'i'
)
const NOTHING_HAPPENED = /\b(?:skipped|missed|slept|did\s?n['’]?o?t|did not|never)\b/i
const ABOUT_LOGGING = /\b(?:log|logging|track|tracking|record|recording|enter|add)\b/i
const LEFT_OVER = /\b(?:left\s?-?overs?|rest\s+of|remaining|reheated|finished)\b/i

/** The part of the sentence around the day, up to the next pause. */
const before = (text: string) => text.split(/[,;:.!?\n]|\b(?:and|then|but|so|plus)\b/i).at(-1)!
const after = (text: string) => text.split(/[,;:.!?\n]|\b(?:and|then|but|so|plus)\b/i)[0]!

/** Whether a day named at this place says when something was eaten or done. */
function saysWhen(sentence: string, match: RegExpMatchArray): boolean {
  const start = match.index!
  const head = sentence.slice(0, start)
  const lead = before(head)
  const tail = after(sentence.slice(start + match[0].length))

  if (NOT_A_TIME.test(head)) return false
  if (NOTHING_HAPPENED.test(lead + tail) && !ABOUT_LOGGING.test(lead + tail)) return false

  if (match[4]) {
    // "last night's pizza" is food from then. "Last night's dinner" is the meal
    // itself, unless it is being eaten up now.
    if (!new RegExp(`^\\s+(?:${EVENT})\\b`, 'i').test(tail)) return false
    return !FROM.test(head) && !LEFT_OVER.test(lead + tail) && !/\b(?:for|again)\b/i.test(tail)
  }
  // "my run from yesterday", but not "pizza from yesterday".
  if (FROM.test(head)) {
    return (
      new RegExp(`\\b(?:${EVENT})\\s+(?:from|of)\\s+$`, 'i').test(head) && !LEFT_OVER.test(lead)
    )
  }
  const cooked = COOKED_THEN.exec(lead)
  return !cooked || /^(?:i|we|he|she|they|you|what|and)$/i.test(cooked[1]!)
}

/**
 * Whether a typed line says that it is about the day before. It only decides whether
 * moving the entries is offered, so doubtful wording counts. What clearly is about
 * today's food does not: leftovers, "the chili I made yesterday", a name.
 *
 * "Last night" just after midnight is the evening that ended with it, which is also
 * on the day before.
 */
export function pastDayHint(sentence: string): PastDayHint | null {
  const days = [...sentence.matchAll(DAY)].filter((match) => saysWhen(sentence, match))
  if (days.length === 0) return null

  const has = (words: string) => new RegExp(`\\b(?:${words})\\b`, 'i').test(sentence)
  const night = days.some((match) => match[3] || /evening|night/i.test(match[2] ?? ''))
  const early = has('breakfast|yesterday\\s+morning')
  const midday = has('brunch|lunch|yesterday\\s+afternoon')
  const late = night || has('dinner|supper')
  return {
    // "Eggs for breakfast and pizza last night" cannot all be from last night.
    mixed: TODAY.test(sentence) || (night && has('breakfast|brunch|lunch|morning|afternoon')),
    time:
      late && !early && !midday
        ? '19:00'
        : early && !midday && !late
          ? '08:00'
          : night
            ? '19:00'
            : '12:00',
  }
}
