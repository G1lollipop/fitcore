/**
 * The only ways of saying how much was eaten that count, each as the whole message. A miss
 * is harmless: the amount that was chosen stays, in sight. A wrong match takes it away and
 * the calories double. So no phrase with a food in it, and none that may be about one.
 */
const PHRASES = [
  // "I only ate half", "had about a third of it"
  /^(?:i(?:['’]ve| have)? )?(?:only |just )?(?:ate|eaten|had|drank|finished) (?:only |just |about )?(?:half|a third|a quarter|two thirds|three quarters|most|all|[1-9]\d%)(?: of it)?$/,
  // "I left half"
  /^i left (?:about )?half(?: of it)?$/,
  // "only half of it"
  /^(?:only |just |about )?(?:half|a third|a quarter)(?: of it)?$/,
  // "我只吃了一半", "吃了半碗"
  /^我?(?:只|就|大概|大约|差不多)?(?:吃|喝)了(?:大概|大约|差不多)?(?:一半|一小半|一大半|半[碗盘份杯]|[二三四五]分之[一二两三四]|[1-9]\d%)(?:左右)?$/,
  // "还剩一半"
  /^还?剩了?一半$/,
  // "我全吃了"
  /^我?全(?:部)?(?:吃|喝)(?:完)?了$/,
  /^一半$/,
]

/**
 * Whether a correction says how much was eaten and nothing else. The new numbers then hold
 * that amount, and one that was chosen before must not be taken off again.
 */
export function saysHowMuch(words: string): boolean {
  // Full-width digits and signs become plain ones.
  const said = words.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  const phrase = said.replace(/[.!。]+$/, '')
  return PHRASES.some((plain) => plain.test(phrase))
}
