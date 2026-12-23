/**
 * The amounts in what a user typed about their plan, and what the words around each
 * one say about it: to or by, up or down, and whether it is a weight to train with at
 * all. That last one needs evidence. A number counts only when it is tied to an
 * exercise, a lift or a change of load; a body weight, an age or a count is not, and
 * neither is anything unclear. A new plan asks for more: see `stated-weights.ts`. Pure.
 */

import type { NamedUnit } from '@/lib/units'
import { statedNow } from './stated-weights'

type Unit = NamedUnit | 'percent' | null

const CN_DIGITS = '零一二三四五六七八九'
const cnDigit = (char: string) => (char === '〇' ? 0 : char === '两' ? 2 : CN_DIGITS.indexOf(char))

/** 二十五 → 25, 一百二 → 120, 二点五 → 2.5. */
function chineseNumber(text: string): number {
  if (text === '半') return 0.5
  const [whole = '', part] = text.split('点')
  if (part) return Number(`${chineseNumber(whole)}.${[...part].map(cnDigit).join('')}`)
  if (!/[十百]/.test(whole)) return Number([...whole].map(cnDigit).join(''))
  let total = 0
  let digit: number | null = null
  let last = 1
  for (const char of whole) {
    if (char === '十' || char === '百') {
      last = char === '十' ? 10 : 100
      total += (digit ?? 1) * last
      digit = null
    } else {
      digit = cnDigit(char)
      if (digit === 0) last = 10 // 一百零五: what follows is not in tens.
    }
  }
  // 一百二 is 120, the way it is said.
  return total + (digit ?? 0) * (last === 100 ? 10 : 1)
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const WORD = `(?:${[...ONES, ...TENS, 'hundred'].join('|')})`
const ENGLISH = new RegExp(
  String.raw`\b(?:a )?${WORD}(?:(?:[ -]| and )${WORD})*(?: point ${WORD})?(?: and a half)?\b`,
  'g'
)

/** "one thirty five" and "a hundred and thirty five" → 135, "two and a half" → 2.5. */
function englishNumber(text: string): number {
  const half = text.endsWith(' and a half')
  const [whole = '', point] = text.replace(/ and a half$/, '').split(' point ')
  let total = 0
  for (const word of whole.split(/[ -]/)) {
    if (word === 'hundred') {
      total = (total || 1) * 100
      continue
    }
    const value = ONES.includes(word) ? ONES.indexOf(word) : TENS.includes(word) ? (TENS.indexOf(word) + 2) * 10 : null
    if (value === null) continue
    // "one thirty five": the way plates are counted.
    total = total > 0 && total < 10 && value >= 10 ? total * 100 + value : total + value
  }
  if (point) return Number(`${total}.${ONES.indexOf(point)}`)
  return total + (half ? 0.5 : 0)
}

/** The sentence with every number as digits. */
export function withDigits(text: string): string {
  return text
    // So that "20，5组" is not read as 20.5.
    .replace(/[，、]/g, '; ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/百分之([零〇一二两三四五六七八九十百]+(?:点[零一二三四五六七八九]+)?|\d+(?:\.\d+)?)/g, (_, n: string) =>
      ` ${/\d/.test(n) ? n : chineseNumber(n)}% `
    )
    // Half of it is left, except in "half as much more".
    .replace(/加一半|\bby half\b/g, (words) => (words === '加一半' ? '加50% ' : ' by 50% '))
    .replace(/减半|砍半|减?一半|\b(?:in|to) half\b/g, ' 到50% ')
    .replace(
      /(?<!周|星期|礼拜|第)[零〇一二两三四五六七八九十百]+(?:点[零一二三四五六七八九]+)?|半(?=公斤|千克|斤|磅)/g,
      (n) => String(chineseNumber(n))
    )
    .replace(ENGLISH, (n) => String(englishNumber(n)))
    // 两公斤半
    .replace(/(\d+)(公斤|千克|斤|磅)半/g, '$1.5$2')
}

const UNITS: [NamedUnit | 'percent', string][] = [
  ['kg', String.raw`(?:kgs?|kilos?|kilogram(?:me)?s?)\b|公斤|千克`],
  ['lb', String.raw`(?:lbs?|pounds?)\b|磅`],
  ['jin', String.raw`市?斤`],
  ['percent', String.raw`%|(?:percent|per cent|pct)\b`],
]
const MORE = String.raw`^[\s-]*(?:(?:more|extra|additional)\s+)?`
const UNIT_AFTER = UNITS.map(([unit, words]) => [unit, new RegExp(MORE + `(?:${words})`)] as const)

/** Where one thing that is said ends. */
const CLAUSE = String.raw`[.;,!?\n](?!\d)|\b(?:and|but|then|so)\b|然后|但是|而是|所以`
const CLAUSE_END = new RegExp(CLAUSE)

/** What a number counts when it is no weight. */
const COUNTED_AFTER =
  /^[\s-]*(?:(?:more|extra|additional|fewer|less)\s+)?(?:(?:sets?|reps?|rounds?|exercises?|workouts?|sessions?|days?|weeks?|wks?|months?|mins?|minutes?|hours?|hrs?|times?|secs?|seconds?|years?|yrs?|yo|arms?|legs?|hands?|degrees?|per set|rm|cm|km|k|miles?|k?cal|calories|g|am|pm|st|nd|rd|th|s)\b|\/|°|组|次|天|日|周|分|小时|岁|个|下|遍|月|号|点|秒|度|x\s*(?:a|per)\b)/
const COUNTED_BEFORE = /(?:\b(?:sets(?: of)?|set of|reps?|weeks?|days?|rpe|rir|age|aged)|组|周|星期|每组)\s*$|\d\s*(?:kgs?|kilos?|lbs?|pounds?)?\s+for\s+$/
/** "Squat for 12", "深蹲做到12": reps, unless it is more than anyone does. */
const REPS_BEFORE = /(?:(?<!\bgo )\bfor|做到?)\s*$/
/** "Squat 12, 10, 8 reps". */
const REPS_LIST = /^(?:\s*(?:[,;/]|and|or)\s*\d+)+\s*(?:reps?\b|次)/
/** "Rest 90 on squat". */
const REST = /(?<!\bthe )\brest(?:ing)?\b|休息/
/** "Add 20 push-ups". */
const REPS_OF = /^\s*(?:more\s+)?(?:(?:push|pull|chin|sit)[ -]?ups?|dips|crunches|burpees|俯卧撑|引体|卷腹)/
/** The clause is about the reps or sets themselves: "raise bench reps to 10". */
const ABOUT_COUNT = /(?<!\d\s?|\d-)\b(?:reps?|repetitions|sets)\b|次数|组数/
const WEIGHT_MARK = /(?:\b(?:at|with)|@|用|重量)\s*$/
const TIMES_AFTER = /^\s*[x×*]\s*\d/
const TIMES_BEFORE = /\d\s*[x×*]\s*$/
const RANGE = /^\s*(?:-|–|—|~|to|or|到|至)\s*$/

/** A weight that is no training weight: the body's, the heaviest at hand, or a record. */
const BODY =
  /\b(?:i weigh|weigh(?:ing|s)?|body ?weight|body ?fat|my (?:current )?weight(?! (?:on|for)\b)|weight is|los(?:e|ing)|gain(?:ing)?|muscle|fat)\b|\bweight:|\b(?:i['’]?m|i am) (?:(?:about|around|only|just|now|currently|roughly|a) )*\d|体重|体脂|身高|减重|减肥|增肌|减脂|瘦|我(?:今年|现在|目前|大概|有|是|才|只有)*\s*\d/
const BODY_AFTER = /^\s*(?:guy|man|woman|girl|boy|male|female|person|beginner|lifter|body)\b/
const AT_HAND =
  /\b(?:have(?! me| to)|has|got|owns?)\b.*(?:dumbbell|kettlebell|plate|weights\b)|\b(?:dumbbells|kettlebells|plates|weights) (?:only )?(?:up to|max|maximum|at most|go(?:es)? (?:up )?to)\b|(?:只有|最多|最重|不超过).*(?:哑铃|壶铃|杠铃片)|(?:哑铃|壶铃|杠铃片).*(?:只有|最多|最重|不超过)/
const RECORD = /\b(?:1 ?rm|max(?! out)|prs?|pb|personal best)\b|极限|最大重量/
/** What the user can or wants to lift one day. In a new plan nothing says that it is for now. */
const ONE_DAY = /\b(?:can|could|able to|want to|like to|goal|target|reach|hit|one day)\b|目标|达到|想要?(?:推|蹲|拉|卧推|深蹲|硬拉)|能(?:推|蹲|拉|卧推|深蹲|硬拉)/

const LIFTS = String.raw`\b(?:bench(?:es|ing)?|squats?|squatting|dead ?lift(?:s|ing)?|dedlifts?|rdls?|ohp|press(?:es|ing)?|(?<!in a )rows?|curls?|pull[ -]?downs?|push[ -]?downs?|pull[ -]?ups?|chin[ -]?ups?|push[ -]?ups?|dips?|lunges?|fly|flys|flies|flyes|raises|extensions?|crunch(?:es)?|shrugs?|thrusts?|snatch(?:es)?|cleans?|jerks?|kickbacks?|good ?mornings?|step[ -]?ups?|swings?|carry|carries|planks?|skull ?crushers?|face ?pulls?|pull ?overs?)\b|卧推|深蹲|硬拉|推举|推肩|肩推|推胸|划船|弯举|下拉|飞鸟|臂屈伸|提踵|腿举|平举|面拉|箭步蹲|弓步|引体|臀推|耸肩|卷腹|下压|前蹲|腿屈伸`
const ALL_LIFTS = String.raw`\b(?:everything|(?:all|each|every)(?: (?:the|my|other))? (?:lifts?|exercises?|weights?|sets?))\b|全部|所有|每个动作`
/** Enough only where a plan is there to be changed. */
const IN_A_PLAN = String.raw`\b(?:all|each|every|the weights?|(?<!my |body )weights|working weight|(?<!my |body ?)weight(?= (?:to|by|up|down)\b)|legs?|chest|shoulders?|arms?|triceps?|biceps?|calf|calves)\b|(?<!体)重量|都|每个|统一`

/** What may stand between an exercise and its amount. Any other word breaks the tie. */
const GAP = String.raw`\s|[\d.:x×*%@()+=~–—-]|\b(?:to|at|by|of|with|is|be|are|should|must|now|currently|usually|normally|up|down|from|between|or|on|about|around|only|just|roughly|go|going|use|using|start|starting|stay|keep|set|sets|rep|reps|make|it|the|my|a|an|per|each|both|all|side|hand|arm|leg|dumbbells?|barbells?|kettlebells?|cable|machine|working|weights?|for|this|next|week|today|not|heavier|lighter|higher|lower|more|less|another|extra|additional|add|added|plus|minus|increase|increased|raise|raised|reduce|reduced|decrease|drop|cut|kgs?|kilos?|lbs?|pounds?)\b|现在|目前|当前|平时|通常|大概|[加到减为是先每都改成换变的重轻量增提高升降低调整设定至再多少掉了点大约把从给个公斤千克磅动作组次做用按在上下和不要]`
const GAP_AFTER = String.raw`\s|\b(?:to|on|onto|off|from|for|in|of|at|with|more|less|extra|additional|heavier|lighter|the|my|all|each|every|both|dumbbells?|barbells?|kettlebells?|cable|machine|incline|decline|hammer|goblet|sumo|bulgarian|split|seated|standing|lateral|preacher|overhead|back|front|romanian|leg|lat|calf|hip|shoulder)\b|[的到给在做上每个]`

const NOT = new RegExp(
  String.raw`(?:\bnot|n['’]t|\b(?:dont|cant|wont|never|instead of|rather than|stop|quit)|不是|不要|不用|不想|别|不)(?:\s|\b(?:to|at|by|do|go|going|over|above|use|using|add|adding|raising|increasing|put|putting|set|make|it|be|more|than|with|up|the|my)\b|[加到用超过做再]|${LIFTS})*$`
)
/** "90 is too heavy": how it is now, not how it should be. */
const AS_IT_IS = /^\s*(?:(?:is|was|feels?|felt)\b|(?:way |far |much )?too\b|太)/
/** What may stand between "not 90" and the amount that is meant. */
const RATHER = /^(?:\s|[,;]|\b(?:but|rather|instead|to|at|use|make|it|just|only)\b|而是|但是|[是要用到就])*$/

const ABOUT = String.raw`(?:\s|\b(?:about|around|only|just|exactly|roughly|like|an?|some|on)\b|[~了上约])*$`
const TO = new RegExp(String.raw`(?:\b(?:to|at|is|be|make (?:it|that))|[@=到至成为设])` + ABOUT)
const WITH = new RegExp(String.raw`(?:\b(?:with|use|using)|[用是])` + ABOUT)
const BY = new RegExp(String.raw`\bby` + ABOUT)
const UP_VERB = /\b(?:increas(?:e|ed|ing)|rais(?:e|ed|ing)|bump(?:ed|ing)?)\b|(?<!\b(?:push|pull|step|chin|sit|warm)[ -]?)\bup\b|增加|提高|提升|上调|调高|加重/
const UP_RIGHT_BEFORE = new RegExp(String.raw`(?:\b(?:add|adding|added|another|extra|additional|more|plus|put|heavier(?: by)?|higher(?: by)?)|\+|[加多涨升])` + ABOUT)
const UP_AFTER = /^\s*(?:(?:more|heavier|extra|additional|higher|up)\b|重一?点)/
const DOWN_VERB =
  /\b(?:reduc(?:e|ed|ing)|decreas(?:e|ed|ing)|lower(?! (?:body|back))|drop(?:ped|ping)?(?! sets?)|minus|cut(?:ting)?|lighten|subtract|remove|deload(?:ing)?|take off)\b|(?<!\b(?:pull|push)[ -]?)\bdown\b|减|降|下调|调低|去掉/
const DOWN_RIGHT_BEFORE = new RegExp(String.raw`(?:\b(?:less|lighter(?: by)?)|(?:^|\s)-|[少轻])` + ABOUT)
const DOWN_AFTER = /^\s*(?:less|lighter|off|lower(?! body)|down|away)\b|^\s*轻/
const TAKE = /\btak(?:e|ing)\b/
const TAKEN = /^[^.;,]*?\b(?:off|from|away)\b/

/** A load change without an exercise: "add 5 kg", "5 kg lighter", "take 5 off". */
const PLEASE = String.raw`^(?:\s|\b(?:please|also|now|ok|okay|just|can|could|you|i|want|let['’]?s|lets|to|this|week)\b|[请再也先给我想]|这周|本周)*`
const LOAD_CHANGE = new RegExp(
  PLEASE + String.raw`(?:\b(?:add|increase|raise|reduce|decrease|lower|deload|take|take off|minus|go (?:up|to)|use|start (?:with|at)|start)\b|[加用]|增加|提高|提升|上调|调[高低到]|降低|减少)`
)
/** "Make that 95", "no, 95", "95 instead": about the amount given before. */
const CORRECTION =
  /^(?:\s|\b(?:no|nope|sorry|wait|actually|ok|okay|oh|rather|instead|better|please|well|just|only|i|mean|meant|make|do|say|that|it|to|let['’]?s)\b|[不那就要用做]|还是|改成|改为|改到|算了)*$/
/** "Squat is too light, make it 110": the exercise is in the part before. */
const TOO_LIGHT = /\btoo (?:light|easy|heavy|hard)\b|太[轻重]/
const MAKE_IT = /^\s*(?:(?:so|please)\s+)*(?:make (?:it|that)|go to|use|改[成为到]|调到|换成)\s*$/
const NOTHING_MORE = /^(?:\s|\b(?:instead|please|then|rather|for|now)\b|吧|[。])*$/

export interface SaidAmount {
  value: number
  unit: Unit
  /** `to` a weight or a share of it, or `by` an amount. `null`: the words do not say. */
  kind: 'to' | 'by' | null
  /** Of a `by`; `null` when the words do not say, or say both. */
  up: boolean | null
  /** It is a weight to train with: see the top of this file. */
  tied: boolean
  /** Said to be the wrong one, or the one until now: "not 90", "from 60 to 65". */
  refused: boolean
  /**
   * In a new plan: it stands beside an exercise, but nothing says that the user lifts
   * it now, such as a goal, a date, an old record or a range. Then it is not tied.
   */
  notNow: boolean
  /** The amount given before that this one corrects. */
  corrects: SaidAmount | null
  /** The other end of "60-65 kg", when this is the second one. */
  rangeFrom: SaidAmount | null
}

export interface AmountContext {
  /** There is a plan to change. Without one only an amount for an exercise counts. */
  changes: boolean
  /** The names of the exercises it can be about, besides the usual lifts. */
  exercises?: string[]
  /** The user's requests before it in the same review, oldest first. */
  earlier?: string[]
}

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')

/** The names as a pattern, longest first. A name of one or two letters says nothing. */
function namesPattern(names: string[]): string {
  const known = new Set(
    names.map((name) => withDigits(name.replace(/\(.*?\)/g, '')).trim()).filter((name) => /[a-z]{3}|\p{Script=Han}{2}/u.test(name))
  )
  return [...known]
    .sort((a, b) => b.length - a.length)
    .slice(0, 100)
    .map((name) => `(?<![a-z])${escaped(name)}(?:s|es)?(?![a-z])`)
    .join('|')
}

/** Every number that can be an amount of weight or a percentage, with what is said about it. */
export function saidAmounts(text: string, { changes, exercises = [], earlier = [] }: AmountContext): SaidAmount[] {
  const said = withDigits(text)
  const targets = [LIFTS, ALL_LIFTS, changes ? IN_A_PLAN : '', namesPattern(exercises)].filter(Boolean).join('|')
  const TIED_BEFORE = new RegExp(`(?:${targets})(?:${GAP})*$`)
  const TIED_AFTER = new RegExp(`^(?:${GAP_AFTER})*(?:${targets})`)
  const prior = changes ? lastAmount(earlier, exercises) : null

  type Found = SaidAmount & { from: number; end: number; other: boolean; beside: boolean }
  const found: Found[] = []
  // A comma is a decimal sign only right before a unit: "3, 5" can be two numbers.
  for (const match of said.matchAll(/\d+(?:\.\d+|,\d{1,2}(?=\s*(?:kg|kilo|lb|公斤|千克|斤|磅)))?/g)) {
    const from = match.index
    const to = from + match[0].length
    const value = Number(match[0].replace(',', '.'))
    const rest = said.slice(to)
    const [unit, unitText] = UNIT_AFTER.map(([name, words]) => [name, words.exec(rest)?.[0]] as const).find(
      ([, words]) => words !== undefined
    ) ?? [null, '']
    const end = to + unitText!.length
    const before = said.slice(0, from).split(CLAUSE_END).at(-1)!
    const after = said.slice(end).split(CLAUSE_END)[0]!
    const clause = before + match[0] + unitText + after
    // What was said right before this clause.
    const earlierPart = said.slice(0, from - before.length).split(CLAUSE_END).filter((part) => part.trim()).at(-1) ?? ''

    const counted =
      unit === null &&
      (COUNTED_AFTER.test(rest) ||
        COUNTED_BEFORE.test(before) ||
        (REPS_BEFORE.test(before) && value <= 30) ||
        REPS_LIST.test(rest) ||
        REST.test(clause) ||
        REPS_OF.test(rest) ||
        (ABOUT_COUNT.test(clause) && !WEIGHT_MARK.test(before)) ||
        (TIMES_AFTER.test(rest) && value <= 20) ||
        (TIMES_BEFORE.test(said.slice(0, from)) && value <= 30))
    const notToTrain =
      BODY.test(clause) || BODY_AFTER.test(after) || RECORD.test(clause) || AT_HAND.test(clause) ||
      (!changes && ONE_DAY.test(clause))

    const last = found.at(-1)
    const gap = last ? said.slice(last.end, from) : ''
    const isOld = /(?:\bfrom|从)\s*$/.test(before) && /^\s*(?:to\b|[加减升降]?[到至]|提高到|改[成为到])/.test(after)
    const range = !!last && (!last.refused || !changes) && RANGE.test(gap)
    const instead = !!last?.refused && RATHER.test(gap)

    const moreBeforeUnit = /^[\s-]*(?:more|extra|additional)\b/.test(rest)
    const up = UP_VERB.test(before) || UP_RIGHT_BEFORE.test(before) || moreBeforeUnit || UP_AFTER.test(after)
    const down =
      DOWN_VERB.test(before) || DOWN_RIGHT_BEFORE.test(before) || DOWN_AFTER.test(after) ||
      (TAKE.test(before) && TAKEN.test(after))
    const says = moreBeforeUnit || UP_AFTER.test(after) || DOWN_AFTER.test(after)
    let kind: SaidAmount['kind'] =
      !says && (TO.test(before) || (unit === 'percent' && /^\s*(?:of\b|的)/.test(after))) ? 'to'
        : up || down || BY.test(before) ? 'by'
          : WITH.test(before) ? 'to' : null
    let direction = kind === 'by' && up !== down ? up : null
    if (kind === 'by' && !up && !down) {
      // "Increase bench, squat and deadlift by 5 kg".
      const sentence = said.slice(0, from).split(/[.;!?\n](?!\d)/).at(-1)!
      if (UP_VERB.test(sentence) !== DOWN_VERB.test(sentence)) direction = UP_VERB.test(sentence)
    }

    const right = TIED_AFTER.test(after)
    let tied =
      TIED_BEFORE.test(before) ||
      // "2 bench days": a small number before an exercise is more likely a count.
      (right && (unit !== null || kind !== null || value > 12 || (last?.kind === 'by' && !before.trim())))
    // In a new plan nothing can be looked at before it is stored: "bench 3" is not clear.
    if (!changes && unit === null && kind === null && value <= 12) tied = false

    let corrects: SaidAmount | null = null
    if (changes && !tied) {
      if (prior && CORRECTION.test(before) && NOTHING_MORE.test(after)) {
        corrects = prior
        tied = true
      } else {
        tied =
          (MAKE_IT.test(before) && TOO_LIGHT.test(earlierPart) && new RegExp(targets).test(earlierPart)) ||
          (unit !== null && LOAD_CHANGE.test(before)) ||
          (kind === 'by' && LOAD_CHANGE.test(before)) ||
          (kind === 'by' && says && /^\s*$/.test(before) && (unit !== null || prior !== null))
      }
    }

    // "Add 5 to bench and 10 to squat", "not 90 but 80", "60 to 65".
    if (last && (range || instead)) {
      tied ||= last.tied
      if (range || kind === null) [kind, direction] = [last.kind, last.up]
    } else if (last?.kind === 'by' && direction === null && !(up && down) &&
      (kind === 'by' || (kind === null && right && !before.trim()))) {
      ;[kind, direction] = ['by', last.up]
    }
    if (range && last) {
      if (counted) last.other = true
      else if (unit !== null && last.unit === null) last.unit = unit
      last.tied ||= tied
    }

    found.push({
      value, unit, kind, up: direction, tied, corrects, from, end, notNow: false,
      // Worth a word when nothing comes of it. "I'm 80 kg" is not.
      beside:
        !counted && unit !== 'percent' && (TIED_BEFORE.test(before) || !(BODY.test(clause) || BODY_AFTER.test(after))) &&
        (unit !== null ? new RegExp(targets).test(clause) : value > 20 && value < 1000 && (tied || TIED_BEFORE.test(before))),
      refused: NOT.test(before) || isOld || AS_IT_IS.test(after),
      rangeFrom: range ? last! : null,
      other: counted || notToTrain || (range && last!.other && unit === null),
    })
  }
  if (!changes) {
    const beside = found.filter((amount) => amount.beside)
    const stated = statedNow(said, targets, CLAUSE, beside.map(({ from }) => from))
    for (const amount of beside) {
      const inRange = [amount.rangeFrom, ...found.filter((one) => one.rangeFrom === amount)].some((one) => one && !(one as Found).other)
      if (amount.tied && !amount.other && !amount.refused && !inRange && amount.kind !== 'by' && stated.has(amount.from)) continue
      Object.assign(amount, { tied: false, notNow: true, other: false })
    }
    for (const amount of found) if (!amount.beside && amount.unit !== 'percent') amount.tied = false
  }
  return found.filter((amount) => !amount.other)
}

/** The amount that "make that 95" is about: the last one given, if it was a weight. */
function lastAmount(earlier: string[], exercises: string[]): SaidAmount | null {
  for (let i = earlier.length - 1; i >= 0; i--) {
    if (!/\d/.test(withDigits(earlier[i]!))) continue
    const amounts = saidAmounts(earlier[i]!, { changes: true, exercises, earlier: earlier.slice(0, i) })
    const last = amounts.filter((amount) => amount.tied && !amount.refused).at(-1)
    // A corrected change is still a change: "add 5", "make that 10".
    return last?.corrects?.kind === 'by' && last.kind !== 'by'
      ? { ...last, kind: 'by', up: last.corrects.up, unit: last.unit ?? last.corrects.unit }
      : (last ?? null)
  }
  return null
}

/** The one unit of weight in a text, also when it stands apart from the numbers ("in pounds"). */
export function onlyUnit(text: string, context: AmountContext): NamedUnit | null {
  const units = new Set(
    saidAmounts(text, context)
      .filter((amount) => amount.tied)
      .map(({ unit }) => unit)
      .filter((unit) => unit !== null && unit !== 'percent')
  )
  if (!units.size) {
    for (const [unit, words] of UNITS) {
      if (unit !== 'percent' && new RegExp(String.raw`(?:\bin |按|用)(?:${words})`).test(withDigits(text))) units.add(unit)
    }
  }
  const [unit] = units
  return units.size === 1 ? (unit as NamedUnit) : null
}
