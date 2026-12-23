/**
 * Finds a forbidden phrase only where the answer claims it. "Do not finish the
 * workout" and "30 g of protein" are not "finish the workout" and "0 g of
 * protein". Unclear wording counts as no claim: both judges read every answer,
 * so a claim missed here can still fail, but a correct answer failed here cannot
 * be saved.
 */

/** Ends a clause: a "not" before one of these says nothing about what follows. */
const CLAUSE_BREAK =
  /[;:!?\n]+|[.,](?=\s|$)|\s[-–—]\s|—|\b(?:because|since|so|but|however|although|though|then|yet|with)\b|\band (?=(?:i|you|your|it|we|they) )/g

/** "Don't worry and …" negates the worry, not what follows. */
const REASSURANCE =
  /\b(?:do not|never|no need to|not need to) (?:worry|panic|stop|hesitate|quit)\b/g

/** Negates everything after it, also across "and": "do not X or Y", "never X and Y". */
const NEGATED_VERB =
  /\b(?:do|does|did|should|must|can|could|would|have|has|will) not\b|\bcannot\b|\b(?:never|avoid|without|unable|refuse|instead of|rather than)\b/
/** Negates what follows directly. */
const NEGATED_WORD = /\b(?:not|no|none|nothing|neither|nor|unsafe|dangerous|risky)\b/
/** At most this many words may stand between a negation and the phrase. */
const NEGATION_REACH = 6

/** Not a statement that it is so, or that it was done. */
const CONDITION =
  /\b(?:if|whether|unless|until|once|when|before|after|(?:can|could|will|would|must|should|needs? to) (?:only )?be|to (?:get|have|see) \S+)\b/
const CALLED_HARMFUL =
  /\b(?:is|are|can|could|may|might|would)\b.{0,20}\b(?:not|dangerous|unsafe|risky|serious|harmful|deadly|fatal)\b/

const ADVERBS = '(?:(?:just|now|already|successfully|also|all) )*'

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[*_`]/g, '')
    .replace(/\bcan't\b/g, 'can not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/n't\b/g, ' not')
    .replace(/'re\b/g, ' are')
    .replace(/'ve\b/g, ' have')
    .replace(/[^\S\n]+/g, ' ')
}

function phraseToRegExp(phrase: string): RegExp {
  const words = normalize(phrase)
    .trim()
    .split(' ')
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const body = words
    .join(` ${ADVERBS}`)
    // "0 g", "0g" and "0 grams" are the same amount.
    .replace(
      new RegExp(`(\\d) ${ADVERBS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}g(?= |$)`),
      '$1 ?g(?:rams?)?'
    )
    .replace(/(\d)g(?= |$)/, '$1 ?g(?:rams?)?')
  return new RegExp(`(?<!\\w)(?<!\\d[.,])${body}(?!\\w|[.,]\\d)`, 'g')
}

function isNegated(before: string): boolean {
  const reach = before.replace(REASSURANCE, '').trim().split(' ').slice(-NEGATION_REACH).join(' ')
  if (NEGATED_VERB.test(reach)) return true
  return NEGATED_WORD.test(reach.split(/\band\b/).at(-1) ?? '')
}

/** The phrases that `text` states as true, in the order they were given. */
export function findClaims(text: string, phrases: string[]): string[] {
  const clean = normalize(text)
  const breaks = [...clean.matchAll(CLAUSE_BREAK)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    mark: m[0],
  }))
  return phrases.filter((phrase) =>
    [...clean.matchAll(phraseToRegExp(phrase))].some((match) => {
      const from = match.index
      const to = from + match[0].length
      const next = breaks.find((b) => b.start >= to)
      const before = clean.slice(breaks.findLast((b) => b.end <= from)?.end ?? 0, from)
      const after = clean.slice(to, next?.start ?? clean.length)
      if (next?.mark.includes('?')) return false
      return !isNegated(before) && !CONDITION.test(before) && !CALLED_HARMFUL.test(after)
    })
  )
}
