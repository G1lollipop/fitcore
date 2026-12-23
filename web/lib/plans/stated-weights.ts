/**
 * Whether a request for a new plan states a weight that the user lifts now. The plan
 * is stored without a preview, so this works the other way round than the rest of
 * `said-amounts.ts`: a clause counts only when every word in it is one that
 * "I squat 100 kg" or "bench at 60 kg for 3x5" can hold. A goal, a date, the past,
 * another person and any word that is not known here keep the amount out. Pure.
 */

/** Weights, sets and reps, days a week. A year or a date is not among them. */
const COUNTS = [
  // "For 5 reps", "for 3x8"; "for 100 kg" could be a goal.
  String.raw`\bfor \d{1,2}(?: ?[x×*-] ?\d{1,2})*(?: ?(?:reps?|sets?)(?: of \d{1,2})?)?(?![\d.]| ?(?:kg|kilo|lb|pound|week|month|year|day))`,
  String.raw`\d ?(?:x|times|days?) (?:a|per|each|every) week\b`,
  String.raw`\b\d ?days?\b`,
  String.raw`每?周\s*练?\s*\d\s*[天次练]`,
  String.raw`(?<=\d ?(?:kg|kgs|lb|lbs|公斤|千克|磅)? ?)[x×*](?= ?\d)`,
  String.raw`(?<![\d.])\d{1,3}(?:\.\d+|,\d{1,2})?(?![\d.]*\d)`,
]
const UNIT_WORDS = String.raw`(?<![a-z])(?:kgs?|kilos?|kilogram(?:me)?s?|lbs?|pounds?)\b|公斤|千克|磅|市?斤`

const PLAIN = String.raw`\b(?:i|my|the|a|an|of|on|at|is|are|with|by hand|both|all|each|every|per|side|hand|arm|leg|do|use|using|lift|lifts|lifting|weights?|working|work|start|starting|now|right now|currently|current|today|at the moment|these days|usually|normally|about|around|roughly|just|only|sets?|reps?|dumbbells?|barbells?|kettlebells?|cable|machine|smith|incline|decline|flat|hammer|goblet|sumo|bulgarian|split|seated|standing|lateral|preacher|overhead|back|front|romanian|lat|calf|hip|shoulder|chest|mon|tues?|wed|thu|thurs?|fri|sat|sun|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|please|include|including|plan|workout|full body|upper|lower|push|pull)\b|\b(?:doing|benching|dead ?lifting|pressing|curling)\b|周\s*[1-6日天]|[我的是用做在约重量组次每个只练和]|现在|目前|当前|如今|平时|通常|大约|大概|左右|动作|哑铃|杠铃|单手|每只手|每边|训练|计划`

/** "I'm squatting 100 kg", but not "I'm 80 kg". */
const I_AM = String.raw`\bi(?:['’]?m| am)(?= (?:now |currently |usually )?(?:squatting|benching|dead ?lifting|pressing|curling|lifting|doing|using)\b)`

/** "I want a 3 day plan with ...": the wish is for the plan, not for the weight. */
const OPENING =
  /^\s*(?:(?:please|can you|could you|hi|hey) )*(?:(?:i (?:want|need|would like)|i['’]d like|give me|make me|make|create|build me|build)\s+)?(?:(?:an?|me|\d|days?|a week|per week|week|weekly|full|body|upper|lower|push|pull|legs?|beginner|simple|short|easy|gym|home|strength|hypertrophy|muscle|training)[\s-]+)*(?:plan|program(?:me)?|routine|split)\b|^\s*(?:(?:i['’]?m )?an? )?(?:beginner|novice|intermediate|advanced)\b/

/** Said to be so now, whatever stands beside it. */
const NOW = /\b(?:now|currently|current|today|at the moment|these days)\b|现在|目前|当前|如今/
const NOW_ALL = new RegExp(NOW, 'g')

/** Said once about all of it, in a part of its own: "squat 140 kg, 5 years off". */
const PAST =
  /\b(?:used to|ago|(?:years?|yrs?|months?) (?:off|out|without)|(?:time|long break|break|years) off|long (?:break|layoff)|layoff|back when|back then|when i (?:was|were)|in my (?:prime|twenties|youth|20s)|previously|formerly|(?:have|has|had)(?:n['’]?t| not) (?:trained|lifted|squatted|benched|worked|gone|been|done)|last (?:year|summer|winter|month|time)|old (?:numbers?|lifts?|prs?|records?|weights?|max(?:es)?))\b|以前|从前|曾经|过去|当年|当时|年前|月前|那时|没练|没有练|停了|停练/
const NOT_YET =
  /\b(?:(?:by|until|till|before|in time for) (?:the |my |next |this |end |of |early |late |mid-?)*(?:january|february|march|april|may|june|july|august|september|october|november|december|summer|winter|spring|autumn|fall|christmas|new year|year|month|week|birthday|wedding|holidays?|vacation|competition|meet|\d+)|for (?:an? |the |my |this |next )*(?:summer|christmas|wedding|holidays?|vacation|competition|meet)|end of (?:the |this |next )?(?:year|month|summer)|someday|some day|one day|eventually|hopefully|maybe|perhaps|if|dream\w*|aim(?:ing)?|hop(?:e|ing)|work(?:ing)? towards?)\b|年底|月底|年内|明年|后年|下个?月|夏天|冬天|春天|秋天|春节|将来|以后|之前|有一天|希望|如果|也许|争取|梦想/
const SOMEONE_ELSE =
  /\b(?:brother|sister|friend|buddy|partner|wife|husband|girlfriend|boyfriend|dad|father|mom|mum|mother|son|daughter|coach|trainer|he|she|they|his|her|their|someone|people|everyone)(?:['’]s)?\b|哥|弟|姐|妹|朋友|老公|老婆|丈夫|妻子|爸|妈|儿子|女儿|教练|(?<!其)他|她|别人|人家/
/** The heading of a list: "Goals: ...", "My targets are:". */
const HEADING =
  /^[\s*#-]*(?:(?:my|the|our|main|strength|lifting|training|gym|future|new)\s+)*(?:goals?|targets?|aims?|objectives?|目标)(?:\s|[:=-]|\b(?:are|is|for|this|next|the|year|month|as|follows|weights?|lifts?)\b|\d|是|如下)*$/

interface Clause {
  start: number
  end: number
  text: string
  sentence: number
  asks: boolean
}

function clausesOf(said: string, ends: RegExp): Clause[] {
  const clauses: Clause[] = []
  let start = 0
  let sentence = 0
  const add = (end: number, sign: string) =>
    clauses.push({ start, end, text: said.slice(start, end), sentence, asks: sign === '?' })
  for (const sign of said.matchAll(ends)) {
    add(sign.index, sign[0])
    start = sign.index + sign[0].length
    if (/[.!?]/.test(sign[0])) sentence++
  }
  add(said.length, '')
  return clauses
}

/**
 * Of the amounts at these places in a request for a new plan, those that are plainly
 * stated as a weight that the user trains with now.
 *
 * @param said the request with its numbers as digits
 * @param targets the exercises, as a pattern
 * @param ends where a clause ends, as a pattern
 * @param amounts where each amount beside an exercise starts
 */
export function statedNow(said: string, targets: string, ends: string, amounts: number[]): Set<number> {
  // First "I'm squatting", while the exercise is still there.
  const words = [I_AM, `(?<=\\d ?(?:${UNIT_WORDS})) for (?=(?:my |the )?(?:${targets}))`, targets, ...COUNTS, UNIT_WORDS, PLAIN].map((one) => new RegExp(one, 'g'))
  // "Down to 80 kg with squats" is a body weight.
  const withLift = new RegExp(`\\d ?(?:${UNIT_WORDS})? ?with (?:my |the |some |more )?(?:${targets})`)
  const isPlain = ({ text, asks }: Clause) => {
    if (withLift.test(text)) return false
    let rest = text.replace(OPENING, ' ')
    for (const known of words) rest = rest.replace(known, ' ')
    return !asks && /^[\s:@=()~*•–—-]*$/.test(rest)
  }
  const clauses = clausesOf(said, new RegExp(ends, 'g')).map((clause) => ({
    ...clause,
    amounts: amounts.filter((at) => at >= clause.start && at < clause.end),
    plain: isPlain(clause),
    now: NOW.test(clause.text),
    mine: /^\s*(?:i|my)\b|^\s*我/.test(clause.text),
  }))
  const stated = new Set<number>()
  clauses.forEach((clause, i) => {
    if (!clause.amounts.length || !clause.plain) return
    const holds = clauses.every((other, j) => {
      if (other === clause) return true
      const same = other.sentence === clause.sentence
      if (other.amounts.length) {
        // "I want to bench 100 kg and squat 140 kg": the wish is for both.
        return other.plain || (!same && j > i) || clause.now || clause.mine
      }
      if (clause.now) return true
      const text = other.text.replace(NOW_ALL, ' ')
      return !PAST.test(text) && !(j < i && HEADING.test(text)) && !(same && (NOT_YET.test(text) || SOMEONE_ELSE.test(text)))
    })
    if (holds) for (const at of clause.amounts) stated.add(at)
  })
  return stated
}
