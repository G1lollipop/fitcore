/**
 * Pounds, feet and inches: the only place that converts. Everything stored,
 * calculated or compared is in kg and cm; these are only for showing a value (to
 * the user, or to the coach's model) and for reading what was typed.
 */

export const BODY_UNITS = ['metric', 'imperial'] as const
/** Body weight and height: kg and cm, or lb and ft/in. */
export type BodyUnits = (typeof BODY_UNITS)[number]

export const GYM_UNITS = ['kg', 'lb'] as const
export type GymUnit = (typeof GYM_UNITS)[number]

/** What the user chose. `gym: null` follows the body units. */
export interface UnitChoice {
  body: BodyUnits
  gym: GymUnit | null
}

/** For everyone who never chose. */
export const METRIC: UnitChoice = { body: 'metric', gym: null }

export const gymUnitOf = ({ body, gym }: UnitChoice): GymUnit =>
  gym ?? (body === 'imperial' ? 'lb' : 'kg')

const KG_PER_LB = 0.45359237
const CM_PER_INCH = 2.54

const nearest = (value: number, step: number) => Math.round(value / step) * step
const decimals = (value: number, digits: number) => Number(value.toFixed(digits))

/**
 * To the nearest 10 g, which the database keeps whatever its number type, so the
 * same pounds are always the same kilos. Far finer than any lb value shown.
 */
const kgFromLb = (lb: number) => decimals(lb * KG_PER_LB, 2)

/**
 * Half of the 0.5 lb a lifted weight is shown to: typing 60 kg in as the 132.5 lb
 * it reads gives 60.1 kg. Well below the smallest plates, 0.25 kg.
 */
const SAME_LOAD_KG = 0.12

/** Whether `kg` is more than `other`, and not just the same weight typed in lb. */
export const isHeavier = (kg: number, other: number) => kg - other > SAME_LOAD_KG

/** The pounds a weight was typed in (at most two decimals), or `null` if it was not. */
function typedLb(kg: number): number | null {
  const lb = kg / KG_PER_LB
  const typed = decimals(lb, 2)
  return Math.abs(lb - typed) < 1e-9 ? typed : null
}

/** A lifted weight as a number to show. In lb to the nearest half. */
export function liftedIn(kg: number, unit: GymUnit): number {
  return unit === 'lb' ? nearest(kg / KG_PER_LB, 0.5) : decimals(kg, 2)
}

/**
 * A planned weight as a number to show. In lb it is one that can be loaded: the
 * nearest 5, or 2.5 for light ones. Pounds the user typed stay as typed.
 */
export function plannedIn(kg: number, unit: GymUnit): number {
  if (unit === 'kg') return decimals(kg, 2)
  return typedLb(kg) ?? (loadable(kg / KG_PER_LB, 'lb') || liftedIn(kg, unit))
}

/** The nearest weight there is a dumbbell or a pair of plates for: finer for light ones. */
function loadable(value: number, unit: GymUnit): number {
  const [light, heavy] = unit === 'lb' ? [2.5, 5] : [1, 2.5]
  return nearest(value, value < 20 ? light : heavy)
}

/** The heaviest weight up to `value` that is shown and loaded in the gym's unit, in kilos. */
export function loadUpTo(value: number, unit: GymUnit, gym: GymUnit): number {
  if (unit === gym) return kgOf(value, unit)
  const most = kgOf(value, unit) / kgOf(1, gym)
  const [light, heavy] = gym === 'lb' ? [2.5, 5] : [1, 2.5]
  const step = most < 20 ? light : heavy
  return kgOf(Math.floor(most / step) * step, gym)
}

const kgOf = (value: number, unit: GymUnit) => (unit === 'lb' ? value * KG_PER_LB : value)

/**
 * The kilos to plan for a weight the user named. Kept as it was said, pounds as
 * `PLANNED` reads them; only pounds of someone who trains in kg have to be rounded.
 */
export function namedLoad(value: number, unit: GymUnit, gym: GymUnit): number {
  const kg = kgOf(value, unit)
  if (unit !== 'lb') return decimals(kg, 2)
  return gym === 'lb' ? kg : loadable(kg, 'kg')
}

/**
 * A planned weight after "add 5" or "10% less". Counted from the number the user
 * sees, so 155 lb and 5 is 160 lb. An amount in the gym's own unit is kept exactly;
 * a percentage or the other unit gives the nearest weight that can be loaded.
 */
export function changedLoad(
  kg: number,
  change: { by: number; unit: GymUnit } | { percent: number },
  gym: GymUnit
): number {
  const shown = plannedIn(kg, gym)
  const inGym = (value: number) => (gym === 'lb' ? value * KG_PER_LB : decimals(value, 2))
  if ('percent' in change) return inGym(loadable(shown * (1 + change.percent / 100), gym))
  const { by, unit } = change
  if (unit === gym) return inGym(shown + by)
  const other = kgOf(by, unit)
  return inGym(loadable(shown + (gym === 'lb' ? other / KG_PER_LB : other), gym))
}

/**
 * The kilos a set starts from when the plan suggests its weight: what the user
 * sees and loads, so 60 kg shown as 130 lb is logged as 130 lb.
 */
export function plannedLoad(kg: number, unit: GymUnit): number {
  if (typedLb(kg) !== null) return decimals(kg, 2)
  const shown = plannedIn(kg, unit)
  return shown === liftedIn(kg, unit) ? kg : kgFromLb(shown)
}

/** How one kind of value is shown, and read back from what was typed. */
interface Kind<U> {
  show: (metric: number, unit: U) => string
  /** `null`: empty, or not a number yet. */
  read: (text: string, unit: U) => number | null
}

const toNumber = (text: string): number | null => {
  const value = text.trim() === '' ? NaN : Number(text)
  return Number.isFinite(value) ? value : null
}

/** Reads kg as they are and lb through `convert`. */
const readWeight = (text: string, inLb: boolean, convert: (lb: number) => number) => {
  const value = toNumber(text)
  return value !== null && inLb ? convert(value) : value
}

export const BODY_WEIGHT: Kind<BodyUnits> = {
  show: (kg, unit) => String(decimals(unit === 'imperial' ? kg / KG_PER_LB : kg, 1)),
  read: (text, unit) => readWeight(text, unit === 'imperial', kgFromLb),
}

/** Feet and inches are one text, `5'7`; see {@link splitFeet}. */
export const HEIGHT: Kind<BodyUnits> = {
  show: (cm, unit) => {
    if (unit === 'metric') return String(decimals(cm, 1))
    // Rounded before it is split, so there is never a 12th inch.
    const inches = Math.round(cm / CM_PER_INCH)
    return joinFeet(String(Math.floor(inches / 12)), String(inches % 12))
  },
  read: (text, unit) => {
    if (unit === 'metric') return toNumber(text)
    if (feetProblem(text)) return null
    const [feet, inches] = splitFeet(text)
    const whole = toNumber(feet)
    // To a whole cm, which always reads as the same inches again.
    return whole === null
      ? null
      : Math.round((whole * 12 + (toNumber(inches) ?? 0)) * CM_PER_INCH)
  },
}

export function splitFeet(text: string): [feet: string, inches: string] {
  const [feet = '', inches = ''] = text.split("'")
  return [feet, inches]
}

/**
 * What makes typed feet and inches unusable. 5.11 ft would be 5 ft 1 in, and
 * 5 ft 15 in is more likely a slip than 6 ft 3 in, so neither is guessed at.
 */
export function feetProblem(text: string): 'feet' | 'inches' | null {
  const [feet, inches] = splitFeet(text)
  if (feet.includes('.')) return 'feet'
  return Number(inches) >= 12 ? 'inches' : null
}

export const joinFeet = (feet: string, inches: string) =>
  feet || inches ? `${feet}'${inches}` : ''

export const LIFTED: Kind<GymUnit> = {
  show: (kg, unit) => String(liftedIn(kg, unit)),
  read: (text, unit) => readWeight(text, unit === 'lb', kgFromLb),
}

export const PLANNED: Kind<GymUnit> = {
  show: (kg, unit) => String(plannedIn(kg, unit)),
  // Not rounded: that is how `typedLb` knows these pounds again.
  read: (text, unit) => readWeight(text, unit === 'lb', (lb) => lb * KG_PER_LB),
}

/**
 * A field. It keeps the stored value and what was typed, in the unit it was typed
 * in. Another unit is only worked out for showing, so switching changes nothing.
 */
export interface Measure<U> {
  stored: number | null
  typed: { text: string; unit: U } | null
}

export const measured = <U>(stored: number | null | undefined): Measure<U> => ({
  stored: stored ?? null,
  typed: null,
})

/** The value in kg or cm: exactly the stored one unless something else was typed. */
export function metricOf<U>(kind: Kind<U>, { stored, typed }: Measure<U>): number | null {
  return typed ? kind.read(typed.text, typed.unit) : stored
}

export function textOf<U>(kind: Kind<U>, measure: Measure<U>, unit: U): string {
  if (measure.typed?.unit === unit) return measure.typed.text
  const metric = metricOf(kind, measure)
  return metric === null ? '' : kind.show(metric, unit)
}

/** Typing the shown value back in is not a change. */
export function typeInto<U>(kind: Kind<U>, { stored }: Measure<U>, text: string, unit: U): Measure<U> {
  const same = stored === null ? text === '' : text === kind.show(stored, unit)
  return { stored, typed: same ? null : { text, unit } }
}

interface Limits {
  min: number
  max: number
}

/** Limits in cm and kg for showing, rounded inwards so that each one is accepted. */
export function imperialLimits({ height, weight }: { height: Limits; weight: Limits }) {
  const feet = (inches: number) => `${Math.floor(inches / 12)} ft ${inches % 12} in`
  return {
    height: {
      min: feet(Math.ceil(height.min / CM_PER_INCH)),
      max: feet(Math.floor(height.max / CM_PER_INCH)),
    },
    weight: {
      min: Math.ceil((weight.min / KG_PER_LB) * 10) / 10,
      max: Math.floor((weight.max / KG_PER_LB) * 10) / 10,
    },
  }
}

const US_TIME_ZONE =
  /^(US\/(?!Samoa$).+|(EST5EDT|CST6CDT|MST7MDT|PST8PDT)|Navajo|America\/(New_York|Detroit|Chicago|Menominee|Denver|Boise|Shiprock|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Atka|Louisville|Indianapolis|Fort_Wayne|Knox_IN|(Kentucky|Indiana|North_Dakota)\/.+)|Pacific\/Honolulu)$/

/**
 * What a new user starts with. The time zone says where the device is; its
 * language does not, since `en-US` is set on devices all over the world. The 50
 * states and Washington, D.C.; the territories start in metric.
 */
export function deviceBodyUnits(
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
): BodyUnits {
  return US_TIME_ZONE.test(timeZone ?? '') ? 'imperial' : 'metric'
}
