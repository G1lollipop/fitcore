// Word rules, no AI. Only plain statements count, a pause at a time: an amount with a food
// behind it ("some cheese", "half a chicken", "2% milk") says what was in the meal. What is
// not understood is left alone, and then an amount that was chosen before stays.

const AMOUNT =
  '(?:half|(?:a |one |two |three )?(?:thirds?|quarters?)|most|all|everything|part|some|the (?:whole|entire) (?:thing|meal|plate|bowl|portion|dish)|a (?:little|bit|few bites)|[1-9]\\d+ ?%|\\d ?/ ?\\d|(?:\\d+|a|one|two|three) bites?)'
const OF_IT = '(?: (?:of )?(?:it|this|that|the (?:meal|plate|bowl|portion|dish)))?'
const ADVERBS = '(?:(?:only|just|about|actually|really|roughly|maybe|around|almost|nearly) )*'
const REST = '(?: (?:left|eaten|on the plate|in the bowl))?(?: (?:because|since|so|but|as) .*)?'

/** "I only ate half", "had a third of it". */
const EATEN = new RegExp(
  `^(?:(?:and|but|so) )?(?:(?:i|we)(?:['’]ve| have)? )?${ADVERBS}(?:ate|eaten|had|drank|finished|left|shared) ${ADVERBS}${AMOUNT}${OF_IT}${REST}$`,
  'i'
)
/** Nothing but an amount: "only half", "half of it". */
const ALONE = new RegExp(`^(?:it was )?${ADVERBS}${AMOUNT}${OF_IT}${REST}$`, 'i')

const NUMBER = '[一二两兩三四五六七八九十\\d]+'
const ZH_AMOUNT = `(?:(?:一大|一小|大|小|一)?半|半[碗盘盤份杯]|${NUMBER}分之${NUMBER}|百分之${NUMBER}|[1-9]\\d+ ?[%％]|\\d/\\d|全部|一[点點]{1,2}|一些|(?:几|幾|${NUMBER})口)`
const ZH_ADVERBS = '(?:只有|只|就|才|仅|僅|大概|大约|大約|差不多|其实|其實|不到|其中|它的)*'
/** "我只吃了一半", "还剩一半". */
const ZH_EATEN = new RegExp(
  `^(?:我们|我們|我)?${ZH_ADVERBS}(?:把它)?${ZH_ADVERBS}(?:吃|喝|[还還]?剩)(?:掉|下)?了?${ZH_ADVERBS}${ZH_AMOUNT}(?:左右|而已|吧|了)*$`
)
/** "我全吃了", "都吃完了". */
const ZH_ALL = /^(?:我们|我們|我)?(?:把它)?(?:全部|全都|全|都)(?:吃|喝)(?:完|掉|光)?了$/
const ZH_ALONE = new RegExp(`^${ZH_ADVERBS}${ZH_AMOUNT}(?:左右|而已|吧)*$`)

/**
 * Whether a correction says how much was eaten, in English or Chinese. The new numbers then
 * hold that amount, and one that was chosen before must not be taken off again.
 */
export function saysHowMuch(words: string): boolean {
  const statements = words
    .split(/[.,;:!?\n，。；：！？、]+/)
    .map((statement) => statement.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  // Without a verb it only counts when nothing else was said: "low fat milk, half".
  if (statements.length === 1 && [ALONE, ZH_ALONE].some((rule) => rule.test(statements[0]!))) {
    return true
  }
  return statements.some((said) => [EATEN, ZH_EATEN, ZH_ALL].some((rule) => rule.test(said)))
}
