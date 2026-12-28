/**
 * The amounts in what a user typed about their plan, and what the words around each
 * one say about it: to or by, up or down, and whether it is a weight to train with at
 * all. That last one needs evidence. A number counts only when it is tied to an
 * exercise, a lift or a change of load; a body weight, an age or a count is not, and
 * neither is anything unclear. A new plan asks for more: see `stated-weights.ts`. Pure.
 */

import type { GymUnit } from '@/lib/units'
import { liftsBeside, type NamedLift } from './named-lifts'
import { NOT_RAISED } from './request-hints'
import { statedNow } from './stated-weights'

type Unit = GymUnit | 'percent' | null

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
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
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      // Half of it is left, except in "half as much more".
      .replace(/\bby half\b/g, ' by 50% ')
      .replace(/\b(?:in|to) half\b/g, ' to 50% ')
      .replace(ENGLISH, (n) => String(englishNumber(n)))
  )
}

const UNITS: [GymUnit | 'percent', string][] = [
  ['kg', String.raw`(?:kgs?|kilos?|kilogram(?:me)?s?)\b`],
  ['lb', String.raw`(?:lbs?|pounds?)\b`],
  ['percent', String.raw`%|(?:percent|per cent|pct)\b`],
]
const MORE = String.raw`^[\s-]*(?:(?:more|extra|additional)\s+)?`
const UNIT_AFTER = UNITS.map(([unit, words]) => [unit, new RegExp(MORE + `(?:${words})`)] as const)

/** Where one thing that is said ends. */
const CLAUSE = String.raw`[.;,!?\n](?!\d)|\b(?:and|but|(?<!\bback )then|so)\b`
const CLAUSE_END = new RegExp(CLAUSE)

/** What a number counts when it is no weight. */
const COUNTED_AFTER =
  /^[\s-]*(?:(?:more|extra|additional|fewer|less)\s+)?(?:(?:sets?|reps?|rounds?|exercises?|workouts?|sessions?|days?|weeks?|wks?|months?|mins?|minutes?|hours?|hrs?|times?|secs?|seconds?|years?|yrs?|yo|arms?|legs?|hands?|degrees?|per set|rm|cm|km|k|miles?|k?cal|calories|g|am|pm|st|nd|rd|th|s)\b|\/|°|x\s*(?:a|per)\b)/
const COUNTED_BEFORE =
  /\b(?:sets(?: of)?|set of|reps?|weeks?|days?|rpe|rir|age|aged)\s*$|\d\s*(?:kgs?|kilos?|lbs?|pounds?)?\s+for\s+$/
/** The clause is about the reps or sets themselves: "raise bench reps to 10". */
const ABOUT_COUNT = /(?<!\d\s?|\d-)\b(?:reps?|repetitions|sets)\b/
const WEIGHT_MARK = /(?:\b(?:at|with)|@)\s*$/
const TIMES_AFTER = /^\s*[x×*]\s*\d/
const TIMES_BEFORE = /\d\s*[x×*]\s*$/
/** "3x40": few sets, so any number after them is reps or seconds. */
const SETS_BEFORE = /(?<![\d.x×*]\s*)\d\s*[x×*]\s*$/
const RANGE = /^\s*(?:-|–|—|~|to|or)\s*$/

/** Only English is read. An amount among other words is left alone, not guessed. */
const ANOTHER_LANGUAGE = /(?!\p{Script=Latin})\p{L}/u
/** A weight that is no training weight: the body's, the heaviest at hand, or a record. */
const BODY =
  /\b(?:i weigh|weigh(?:ing|s)?|body ?weight|bw|body ?fat|my (?:current )?weight(?! (?:on|for)\b)|weight is|los(?:e|ing)|gain(?:ing)?|muscle|fat)\b|\bweight:|\b(?:i['’]?m|i am) (?:(?:about|around|only|just|now|currently|roughly|a) )*\d/
const BODY_AFTER = /^\s*(?:guy|man|woman|girl|boy|male|female|person|beginner|lifter|body)\b/
const AT_HAND = new RegExp(
  String.raw`\b(?:have(?! me| to)|has|got|owns?)\b.*(?:dumbbell|kettlebell|plate|weights\b)|${NOT_RAISED}\b(?:dumbbells|kettlebells|plates|weights) (?:only )?(?:up to|max|maximum|at most|go(?:es)? (?:up )?to)\b`
)
const RECORD = /\b(?:1 ?rm|max(?! out)|prs?|pb|personal best)\b/
/** What the user can or wants to lift one day. In a new plan nothing says that it is for now. */
const ONE_DAY = /\b(?:can|could|able to|want to|like to|goal|target|reach|hit|one day)\b/

/** "Calf raise" is a name, not "raise it". */
const BEFORE_RAISE = String.raw`(?<=\b(?:calf|calves|lateral|side|front|rear|delt|leg|knee|heel|toe|hip|arm)[ -])`
const NAME_RAISE = `${BEFORE_RAISE}raise`
const LIFTS = String.raw`\b(?:bench(?:es|ing)?|squats?|squatting|dead ?lift(?:s|ing)?|dedlifts?|rdls?|ohp|press(?:es|ing)?|(?<!in a )rows?|curls?|pull[ -]?downs?|push[ -]?downs?|pull[ -]?ups?|chin[ -]?ups?|push[ -]?ups?|dips?|lunges?|fly|flys|flies|flyes|raises|${NAME_RAISE}|extensions?|crunch(?:es)?|shrugs?|thrusts?|snatch(?:es)?|cleans?|jerks?|kickbacks?|good ?mornings?|step[ -]?ups?|swings?|carry|carries|planks?|skull ?crushers?|face ?pulls?|pull ?overs?)\b`
const ALL_LIFTS = String.raw`\b(?:everything|(?:all|each|every)(?: (?:the|my|other))? (?:lifts?|exercises?|weights?|sets?))\b`
/** Enough only where a plan is there to be changed. */
const IN_A_PLAN = String.raw`\b(?:all|each|every|the weights?|(?<!my |body )weights|working weight|(?<!my |body ?)weight(?= (?:to|by|up|down)\b)|legs?|chest|shoulders?|arms?|triceps?|biceps?|calf|calves)\b`

/** What may stand between an exercise and its amount. Any other word breaks the tie. */
const GAP = String.raw`\s|[\d.:x×*%@()+=~–—-]|\b(?:to|at|by|of|with|is|be|are|should|must|now|currently|usually|normally|up|down|from|between|or|on|about|around|only|just|roughly|go|going|use|using|start|starting|stay|keep|set|sets|rep|reps|make|it|the|my|a|an|per|each|both|all|side|hand|arm|leg|dumbbells?|barbells?|kettlebells?|cable|machine|working|weights?|for|this|next|week|day|today|not|heavier|lighter|higher|lower|more|less|another|extra|additional|add|added|plus|minus|increase|increased|raise|raised|reduce|reduced|decrease|drop|cut|kgs?|kilos?|lbs?|pounds?)\b`
const GAP_AFTER = String.raw`\s|\b(?:to|on|onto|off|from|for|in|of|at|with|more|less|extra|additional|heavier|lighter|the|my|all|each|every|both|dumbbells?|barbells?|kettlebells?|cable|machine|incline|decline|hammer|goblet|sumo|bulgarian|split|seated|standing|lateral|preacher|overhead|back|front|romanian|leg|lat|calf|hip|shoulder)\b`

const NOT = new RegExp(
  String.raw`(?:\bnot|n['’]t|\b(?:dont|cant|wont|never|instead of|rather than))(?:\s|\b(?:to|at|by|do|go|going|over|above|use|using|add|set|make|it|be|more|than|with|up|the|my)\b|${LIFTS})*$`
)
/** "90 is too heavy": how it is now, not how it should be. */
const AS_IT_IS = /^\s*(?:(?:is|was|feels?|felt)\b|(?:way |far |much )?too\b)/
/** What may stand between "not 90" and the amount that is meant. */
const RATHER = /^(?:\s|[,;]|\b(?:but|rather|instead|to|at|use|make|it|just|only)\b)*$/

const ABOUT = String.raw`(?:\s|\b(?:about|around|only|just|exactly|roughly|like|an?|some|on)\b|~)*$`
const TO = new RegExp(String.raw`(?:\b(?:to|at|is|be|make (?:it|that))|[@=])` + ABOUT)
const WITH = new RegExp(String.raw`\b(?:with|use|using)` + ABOUT)
const BY = new RegExp(String.raw`\bby` + ABOUT)
const UP_VERB = new RegExp(
  String.raw`\b(?:increas(?:e|ed|ing)|${BEFORE_RAISE.replace('<=', '<!')}rais(?:e|ed|ing)|bump(?:ed|ing)?)\b|(?<!\b(?:push|pull|step|chin|sit|warm)[ -]?)\bup\b`
)
const UP_RIGHT_BEFORE = new RegExp(
  String.raw`(?:\b(?:add|adding|added|another|extra|additional|more|plus|put|heavier(?: by)?|higher(?: by)?)|\+)` +
    ABOUT
)
const UP_AFTER = /^\s*(?:more|heavier|extra|additional|higher|up)\b/
const DOWN_VERB =
  /\b(?:reduc(?:e|ed|ing)|decreas(?:e|ed|ing)|lower(?! (?:body|back))|drop(?:ped|ping)?(?! sets?)|minus|cut(?:ting)?|lighten|subtract|remove|deload(?:ing)?|take off)\b|(?<!\b(?:pull|push)[ -]?)\bdown\b/
const DOWN_RIGHT_BEFORE = new RegExp(String.raw`(?:\b(?:less|lighter(?: by)?)|(?:^|\s)-)` + ABOUT)
const DOWN_AFTER = /^\s*(?:less|lighter|off|lower(?! body)|down|away)\b/
const TAKE = /\btak(?:e|ing)\b/
const TAKEN = /^[^.;,]*?\b(?:off|from|away)\b/

/** A load change without an exercise: "add 5 kg", "5 kg lighter", "take 5 off". */
const PLEASE = String.raw`^(?:\s|\b(?:please|also|now|ok|okay|just|can|could|you|i|want|let['’]?s|lets|to|this|week)\b)*`
const LOAD_CHANGE = new RegExp(
  PLEASE +
    String.raw`\b(?:add|increase|raise|bump|reduce|decrease|lower|deload|take|take off|minus|go (?:up|to)|use|start (?:with|at)|start)\b`
)
/** "Make that 95", "no, 95", "95 instead": about the amount given before. */
const CORRECTION =
  /^(?:\s|\b(?:no|nope|sorry|wait|actually|ok|okay|oh|rather|instead|better|please|well|just|only|i|mean|meant|make|do|say|that|it|to|let['’]?s)\b)*$/
const NOTHING_MORE = /^(?:\s|\b(?:instead|please|then|rather|for|now)\b)*$/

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
  /** The lifts it was named for; none when the words name no lift, or all of them. */
  lifts: NamedLift[]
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
    names.map((name) => withDigits(name.replace(/\(.*?\)/g, '')).trim()).filter((name) => /[a-z]{3}/.test(name))
  )
  return [...known]
    .sort((a, b) => b.length - a.length)
    .slice(0, 100)
    .map((name) => `(?<![a-z])${escaped(name)}(?:s|es)?(?![a-z])`)
    .join('|')
}

/** "Everything", for the whole week and without an exception. */
export const meansEveryLift = (text: string) =>
  new RegExp(ALL_LIFTS, 'i').test(text) &&
  !/\b(?:except|besides|but not|other than|apart from|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|today|tomorrow)\b/i.test(
    text
  )

/** Every number that can be an amount of weight or a percentage, with what is said about it. */
export function saidAmounts(text: string, { changes, exercises = [], earlier = [] }: AmountContext): SaidAmount[] {
  const said = withDigits(text)
  const targets = [LIFTS, ALL_LIFTS, changes ? IN_A_PLAN : '', namesPattern(exercises)].filter(Boolean).join('|')
  const TIED_BEFORE = new RegExp(`(?:${targets})(?:${GAP})*$`)
  const TIED_AFTER = new RegExp(`^(?:${GAP_AFTER})*(?:${targets})`)
  const prior = changes ? lastAmount(earlier, exercises) : null

  type Found = SaidAmount & { from: number; end: number; other: boolean; beside: boolean; sameAsLast: boolean }
  const found: Found[] = []
  // A comma is a decimal sign only right before a unit: "3, 5" can be two numbers.
  for (const match of said.matchAll(/\d+(?:\.\d+|,\d{1,2}(?=\s*(?:kg|kilo|lb)))?/g)) {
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

    const counted =
      unit === null &&
      (COUNTED_AFTER.test(rest) ||
        COUNTED_BEFORE.test(before) ||
        (ABOUT_COUNT.test(clause) && !WEIGHT_MARK.test(before)) ||
        (TIMES_AFTER.test(rest) && value <= 20) ||
        (TIMES_BEFORE.test(said.slice(0, from)) && value <= 30) ||
        SETS_BEFORE.test(said.slice(0, from)))
    const notToTrain =
      ANOTHER_LANGUAGE.test(clause) ||
      BODY.test(clause) ||
      BODY_AFTER.test(after) ||
      RECORD.test(clause) ||
      AT_HAND.test(clause) ||
      (!changes && ONE_DAY.test(clause))

    const last = found.at(-1)
    const gap = last ? said.slice(last.end, from) : ''
    const isOld = /\bfrom\s*$/.test(before) && /^\s*to\b/.test(after)
    const range = !!last && (!last.refused || !changes) && RANGE.test(gap)
    const instead = !!last?.refused && RATHER.test(gap)

    const moreBeforeUnit = /^[\s-]*(?:more|extra|additional)\b/.test(rest)
    const up = UP_VERB.test(before) || UP_RIGHT_BEFORE.test(before) || moreBeforeUnit || UP_AFTER.test(after)
    const down =
      DOWN_VERB.test(before) ||
      DOWN_RIGHT_BEFORE.test(before) ||
      DOWN_AFTER.test(after) ||
      (TAKE.test(before) && TAKEN.test(after))
    const says = moreBeforeUnit || UP_AFTER.test(after) || DOWN_AFTER.test(after)
    let kind: SaidAmount['kind'] =
      !says && (TO.test(before) || (unit === 'percent' && /^\s*of\b/.test(after)))
        ? 'to'
        : up || down || BY.test(before)
          ? 'by'
          : WITH.test(before)
            ? 'to'
            : null
    let direction = kind === 'by' && up !== down ? up : null
    if (kind === 'by' && !up && !down) {
      // "Increase bench, squat and deadlift by 5 kg".
      const sentence = said
        .slice(0, from)
        .split(/[.;!?\n](?!\d)/)
        .at(-1)!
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
          (unit !== null && LOAD_CHANGE.test(before)) ||
          (kind === 'by' && LOAD_CHANGE.test(before)) ||
          (kind === 'by' && says && /^\s*$/.test(before) && (unit !== null || prior !== null))
      }
    }

    // "Add 5 to bench and 10 to squat", "not 90 but 80", "60 to 65".
    if (last && (range || instead)) {
      tied ||= last.tied
      if (range || kind === null) [kind, direction] = [last.kind, last.up]
    } else if (
      last?.kind === 'by' &&
      direction === null &&
      !(up && down) &&
      (kind === 'by' || (kind === null && right && !before.trim()))
    ) {
      ;[kind, direction] = ['by', last.up]
    }
    if (range && last) {
      if (counted) last.other = true
      else if (unit !== null && last.unit === null) last.unit = unit
      last.tied ||= tied
    }

    found.push({
      value,
      unit,
      kind,
      up: direction,
      tied,
      corrects,
      from,
      end,
      notNow: false,
      lifts: [],
      sameAsLast: range || instead || TIED_BEFORE.test(before),
      // Worth a word when nothing comes of it. "I'm 80 kg" is not.
      beside:
        !counted &&
        unit !== 'percent' &&
        (TIED_BEFORE.test(before) || !(BODY.test(clause) || BODY_AFTER.test(after))) &&
        (unit !== null
          ? new RegExp(targets).test(clause)
          : value > 20 && value < 1000 && (tied || TIED_BEFORE.test(before))),
      refused: NOT.test(before) || isOld || AS_IT_IS.test(after),
      rangeFrom: range ? last! : null,
      other: counted || notToTrain || (range && last!.other && unit === null),
    })
  }
  const weights = found.filter((amount) => !amount.other)
  const patterns = {
    lifts: LIFTS,
    targets: [LIFTS, namesPattern(exercises)].filter(Boolean).join('|'),
    before: GAP,
    after: GAP_AFTER,
  }
  const lifts = liftsBeside(said, patterns, weights)
  weights.forEach((amount, i) => (amount.lifts = amount.corrects?.lifts ?? lifts[i]!))
  if (!changes) {
    const beside = found.filter((amount) => amount.beside)
    const stated = statedNow(
      said,
      targets,
      CLAUSE,
      beside.map(({ from }) => from)
    )
    for (const amount of beside) {
      const inRange = [amount.rangeFrom, ...found.filter((one) => one.rangeFrom === amount)].some(
        (one) => one && !(one as Found).other
      )
      if (
        amount.tied &&
        !amount.other &&
        !amount.refused &&
        !inRange &&
        amount.kind !== 'by' &&
        stated.has(amount.from)
      )
        continue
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
export function onlyUnit(text: string, context: AmountContext): GymUnit | null {
  const units = new Set(
    saidAmounts(text, context)
      .filter((amount) => amount.tied)
      .map(({ unit }) => unit)
      .filter((unit) => unit !== null && unit !== 'percent')
  )
  if (!units.size) {
    for (const [unit, words] of UNITS) {
      if (unit !== 'percent' && new RegExp(String.raw`\bin (?:${words})`).test(withDigits(text))) units.add(unit)
    }
  }
  const [unit] = units
  return units.size === 1 ? (unit as GymUnit) : null
}
