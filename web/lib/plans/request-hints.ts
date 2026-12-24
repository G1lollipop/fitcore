/**
 * What a request says about the whole plan, besides amounts: that it should be easier,
 * which equipment is at hand, and that it is meant for a short time. In English. Pure.
 */

import type { GymUnit } from '@/lib/units'
import type { PlanDay } from './types'

const EASIER =
  /\b(?:(?<!\b(?:feels|felt|getting|is|got) )easier|easier(?! (?:now|already|lately|these days)\b)|gentler|lighter|less (?:intense|hard|tiring|demanding|exhausting)|too (?:hard|tiring|heavy|much|difficult|intense|exhausting|demanding)|(?:so|very|really|always|too|i['’]?m|i am|feel(?:ing)?) (?:tired|exhausted|worn out|burn(?:ed|t) out)(?! of\b)|exhausted|(?:low(?:er)?|reduced?|decrease|less|drop|cut)(?: (?:the|my|its|overall))* intensity|(?<!too )(?:easy|light|gentle|recovery) (?:week|day|workout|session)|(?:take|make|keep) it (?:easy|light)|go (?:easy|light)|ease (?:up|off)|(?:scale|cut) (?:it )?back|tone (?:it )?down|dial (?:it )?back|deload)\b/i
const ILL =
  /\b(?:illness|(?:am|['’]?m|get|feel(?:ing)?|been|was|got|fell) (?:\w+ )?(?:sick|ill)(?! of\b)|unwell|flu|fever|covid|(?:a|bad) cold|under the weather|infection|virus|migraines?|asthma|diabet\w*|cancer|chemo\w*|arthritis|disease)\b/i

const ADD = 'add(?:ing)?|include|insert|put in|squeeze in|schedule|plus|another|extra|one more'
const LIGHT_DAY = String.raw` (?:[\w-]+ ){0,3}?(?:easy|easier|light|lighter|gentle|recovery|low(?:er)?[- ]intensity) (?:[\w-]+ ){0,3}?(?:day|workout|session)\b`
const ADDED_LIGHT_DAY = new RegExp(String.raw`\b(?:${ADD})${LIGHT_DAY}`, 'gi')
const WANTED_LIGHT_DAY = new RegExp(String.raw`\b(?:${ADD}|give me|want|need|like|have|do)${LIGHT_DAY}`, 'i')

/** "Add a light day" is more to do, not less. Pain, injuries and pregnancy are read in `said-weights.ts`. */
export const asksForEasier = (text: string) => EASIER.test(text.replace(ADDED_LIGHT_DAY, ' '))
/** A light day to put on a day of rest. */
export const wantsLightDay = (text: string) => WANTED_LIGHT_DAY.test(text)
export const namesIllness = (text: string) => ILL.test(text)

const COUNT_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

/** The numbers of a request that names sets or reps: "3x12", "5 sets", "8 to 10 reps". */
export function saidCounts(text: string): Set<number> {
  const digits = text.replace(new RegExp(`\\b(?:${COUNT_WORDS.join('|')})\\b`, 'gi'), (word) => String(COUNT_WORDS.indexOf(word.toLowerCase()) + 1))
  if (!/\d\s*[x×]\s*\d|\d[\s-]*(?:more |extra )?(?:sets?|reps?)\b|\b(?:sets?|reps?)\b[^.;,\d]{0,12}\d/i.test(digits)) return new Set()
  return new Set([...digits.matchAll(/(?<![\d.])\d+(?![\d.]*\d|\s*(?:kgs?|kilos?|lbs?|pounds?|%|days?|min))/gi)].map(([n]) => Number(n)))
}

/** Words around "too tiring" that point at nothing in particular. */
const FILLER =
  /\b(?:it['’]?s|it|i['’]?m|i|am|this|that['’]?s|that|the|my|plan|week|workouts?|training|everything|is|are|feels?|was|way|far|just|a bit|a little|bit|so|very|really|all|for me|make|please|can|could|you|right now|now|today|lately|at the moment)\b|[^\w\s]/gi
const ONLY_EASIER = /^(?:too (?:tiring|hard|much|difficult|intense|exhausting|demanding)|easier|less (?:tiring|hard|intense)|(?:too )?(?:tired|exhausted))$/i

/** "It feels easier now" and "is it too hard?" ask for nothing. */
const REMARK = /^\W*(?:is|are|was|do|does)\b|\b(?:feels?|felt|is|are|was|it['’]?s|getting) (?:\w+ )?easier\b/i

/** "Too tiring" and nothing else: there is no exercise or day in it to ask back about. */
export const onlyAsksForEasier = (text: string) =>
  !REMARK.test(text) &&
  ONLY_EASIER.test(text.replace(/['’]/g, "'").replace(FILLER, ' ').replace(/\s+/g, ' ').trim())

/** One set less wherever two are left. Weights and reps stay. */
export const withFewerSets = (days: PlanDay[]): PlanDay[] =>
  days.map((day) => ({
    ...day,
    exercises: day.exercises.map((ex) => (ex.sets && ex.sets > 2 ? { ...ex, sets: ex.sets - 1 } : ex)),
  }))

const SHORT_TIME =
  /\b(?:(?:this|next) (?:week|weekend|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?! on\b)|today|tonight|tomorrow|travel(?:l?ing)?|trip|vacation|holidays?|hotel|for now|temporar(?:y|ily)|until|while i)\b/i

/** It is meant for a while, but a plan repeats every week. */
export const isForShortTime = (text: string) => SHORT_TIME.test(text)

export interface DumbbellLimit {
  value: number
  /** `null` when the words do not say. */
  unit: GymUnit | null
  /** There is nothing else than dumbbells. */
  only: boolean
}

/** Not "bump my dumbbells up to 26 kg", which is a new weight. */
export const NOT_RAISED = String.raw`(?<!\b(?:bump|raise|increase|move|bring|take|put|push) (?:(?:up|my|the|all|both) )*)`
const DUMBBELLS = String.raw`${NOT_RAISED}\b(?:dumbbells|dbs)\b`
const AMOUNT = String.raw`(\d+(?:\.\d+)?)\s*(kgs?|kilos?|lbs?|pounds?)?\b(?!\s*(?:reps?|sets?|min|x))`
const UP_TO = String.raw`\b(?:up to|max(?:imum)?(?: of)?|at most|no (?:more|heavier) than|(?:only )?go(?:es)? (?:up )?to)`
const LIMITS = [
  new RegExp(String.raw`${DUMBBELLS}[^.;!?\n\d]{0,25}?${UP_TO}\s*${AMOUNT}`, 'i'),
  new RegExp(String.raw`${UP_TO}\s*${AMOUNT}\s*${DUMBBELLS}`, 'i'),
  new RegExp(String.raw`\bheaviest (?:dumbbells?|dbs?)\b[^.;!?\n\d]{0,25}?${AMOUNT}`, 'i'),
]
const ONLY_DUMBBELLS = new RegExp(
  String.raw`\b(?:only|just|nothing but)\s+(?:(?:has|have|got|with|had|use|the|some|a few)\s+)*${DUMBBELLS}|\b(?:has|have|got)\s+(?:only|just|nothing but)\b[^.;!?\n]{0,20}${DUMBBELLS}|${DUMBBELLS}\s+only\b(?!\s+(?:go|up))`,
  'i'
)

/** "The hotel gym only has dumbbells up to 20 kg": the most a dumbbell can weigh there. */
export function dumbbellLimit(text: string): DumbbellLimit | null {
  const found = LIMITS.map((limit) => limit.exec(text)).find(Boolean)
  if (!found) return null
  const unit = found[2] ? (/^k/i.test(found[2]) ? 'kg' : 'lb') : null
  return { value: Number(found[1]), unit, only: ONLY_DUMBBELLS.test(text) }
}

export const usesDumbbells = (exercise: string) => /\b(?:dumbbells?|dbs?|goblet)\b/i.test(exercise)

/** Done with a barbell, a cable or a machine, unless the name says otherwise. */
export const needsMoreThanDumbbells = (exercise: string) =>
  !/\b(?:dumbbells?|dbs?|goblet|body ?weight|bands?|banded)\b/i.test(exercise) &&
  /barbell|\bcable|machine|smith|kettlebell|pull[ -]?downs?\b|push[ -]?downs?\b|leg (?:press|curl|extension)|face ?pull|bench press|overhead press|military press|(?:back|front) squat|deadlift/i.test(exercise)
