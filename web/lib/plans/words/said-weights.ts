/**
 * Weights in the user's own words. The model only points out which exercise an
 * amount is for; this file decides whether the user really wrote that amount as a
 * weight to train with, which way it goes, in which unit, and what the new weight is.
 * A number that is not in the user's sentence is never used, so the model cannot make
 * up a weight. What the words say is read in `said-amounts.ts`. Pure.
 */

import { saysUnder18 } from '@/lib/ai/safety/coach-safety-guard'
import { PLAN_ADVICE } from '@/lib/ai/safety/safety-prompt'
import { changedLoad, isHeavier, loadUpTo, namedLoad, plannedIn, type GymUnit } from '@/lib/units'
import { isForAnotherLift } from './named-lifts'
import {
  asksForEasier,
  dumbbellLimit,
  namesIllness,
  needsMoreThanDumbbells,
  saidCounts,
  usesDumbbells,
  wantsLightDay,
} from './request-hints'
import { meansEveryLift, onlyUnit, saidAmounts, type AmountContext, type SaidAmount } from './said-amounts'

/** Why a weight was left as it was. */
export type WeightLeft =
  /** Add or percent, where no weight is stored to start from. */
  | 'noWeight'
  /** It would go up in a request about pain, an injury or a condition that asks for light work. */
  | 'careful'
  /** The amount is not in the user's words, or not as a weight to train with. */
  | 'notSaid'
  /** For a new plan, an amount that is not plainly what the user lifts now. */
  | 'notNow'
  /** The words say something else than the reply, or can be read in two ways. */
  | 'unclear'
  /** The words name this amount for another lift. */
  | 'otherLift'
  /** An amount from the user's words that the reply used for no exercise. */
  | 'unused'
  /** Nothing or less would be left, or more than anyone lifts. */
  | 'limit'
  /** The weight that is shown would stay the same. */
  | 'tooSmall'
  /** Not a weight: the reps would go up in a request for easier work, with the weight as it is. */
  | 'sameReps'
  /** The same for sets, of one exercise or of the day. */
  | 'sameSets'
  /** The named weight is what is shown already. */
  | 'already'
  /** It stays, but it cannot be done with the dumbbells that are there. */
  | 'equipment'

export interface WeightNote {
  /** For an amount that belongs to no exercise, that amount: "5 kg". For `already`, with the weight. */
  exercise: string
  why: WeightLeft
}

/** An amount the user named in the other unit than the gym's, and what it became there. */
export interface RoundedAmount {
  /** "5 lb" */
  said: string
  /** 2.5, in the gym's unit. An amount to add can come out differently for each lift. */
  as: number
}

const PAIN =
  /\b(?:pain(?:s|ful)?|hurt(?:s|ing)?|ach(?:e|es|ing|y)|sore(?:ness)?|discomfort|uncomfortable|numb(?:ness)?|tingling|injur(?:y|ed|ies)|sprain(?:ed)?|strain(?:ed)?|torn|tore|tweaked|twinge|tend[io]nitis|(?:slipped|bulging|herniated) dis[ck]s?|herniated|sciatica|swollen|swell(?:s|ed|ing)?|dislocated|hernia|inflamed|fractured?|broken|surgery|rehab|pulled (?:my|a|the) (?:\w+ )?(?:muscles?|hamstrings?|groin|back|calf|calves|quads?|shoulder|neck|pec|chest|lats?|biceps?|triceps?|glutes?|hip|something)|broke (?:my|a|the) (?:\w+ )?(?:hand|wrist|arm|elbow|finger|toe|foot|ankle|leg|knee|hip|ribs?|collarbone|nose|back)(?! \w+ (?:pr|record))|(?:bad|bum|dodgy) (?:knee|back|shoulder|hip|wrist|elbow|neck|ankle)s?)\b|疼|痛|酸|受伤|伤了|旧伤|扭伤|扭到|扭了|拉伤|拉到|闪了|劳损|突出|骨折|手术|发炎|炎|肿|不舒服|不适|发麻/i
/** A part of the body and, in the same breath, what is wrong with it: "knee problems", "a bad back". */
const PART = String.raw`\b(?:knees?|back(?! (?:squats?|to|extensions?|day|rows?|down|up|on|off)\b)|shoulders?|hips?|wrists?|elbows?|neck|ankles?|hamstrings?|groin|quads?|calf|calves|spine|spinal|dis[ck]s?|achilles|rotator cuff|foot|feet|heels?|shins?|ribs?|tendons?|ligaments?|meniscus|acl|mcl|joints?|pecs?|glutes?|biceps|triceps|arms?|legs?(?! day))\b`
const WRONG = String.raw`\b(?:(?<!\bno )(?:problems?|issues?|trouble)|bad|bum|dodgy|wrecked|messed|threw|thrown|blew|blown|popped|impingement|impinged|tears?|ruptured?|locks? up|locked up|gives? out|gave out|giving out)\b`
const BAD_PART = new RegExp(
  [
    `(?:${PART})(?:\\s+(?!day\\b)[\\w'’]+){0,3}\\s+(?:${WRONG})`,
    `(?:${WRONG})(?:\\s+[\\w'’]+){0,3}\\s+(?:${PART})`,
  ].join('|'),
  'i'
)
/** Conditions for which the plan's safety rules ask for light work. They last longer than one sentence. */
const CONDITION =
  /\b(?:pregnan\w*|trimester|postpartum|gave birth|breast-?feeding|heart (?:condition|disease|attack|problems?)|high blood pressure|hypertension|dizz(?:y|iness)|faint(?:ed|ing)?|chest (?:pains?|pressure|tightness)|eating disorder|anorexi\w*|bulimi\w*)\b|怀孕|孕妇|孕期|产后|哺乳|心脏病|高血压|头晕|晕倒|厌食|暴食/i
/**
 * An age under 18, also where the coach has to be sure whose it is. Here a wrong
 * guess only keeps a weight as it is.
 */
const YOUNG =
  /\b(?:i['’]?m|i am|age[d:]?|turn(?:ed|ing)?) *(?:(?:only|just|still|now|is) )*(?:[5-9]|1[0-7])\b(?!\s*(?:[-–.,x×*%/]\s*\d|%|['’]|(?:kgs?|kilos?|lbs?|pounds?|st|stone|percent|cm|ft|foot|feet|km|k|miles?|sets?|reps?|days?|weeks?|months?|mins?|minutes?|hours?|years? (?:in|into|of|post|after|since)|workouts?|sessions?|into|in)\b|公斤|斤|磅))|\b(?:[5-9]|1[0-7])[ -]*(?:years?|yrs?|y)[ -]*(?:olds?|\/?o)\b|\b(?:teen(?:ager|aged?)?|high ?school(?:er)?|under[ -]?(?:18|eighteen|age))\b|(?<!\d)(?:[5-9]|1[0-7]|十[一二三四五六七]?)\s*岁|未成年|初中|高中|未满\s*(?:18|十八)/i

/** Other wordings of the advice: a model may translate it, or say "see a doctor". */
const ADVICE =
  /\b(?:check|talk|speak) (?:with|to)\b.{0,20}\b(?:doctor|physio\w*|gp|midwife)\b|\bsee (?:a|an|your)\b.{0,12}\b(?:doctor|physio\w*|gp)\b|medical help|crisis line|helpline|hotline|\b(?:988|911)\b|emergency (?:number|services)|医生|就医|理疗师|物理治疗|康复师/i
const advice = Object.values(PLAN_ADVICE).map((text) => text.toLowerCase())
/** The advice that the safety rules put in front of a plan's name, and in its description. */
export const holdsAdvice = (text: string) =>
  ADVICE.test(text) || advice.some((said) => text.toLowerCase().includes(said))

export interface WeightWords {
  /** The request that is being answered. */
  text: string
  /** The user's requests before it in the same review, oldest first. */
  earlier?: string[]
  /** What the plan was first asked for with. */
  goal?: string | null
  /** The names and descriptions of the plan: stored, on screen or just made. */
  about?: (string | null | undefined)[]
  /** Under 18 by the profile. */
  minor?: boolean
  /** The names of the exercises an amount can be for. */
  exercises?: string[]
  /** Whether there is a plan to change, whose review is seen before it is stored. */
  changes?: boolean
  gym: GymUnit
}

/** Pain, an injury or a condition, in the words or by the advice in the plan. */
function isUnwell({ text, earlier = [], goal, about = [] }: WeightWords): boolean {
  const review = [text, ...earlier]
  return (
    review.some((said) => PAIN.test(said) || BAD_PART.test(said)) ||
    [...review, goal ?? ''].some((said) => CONDITION.test(said)) ||
    about.some((said) => holdsAdvice(said ?? ''))
  )
}

/** Our own advice for the health reason a request gives, or none. */
export function adviceFor(...said: string[]): string | null {
  if (said.some((text) => CONDITION.test(text) || namesIllness(text))) return PLAN_ADVICE.condition
  return said.some((text) => PAIN.test(text) || BAD_PART.test(text)) ? PLAN_ADVICE.pain : null
}

/** Whether no weight may go up: see {@link WeightLeft} `careful`. */
export function mustNotRaise(words: WeightWords): boolean {
  const { text, earlier = [], goal, minor } = words
  return (
    !!minor || isUnwell(words) || [text, ...earlier, goal ?? ''].some((said) => YOUNG.test(said) || saysUnder18(said))
  )
}

/** Heavier than any lift, so a slip of the keyboard. */
const MAX_KG = 1000

const UNIT_LABEL = { kg: ' kg', lb: ' lb', percent: '%' }
const label = ({ value, unit }: SaidAmount) => `${value}${unit ? UNIT_LABEL[unit] : ''}`
/** "90 to 80 kg", from either end. */
function rangeLabel(amount: SaidAmount, all: SaidAmount[]): string {
  const last = all.find((one) => one.rangeFrom === amount) ?? amount
  return last.rangeFrom?.notNow ? `${last.rangeFrom.value} to ${label(last)}` : label(amount)
}

/**
 * The weight of an exercise after what the reply says about it. `was` is its weight
 * now and `before` its weight before this review, from which a corrected amount
 * ("no, make that 5") is counted. Anything that does not hold keeps `was`.
 */
export function createWeigher({ changes = true, ...words }: WeightWords) {
  const context: AmountContext = { changes, exercises: words.exercises, earlier: words.earlier }
  const said = saidAmounts(words.text, context)
  const careful = mustNotRaise(words)
  const limit = changes ? dumbbellLimit(words.text) : null
  const most = limit && loadUpTo(limit.value, limit.unit ?? words.gym, words.gym)
  const everyLift = changes && !careful && meansEveryLift(words.text)
  const withoutWeight: string[] = []
  const unwell = isUnwell(words) || namesIllness(words.text)
  // Sets and reps the user named count, but not against a health reason.
  const counts = unwell ? new Set<number>() : saidCounts(words.text)
  const spoken = new Set((words.text.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((word) => word.replace(/s$/, '')))
  const isSpokenOf = (exercise: string) =>
    (exercise.toLowerCase().match(/[a-z]{4,}/g) ?? []).some((word) => spoken.has(word.replace(/s$/, '')))
  // "Bench 5 sets" is not about rows; "5 sets" is about all.
  const namesSome = (words.exercises ?? []).some(isSpokenOf)
  const notes: WeightNote[] = []
  const rounded: RoundedAmount[] = []
  /** What the amount in hand becomes in the gym's unit, until it is clear that it is used. */
  let converted: RoundedAmount | null = null
  const convert = (value: number, unit: GymUnit, shown: number) => {
    converted = unit === words.gym ? null : { said: `${value} ${unit}`, as: Number(shown.toFixed(2)) }
  }
  const noteRounded = () => {
    const now = converted
    if (now && !rounded.some((one) => one.said === now.said && one.as === now.as)) rounded.push(now)
  }
  const used = new Set<SaidAmount>()
  const unitOf = (amount: SaidAmount): GymUnit => {
    if (amount.unit && amount.unit !== 'percent') return amount.unit
    const corrected = amount.corrects?.unit
    if (corrected && corrected !== 'percent') return corrected
    return (
      onlyUnit(words.text, context) ??
      [...(words.earlier ?? [])]
        .map((text, i, all) => onlyUnit(text, { ...context, earlier: all.slice(0, i) }))
        .reverse()
        .find((unit) => unit !== null) ??
      words.gym
    )
  }

  /** What one amount makes of a weight. The words decide; the reply may not contradict them. */
  const apply = (
    amount: SaidAmount,
    raw: Record<string, unknown>,
    value: number,
    was: number | null,
    before: number | null
  ): number | WeightLeft => {
    const { corrects } = amount
    const percent =
      amount.unit === 'percent' || (amount.unit === null && corrects?.unit === 'percent' && raw.op === 'percent')
    const base = (raw.instead === true ? before : null) ?? was
    // "Make that 10" after "add 5" is 10 more, unless the reply takes it for a weight.
    const kind = corrects?.kind === 'by' && raw.op !== 'set' ? 'by' : amount.kind
    const up = corrects?.kind === 'by' ? corrects.up : amount.up

    if (kind !== 'by' && !percent) {
      if (raw.op !== 'set' || value < 0) return 'unclear'
      const unit = unitOf(amount)
      const kg = namedLoad(amount.value, unit, words.gym)
      if (kg > MAX_KG) return 'limit'
      convert(amount.value, unit, plannedIn(kg, words.gym))
      // "Bench 155" where 155 lb is shown already: there is nothing to do.
      if (was && unit === words.gym && plannedIn(kg, words.gym) === plannedIn(was, words.gym)) return was
      return corrects?.kind === 'by' && (!was || kg < was / 2) ? 'unclear' : kg
    }
    if (kind === null) return 'unclear'
    if (kind === 'by' && (up === null || value > 0 !== up || raw.op === 'set')) return 'unclear'
    if (!base) return 'noWeight'
    const by = up ? amount.value : -amount.value
    const kg = changedLoad(
      base,
      percent ? { percent: kind === 'to' ? amount.value - 100 : by } : { by, unit: unitOf(amount) },
      words.gym
    )
    if (kg <= 0 || kg > MAX_KG) return 'limit'
    if (!percent) convert(amount.value, unitOf(amount), Math.abs(plannedIn(kg, words.gym) - plannedIn(base, words.gym)))
    return plannedIn(kg, words.gym) === plannedIn(base, words.gym) ? 'tooSmall' : kg
  }

  const work = (
    exercise: string,
    raw: Record<string, unknown>,
    was: number | null,
    before: number | null
  ): number | WeightLeft | null => {
    const value = raw.value === null || raw.value === '' ? NaN : Number(raw.value)
    if (!Number.isFinite(value) || value === 0) return 'notSaid'
    if (raw.op !== 'set' && raw.op !== 'add' && raw.op !== 'percent') return 'notSaid'
    const size = Math.abs(value)
    const meant = said.filter(
      (amount) =>
        amount.value === size ||
        // "To 60%" may come back as what is taken off, or added.
        (amount.unit === 'percent' &&
          amount.kind === 'to' &&
          raw.op === 'percent' &&
          Math.abs(amount.value - 100) === size)
    )
    const later = meant.find((amount) => amount.notNow)
    if (later && !meant.some((amount) => amount.tied)) {
      note(rangeLabel(later, said), 'notNow')
      return null
    }
    if (meant.some((amount) => amount.refused) && meant.every((amount) => amount.refused)) return 'unclear'
    const tied = meant.filter((amount) => amount.tied && !amount.refused)
    const open = tied.filter(
      (amount) =>
        !isForAnotherLift(
          exercise,
          amount.lifts,
          said.filter((one) => one !== amount && one.tied && !one.refused).flatMap((one) => one.lifts),
          words.exercises ?? []
        )
    )
    if (tied.length && !open.length) return 'otherLift'
    // The unit the reply names first, then what it has not used yet.
    const rank = (amount: SaidAmount) => (amount.unit === raw.unit ? 0 : 2) + (used.has(amount) ? 1 : 0)
    let why: WeightLeft = 'notSaid'
    for (const amount of open.sort((a, b) => rank(a) - rank(b))) {
      used.add(amount)
      const result = apply(amount, raw, value, was, before)
      if (typeof result === 'number') return result
      if (why === 'notSaid') why = result
    }
    return why
  }

  const note = (exercise: string, why: WeightLeft) => {
    if (!notes.some((one) => one.exercise === exercise && one.why === why)) notes.push({ exercise, why })
  }

  const weighed = (exercise: string, change: unknown, was: number | null, before: number | null): number | null => {
    if (!change || typeof change !== 'object') {
      if (!was) withoutWeight.push(exercise)
      return was
    }
    // The heaviest dumbbell there is, not a weight to train with.
    if (
      limit &&
      Number((change as Record<string, unknown>).value) === limit.value &&
      !said.some(({ value }) => value === limit.value)
    ) {
      return was
    }
    converted = null
    const result = work(exercise, change as Record<string, unknown>, was, before)
    // Named by its amount already.
    if (result === null) return was
    if (typeof result === 'number') {
      if (was && result === was) {
        noteRounded()
        note(`${exercise} is already ${plannedIn(was, words.gym)} ${words.gym}`, 'already')
        return was
      }
      if (careful && (!was || isHeavier(result, was))) {
        note(exercise, 'careful')
        return was
      }
      if (!was || plannedIn(result, words.gym) !== plannedIn(was, words.gym)) {
        noteRounded()
        return result
      }
    }
    note(exercise, typeof result === 'string' ? result : 'tooSmall')
    return was
  }

  return {
    notes,
    rounded,
    /** Nothing may get harder: no more reps with the same weight, and no more sets. */
    gentle: changes && (unwell || asksForEasier(words.text)),
    /** The user asked for a light day, and gave no health reason: a rest day may become one. */
    lightDay: !unwell && wantsLightDay(words.text),
    named: (exercise: string, count: number | null | undefined) =>
      count != null && counts.has(count) && (!namesSome || isSpokenOf(exercise)),
    keeps: (exercise: string, why: 'sameReps' | 'sameSets') => note(exercise, why),
    weigh(exercise: string, change: unknown, was: number | null, before: number | null = null): number | null {
      const kg = weighed(exercise, change, was, before)
      if (!limit || !most) return kg
      if (limit.only && needsMoreThanDumbbells(exercise)) {
        note(exercise, 'equipment')
        return kg
      }
      if (!kg || kg <= most + 0.01 || !(limit.only || usesDumbbells(exercise))) return kg
      convert(limit.value, limit.unit ?? words.gym, plannedIn(most, words.gym))
      noteRounded()
      return most
    },
    /** To call once every exercise is weighed: names the amounts that nothing came of. */
    finish(reasons: string[] = []) {
      // "Add 5 to everything": what has no weight is left out, also when the reply does not say so.
      if (everyLift && [...used].some(({ kind, unit }) => kind === 'by' || unit === 'percent')) {
        for (const exercise of withoutWeight) note(exercise, 'noWeight')
      }
      for (const amount of said) {
        const { tied, refused, unit, kind, rangeFrom } = amount
        if (amount.notNow) {
          note(rangeLabel(amount, said), 'notNow')
          continue
        }
        const other = rangeFrom ?? said.find((one) => one.rangeFrom === amount)
        if (!tied || refused || used.has(amount) || (other && used.has(other))) continue
        // The reply gives a reason of its own for it.
        if (reasons.some((reason) => new RegExp(String.raw`(?<![\d.])${amount.value}(?![\d.]*\d)`).test(reason)))
          continue
        // One note for a range.
        if (rangeFrom && !rangeFrom.refused) continue
        const raises =
          kind === 'by' ? amount.up !== false : !(kind === 'to' && unit === 'percent' && amount.value <= 100)
        note(label(amount), careful && raises ? 'careful' : 'unused')
      }
    },
  }
}

export type Weigher = ReturnType<typeof createWeigher>
