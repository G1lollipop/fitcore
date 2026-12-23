const AMOUNT =
  '(?:half|halves|(?:a |one |two |three )?(?:thirds?|quarters?)|most|all|everything|part|some|a (?:little|bit|few bites)|\\d+ ?%|\\d ?/ ?\\d|(?:\\d+|a|one|two) bites?)'
/** "I only ate half", "we shared it": what the user did with it, not what is in it. */
const EATEN = new RegExp(
  `\\b(?:i|we)(?:['’]ve| have)? (?:(?:only|just|about|actually|really) )*(?:ate|eaten|had|drank|finished|left|shared)\\b[^.,;]*?\\b${AMOUNT}(?!\\w)(?! (?:an?|the) (?!meal|plate|bowl|portion|dish))`,
  'i'
)
/** Nothing but an amount: "only half", "half of it". */
const ALONE = new RegExp(
  `^(?:(?:only|just|about|it was|ate|had|eaten) )*(?:the |a )?${AMOUNT}(?: (?:of )?(?:it|this|that|the (?:meal|plate|bowl|portion|dish)|eaten|left))?[.!]?$`,
  'i'
)

/**
 * Whether a correction says how much was eaten. The new numbers then hold that amount, and
 * one that was chosen before must not be taken off again.
 */
export function saysHowMuch(words: string): boolean {
  const text = words.replace(/\s+/g, ' ').trim()
  return EATEN.test(text) || ALONE.test(text)
}
