/**
 * Weights in the user's own words. The model only points out which exercise an
 * amount is for; this file decides whether the user really wrote that amount, in
 * which unit, and what the new weight is. A number that is not in the user's
 * sentence is never used, so the model cannot make up a weight. Pure.
 */

import { saysUnder18 } from '@/lib/ai/coach-safety-guard'
import { changedLoad, isHeavier, namedLoad, type GymUnit, type NamedUnit } from '@/lib/units'

/** Why a weight was left as it was. */
export type WeightLeft =
  /** Add or percent, where no weight is stored to start from. */
  | 'noWeight'
  /** It would go up in a request about pain, an injury or a condition that asks for light work. */
  | 'careful'
  /** The amount is not in the user's words. */
  | 'notSaid'
  /** Nothing or less would be left, or more than anyone lifts. */
  | 'limit'
  /** Too little to load on a bar. */
  | 'tooSmall'

export interface WeightNote {
  exercise: string
  why: WeightLeft
}

type Kind = NamedUnit | 'percent' | null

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
function withDigits(text: string): string {
  return text
    // So that "20，5组" is not read as 20.5.
    .replace(/[，、]/g, '; ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/百分之([零〇一二两三四五六七八九十百]+(?:点[零一二三四五六七八九]+)?|\d+(?:\.\d+)?)/g, (_, n: string) =>
      ` ${/\d/.test(n) ? n : chineseNumber(n)}% `
    )
    .replace(/减半|砍半|一半|\b(?:in|by) half\b/g, ' 50% ')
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
const unitAfter = (rest: string): Kind =>
  UNITS.find(([, words]) => new RegExp(MORE + `(?:${words})`).test(rest))?.[0] ?? null

/** What a number counts when it is no weight. */
const OTHER_AFTER =
  /^[\s-]*(?:(?:sets?|reps?|rounds?|exercises?|workouts?|sessions?|days?|weeks?|wks?|months?|mins?|minutes?|hours?|hrs?|times?|secs?|seconds?|years?|yo|rm|cm|km|k|miles?|k?cal|calories|g|am|pm|st|nd|rd|th)\b|组|次|天|日|周|分|小时|岁|个|下|遍|月|号|点|秒|x\s*(?:a|per)\b)/
const OTHER_BEFORE = /(?:\b(?:sets?(?: of)?|reps?|weeks?|days?|rpe|rir|age|aged)|组|周|星期)\s*$/
const TIMES_AFTER = /^\s*[x×*]\s*\d/
const TIMES_BEFORE = /\d\s*[x×*]\s*$/
const RANGE = /^\s*(?:-|–|—|~|to|or|到|至)\s*$/

/** A weight that is no training weight: the body's, the heaviest at hand, or a record. */
const BODY = /\b(?:i weigh|weighing|body ?weight|los(?:e|ing)|gain(?:ing)?)\b|体重|减重|减肥|瘦/
const AT_HAND =
  /\b(?:have(?! me| to)|has|got|owns?)\b.*(?:dumbbell|kettlebell|plate|weights\b)|\b(?:dumbbells|kettlebells|plates|weights) (?:only )?(?:up to|max|maximum|at most|go(?:es)? (?:up )?to)\b|(?:只有|最多|最重|不超过).*(?:哑铃|壶铃|杠铃片)|(?:哑铃|壶铃|杠铃片).*(?:只有|最多|最重|不超过)/
const RECORD = /\b(?:1 ?rm|max(?! out)|prs?|pb|personal best)\b|极限|最大重量/

interface Mention {
  value: number
  unit: Kind
}

/** Every number in the text that can be a weight or a percentage, with its unit when one is written. */
export function saidWeights(text: string): Mention[] {
  const said = withDigits(text)
  type Found = Mention & { from: number; to: number; other: boolean }
  const found: Found[] = []
  // A comma is a decimal sign only right before a unit: "3, 5" can be two numbers.
  for (const match of said.matchAll(/\d+(?:\.\d+|,\d{1,2}(?=\s*(?:kg|kilo|lb|公斤|千克|斤|磅)))?/g)) {
    const from = match.index
    const to = from + match[0].length
    const before = said.slice(0, from)
    const after = said.slice(to)
    const value = Number(match[0].replace(',', '.'))
    const unit = unitAfter(after)
    const clause = before.split(/[.;,!?。；！？\n](?!\d)|\b(?:and|but|then)\b/).at(-1)! +
      match[0] + (after.split(/[.;,!?。；！？\n](?!\d)|\b(?:and|but|then)\b/)[0] ?? '')
    const counted =
      unit === null &&
      (OTHER_AFTER.test(after) ||
        OTHER_BEFORE.test(before) ||
        (TIMES_AFTER.test(after) && value <= 20) ||
        (TIMES_BEFORE.test(before) && value <= 30))
    const notToTrain =
      BODY.test(clause) || RECORD.test(clause) || AT_HAND.test(clause)
    const last = found.at(-1)
    const range = !!last && RANGE.test(said.slice(last.to, from))
    if (range && last.unit === null) {
      if (counted) last.other = true
      else if (unit !== null) last.unit = unit
    }
    found.push({ value, unit, from, to, other: counted || notToTrain || (range && last.other && unit === null) })
  }
  return found.filter((mention) => !mention.other).map(({ value, unit }) => ({ value, unit }))
}

/** The one unit of weight in a text, also when it stands apart from the numbers ("in pounds"). */
function onlyUnit(text: string): NamedUnit | null {
  const units = new Set(saidWeights(text).map(({ unit }) => unit).filter((unit) => unit !== null && unit !== 'percent'))
  if (!units.size) {
    for (const [unit, words] of UNITS) {
      if (unit !== 'percent' && new RegExp(String.raw`(?:\bin |按|用)(?:${words})`).test(withDigits(text))) units.add(unit)
    }
  }
  const [unit] = units
  return units.size === 1 ? (unit as NamedUnit) : null
}

const PAIN =
  /\b(?:pain(?:s|ful)?|hurt(?:s|ing)?|ach(?:e|es|ing|y)|injur(?:y|ed|ies)|sprain(?:ed)?|strain(?:ed)?|torn|tore|tweaked|twinge|tend[io]nitis|herniated|sciatica|swollen|fractured?|broken|surgery|rehab|bad (?:knee|back|shoulder|hip|wrist|elbow|neck|ankle)s?)\b|疼|痛|受伤|伤了|扭伤|拉伤|劳损|骨折|手术|发炎|肿/i
/** Conditions for which the plan's safety rules ask for light work. They last longer than one sentence. */
const CONDITION =
  /\b(?:pregnan\w*|trimester|postpartum|gave birth|breast-?feeding|heart (?:condition|disease|attack|problems?)|high blood pressure|hypertension|dizz(?:y|iness)|faint(?:ed|ing)?|chest (?:pains?|pressure|tightness)|eating disorder|anorexi\w*|bulimi\w*)\b|怀孕|孕妇|孕期|产后|哺乳|心脏病|高血压|头晕|晕倒|厌食|暴食/i
/** The advice that the safety rules put in front of a plan's name. */
const CAREFUL_PLAN = /check with your doctor first|talk to a doctor first|get medical help/i

export interface WeightWords {
  /** The request that is being answered. */
  text: string
  /** The user's requests before it in the same review, oldest first. */
  earlier?: string[]
  /** What the plan was first asked for with, and its name. */
  goal?: string | null
  planName?: string | null
  gym: GymUnit
}

/** Whether no weight may go up: see {@link WeightLeft} `careful`. */
export function mustNotRaise({ text, earlier = [], goal, planName }: WeightWords): boolean {
  const review = [text, ...earlier]
  return (
    review.some((said) => PAIN.test(said)) ||
    [...review, goal ?? ''].some((said) => CONDITION.test(said) || saysUnder18(said)) ||
    CAREFUL_PLAN.test(planName ?? '')
  )
}

/** Heavier than any lift, so a slip of the keyboard. */
const MAX_KG = 1000

/**
 * The weight of an exercise after what the reply says about it. `was` is its weight
 * now and `before` its weight before this review, from which a corrected amount
 * ("no, make that 5") is counted. Anything that does not hold keeps `was`.
 */
export function createWeigher(words: WeightWords) {
  const said = saidWeights(words.text)
  const careful = mustNotRaise(words)
  const notes: WeightNote[] = []

  const work = (raw: Record<string, unknown>, was: number | null, before: number | null): number | WeightLeft => {
    const value = raw.value === null || raw.value === '' ? NaN : Number(raw.value)
    if (!Number.isFinite(value) || value === 0) return 'notSaid'
    const mentions = said.filter((mention) => mention.value === Math.abs(value))
    if (!mentions.length) return 'notSaid'
    const units = mentions.map((mention) => mention.unit)
    const percent = units.includes('percent') && (raw.op === 'percent' || units.every((unit) => unit === 'percent'))
    if (raw.op === 'set' ? percent || value < 0 : raw.op === 'percent' ? !percent : raw.op !== 'add') return 'notSaid'

    const written = units.filter((unit): unit is NamedUnit => unit !== null && unit !== 'percent')
    const unit =
      written.find((one) => one === raw.unit) ??
      written[0] ??
      onlyUnit(words.text) ??
      [...(words.earlier ?? [])].reverse().map(onlyUnit).find((one) => one !== null) ??
      words.gym

    if (raw.op === 'set') {
      const kg = namedLoad(value, unit, words.gym)
      return kg > MAX_KG ? 'limit' : kg
    }
    const base = (raw.instead === true ? before : null) ?? was
    if (!base) return 'noWeight'
    const kg = changedLoad(base, percent ? { percent: value } : { by: value, unit }, words.gym)
    if (kg <= 0 || kg > MAX_KG) return 'limit'
    return value > 0 === kg > base && kg !== base ? kg : 'tooSmall'
  }

  return {
    notes,
    weigh(exercise: string, change: unknown, was: number | null, before: number | null = null): number | null {
      if (!change || typeof change !== 'object') return was
      const result = work(change as Record<string, unknown>, was, before)
      const why =
        typeof result === 'string' ? result : careful && (!was || isHeavier(result, was)) ? 'careful' : null
      if (why === null) return result as number
      if (!notes.some((note) => note.exercise === exercise && note.why === why)) notes.push({ exercise, why })
      return was
    },
  }
}

export type Weigher = ReturnType<typeof createWeigher>
