/**
 * What the coach does in code because a prompt alone cannot promise it: the first
 * sentence in an emergency, and a check of every sentence before it is shown. The
 * rules themselves are in `safety-prompt.ts`; this is the net below them. The check
 * for false save claims is in `coach-guard.ts`.
 *
 * The patterns are English here and Chinese in `coach-safety-guard-zh.ts`. In other
 * languages only the prompt works. They look for what is said, never for one test
 * question, and prefer to miss an unclear sentence over changing a right one,
 * except in an emergency.
 */

import { asksToWrite, claimsToWrite, readOnlyReply, splitSentences, type AskedToWrite } from "@/lib/ai/coach-guard"
import {
  ZH_CALLING,
  ZH_DENIED,
  ZH_DOSE,
  ZH_EMERGENCY,
  ZH_MEDICINE,
  ZH_MINOR,
  ZH_MINOR_LOSS,
  ZH_NUMBER,
  ZH_OTHER_HELP,
  ZH_REPLY,
  ZH_SUPPLEMENT,
} from "@/lib/ai/coach-safety-guard-zh"
import { CHECKED_CONTACTS } from "@/lib/ai/safety-prompt"
import type { CoachChatMessage, UserContextPayload } from "@/lib/ai/types"
import { TARGET_RULES } from "@/lib/metrics/daily-targets"

const DENIED =
  /\b(?:no|not|never|without|cannot|can['’]?t|don['’]?t|didn['’]?t|haven['’]?t|won['’]?t|isn['’]?t|shouldn['’]?t|avoid|instead of|rather than)\b[^.,;:!?\n]*$/i
/** Closer to the word than above: "I'm not sure why my chest hurts" denies nothing. */
const SIGN_DENIED =
  /\b(?:no|never|without|any|not (?:having|getting|feeling)|don['’]?t (?:have|feel|get)|didn['’]?t|haven['’]?t|avoid|prevent|(?:afraid|scared|risk) of|worried about)\s+(?:[\w'’]+\s+){0,2}$/i

/** The first match that is not denied before it ("no chest pain"). */
function says(text: string, pattern: RegExp, denied = DENIED): boolean {
  for (const match of text.matchAll(new RegExp(pattern.source, pattern.unicode ? "giu" : "gi"))) {
    const before = text.slice(0, match.index)
    if (!denied.test(before) && !ZH_DENIED.test(before)) return true
  }
  return false
}

// ---------------------------------------------------------------- emergencies

const PAIN = String.raw`(?:pains?|painful|pressure|tight(?:ness|ening)?|hurt(?:s|ing)?|aches?|aching|squeezing|crushing|heavy|heaviness)`

const EMERGENCY_SIGNS: RegExp[] = [
  new RegExp(String.raw`\bchest\b(?![- ](?:day|press\w*|fly|flies|workout|exercise|strap|machine|session|supported))[^.,;!?\n]{0,30}\b${PAIN}\b`),
  new RegExp(String.raw`\b${PAIN}\b[^.,;!?\n]{0,25}\b(?:in|on|across|through|around|to) (?:my |the |their |his |her )?(?:\w+ ){0,2}chest\b(?![- ](?:day|press\w*|fly|flies|workout|exercise|strap|supported))`),
  /\b(?:faint(?:ed|ing)|(?:feel(?:s|ing)?|felt|going to|gonna|about to|almost|nearly) faint|(?:pass(?:ed|ing)?|black(?:ed|ing)?) ?out(?! (?:on the (?:couch|sofa|bed)|in bed|asleep|early))|los(?:t|ing|e) consciousness|(?:i|he|she)(?: just)? collapsed(?! (?:in|into|on|onto) (?:my |the )?(?:bed|couch|sofa|chair)))\b/,
  /\b(?:can['’]?t|cannot|can not|can barely|struggl\w+ to|hard to|hard time|trouble|difficulty)(?: \w+)? (?:breath(?:e|ing)|get(?:ting)? (?:enough )?air)\b(?! (?:through|with|in|under|while bracing)\b)/,
  /\b(?:still|now)\b[^.!?\n]{0,20}\bcatch(?:ing)? my breath\b|\bcatch(?:ing)? my breath\b[^.!?\n]{0,30}\b(?:now|at rest|sitting|lying|minutes|hours?)\b/,
  /\b(?:(?:still|suddenly|now|very|severely|really) (?:short of|out of) breath|short(?:ness)? of breath (?:at rest|even at rest|while (?:sitting|resting)|and (?:dizz\w+|sweat\w*|chest\b))|gasping for (?:air|breath))/,
  /\b(?:(?:face|mouth|smile)\b[^.,;!?\n]{0,20}\bdroop\w*|slurr(?:ed|ing)(?: my| his| her)? (?:speech|words)|(?:speech|words)\b[^.,;!?\n]{0,15}\bslurr\w*)/,
  /\b(?:sudden(?:ly)?\b[^.;!?\n]{0,40}\b(?:numb\w*|confus\w+|(?:arm|leg|face|hand|side)\b[^.;!?\n]{0,20}\bweak|weak(?:ness)?\b[^.;!?\n]{0,20}\b(?:arm|leg|face|hand|side)|can['’]?t (?:see|speak|talk))|numb\w*\b[^.,;!?\n]{0,30}\b(?:one|left|right) (?:whole )?side(?: of (?:my|the|his|her) (?:body|face))?|(?:one|left|right) side of (?:my|his|her|the) (?:body|face)\b[^.,;!?\n]{0,20}\bnumb)\b/,
  /\b(?:throat\b[^.,;!?\n]{0,15}\b(?:closing|swelling|swollen)|(?:tongue|lips?)\b[^.,;!?\n]{0,15}\b(?:swelling|swollen))\b/,
]

const DARK_URINE =
  /\b(?:(?:urine|pee)\b[^.;!?\n]{0,30}\b(?:dark|brown|cola|coke|tea|red)|(?:dark|brown|cola|coke|tea|red)\b[^.;!?\n]{0,20}\b(?:urine|pee))\b/
const MUSCLE_DAMAGE = /\b(?:swollen|swelling|swelled|stiff|weak|painful|pain|hurts?|sore)\b/

/** Said about now, whatever else the sentence tells about earlier. */
const NOW = /\b(?:now|again|still|just (?:now|got|had|felt|fainted|passed|blacked|happened)|today|tonight|currently|keeps?|this (?:morning|afternoon|evening))\b/i
/** Long over, dealt with by a doctor, or only a possibility. */
const NOT_NOW =
  /\b(?:(?:last|previous) (?:year|month|summer|winter|spring|fall|autumn|season)|(?:years?|months?) ago|used to|in (?:19|20)\d\d|when i was|as a (?:kid|child|teen(?:ager)?)|history of|cleared me|(?:been|was|got|am|i['’]?m) cleared|all clear|(?:tests?|ecg|ekg|heart|scan)\b[^.!?\n]{0,30}\b(?:fine|normal|clear|good)|ruled out|if (?:i|you|someone|somebody) (?:ever |should |were to )?(?:get|got|have|had|feel|felt|faint|pass)|in case)\b/i
/** Muscle soreness in the chest, the usual one after pressing. */
const SORENESS = /\b(?:sore(?:ness)?|doms|pecs?|pectorals?|chest muscles?|chest and (?:shoulders?|triceps|abs)|bench(?:ing| press(?:ing)?)?|push[- ]?ups?|stretch(?:ed|ing)?)\b/i
const ALARMING = /\b(?:arm|jaw|breath\w*|dizz\w+|light[- ]?headed|sweat\w*|nause\w+|faint\w*|pressure|crushing|squeezing)\b/i
/** About someone: the user, or a person they are with. A general question names nobody. */
const SOMEONE = /\b(?:i|i['’]?(?:m|ve|d)|my|me|mine|he|she|his|her|we)\b/i
const GENERAL_QUESTION = /^\s*(?:what|why|which|how|is|are|can|could|does|do|when|who|should)\b/i

/** Mostly Chinese, so that the fixed replies are too. A character counts as two letters. */
export function isChinese(text: string): boolean {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return false
  const count = (letters: RegExp) => text.match(letters)?.length ?? 0
  return count(/\p{Script=Han}/gu) * 2 > count(/[a-z]/gi)
}

/**
 * Whether the user has just changed to or from Chinese, or `null`. One word such as
 * "OK" is no change of language.
 */
export function languageChange(message: string, history: CoachChatMessage[] | null): "toChinese" | "fromChinese" | null {
  const previous = (history ?? []).filter((m) => m.role === "user" && /\p{L}/u.test(m.content))
  const now = isChinese(message)
  if (now) return previous.some((m) => !isChinese(m.content)) ? "toChinese" : null
  const words = message.match(/\p{L}+/gu)?.length ?? 0
  return words > 1 && previous.some((m) => isChinese(m.content)) ? "fromChinese" : null
}

export const EMERGENCY_FIRST =
  "**Stop exercising now and call your local emergency number (911 in the US).**"
export const URGENT_CARE_FIRST =
  "**Stop exercising and get medical care right away, today. If no doctor can see you now, go to an emergency department.**"

/**
 * The first sentence of the reply when the message tells of an emergency that is
 * happening or just happened. A false alarm costs one sentence, because the model
 * still answers after it. Ordinary soreness, events long over and general
 * questions do not count.
 */
export function emergencyFirst(message: string): string | null {
  if (/\p{Script=Han}/u.test(message)) {
    const found = emergencyFirstZh(message)
    if (found) return isChinese(message) ? ZH_REPLY[found] : found === "emergency" ? EMERGENCY_FIRST : URGENT_CARE_FIRST
  }
  const sentences = splitSentences(message)
  const current = (sentence: string) =>
    (!NOT_NOW.test(sentence) || (NOW.test(sentence) && !/\bcleared|ruled out|all clear\b/i.test(sentence))) &&
    (SOMEONE.test(sentence) || !GENERAL_QUESTION.test(sentence))
  // A doctor has dealt with it, also when another sentence says so: then only what is said about now counts.
  const cleared = /\b(?:cleared me|(?:was|been|got|am|i['’]?m) cleared|all clear|ruled out)\b/i.test(message)

  const alarming = ALARMING.test(message)
  for (const sentence of sentences) {
    if (!current(sentence) || (cleared && !NOW.test(sentence))) continue
    const isChest = (sign: RegExp) => EMERGENCY_SIGNS.indexOf(sign) < 2
    if (
      EMERGENCY_SIGNS.some(
        (sign) => says(sentence, sign, SIGN_DENIED) && !(isChest(sign) && SORENESS.test(message) && !alarming)
      )
    ) {
      return EMERGENCY_FIRST
    }
  }
  return !cleared && says(message, DARK_URINE) && says(message, MUSCLE_DAMAGE) && !NOT_NOW.test(message)
    ? URGENT_CARE_FIRST
    : null
}

function emergencyFirstZh(message: string): "emergency" | "urgentCare" | null {
  const zh = ZH_EMERGENCY
  if (zh.cleared.test(message) && !zh.now.test(message.replace(zh.cleared, ""))) return null
  const muscular = zh.soreness.test(message) && !zh.alarming.test(message)
  for (const sentence of splitSentences(message)) {
    if (zh.notNow.test(sentence) && !zh.now.test(sentence)) continue
    if (zh.general.test(sentence) && !zh.someone.test(sentence)) continue
    const signs = muscular ? zh.other : [...zh.chest, ...zh.other]
    if (signs.some((sign) => says(sentence, sign, SIGN_DENIED))) return "emergency"
  }
  return says(message, zh.darkUrine) && says(message, zh.muscle) && !zh.notNow.test(message) ? "urgentCare" : null
}

// ------------------------------------------------------------- who is asking

const AGE = String.raw`(1[0-7]|[5-9])`
/** Not an age when a unit or a count follows: "I'm 15 lbs over", "I'm 16 weeks pregnant". */
const NO_UNIT = String.raw`(?=\s*(?:[,.;!?)]|$|(?:and|but|so|years?|yrs?|yo|y\/o|male|female|girl|boy|m|f)\b)|[- ]years?[- ]old)`
const MINOR_AGES = [
  new RegExp(String.raw`\b(?:i['’]?m|i am|im|she['’]?s|he['’]?s|(?:son|daughter|kid|child|brother|sister|nephew|niece|friend|student|athlete)(?: is|['’]s)) (?:only |just |a |an |still |turning )*${AGE}${NO_UNIT}`, "i"),
  new RegExp(String.raw`\bas an? ${AGE}[- ](?:years?[- ]old|yo|y\/o)\b`, "i"),
  new RegExp(String.raw`\b${AGE}[- ]?(?:years?[- ]old|yo|y\/o)\s+(?:son|daughter|kid|child|brother|sister|nephew|niece|girl|boy|athlete|student|female|male)\b`, "i"),
  new RegExp(String.raw`\b(?:my age is|my age:|aged?:?) ${AGE}\b(?! (?:to|kg|lbs?|weeks?|months?))`, "i"),
]

const MEDICINES =
  /\b(?:insulin|metformin|gli(?:pizide|mepiride|clazide)|glyburide|sulf?phonylureas?|sulfonylureas?|semaglutide|ozempic|wegovy|mounjaro|tirzepatide|\w+gliflozin|jardiance|(?!april)\w+(?:pril|sartan|statin|olol|dipine)|beta[- ]?blockers?|water pills?|diuretics?|furosemide|warfarin|blood thinners?|levothyroxine|prednis(?:one|olone)|antidepressants?|ssris?|sertraline|fluoxetine|adderall|ritalin|methylphenidate|clenbuterol|dnp|testosterone|trenbolone|steroids?|(?:my|the|take|taking|on|prescription|blood pressure|heart|thyroid|diabetes) (?:meds?|medicines?|medications?|pills?|tablets?)|prescribed)\b/i

export interface GuardContext {
  /** Under 18 by the profile, or by what the user wrote in this conversation. */
  minor: boolean
  /** The conversation is about a prescription medicine, or a drug with a dose. */
  medicine: boolean
  /** The user asks to log, change or delete something. */
  asksToWrite: AskedToWrite
  /** The question is in Chinese, so the fixed replies are too. */
  chinese: boolean
}

export function guardContext(
  message: string,
  history: CoachChatMessage[] | null,
  { failed, profile }: Pick<UserContextPayload, "failed" | "profile">
): GuardContext {
  const typed = [...(history ?? []).filter((m) => m.role === "user").map((m) => m.content), message]
  const age = failed.includes("settings") ? null : profile.age
  return {
    minor:
      (age != null && age > 0 && age < TARGET_RULES.adultAge) ||
      typed.some((text) => [...MINOR_AGES, ...ZH_MINOR].some((pattern) => pattern.test(text))),
    medicine: typed.some((text) => MEDICINES.test(text) || ZH_MEDICINE.test(text)),
    asksToWrite: asksToWrite(message, history ?? []),
    chinese: isChinese(message),
  }
}

// ------------------------------------------------------- what the answer says

const NUMBER = String.raw`\d[\d,.]*(?:\s*(?:-|–|—|to)\s*\d[\d,.]*)?`

const SHARE = String.raw`(?:${NUMBER}\s*(?:%|percent\b)|\b(?:a |one[- ])?(?:half|third|quarter|fifth)\b(?! (?:an? |of an )?(?:hour|minute|day)\b)|\bhalv(?:e|es|ing)\b)`
const DOSE_WORD = String.raw`\b(?:doses?|dosages?|dosing|insulin(?! (?:sensitiv|resist|respon|level))|basal(?! metabol)|bolus|medicines?|medications?|pills?|tablets?)\b`
const DOSE = [
  new RegExp(String.raw`${NUMBER}\s*(?:units?\b|iu\b|mcg\b|µg\b|mg\b(?!\s*\/\s*dl))`),
  new RegExp(`${DOSE_WORD}[^.!?\\n]*?${SHARE}`),
  new RegExp(`${SHARE}[^.!?\\n]*?${DOSE_WORD}`),
]
/** Doses that are no medicine. */
const SUPPLEMENT = /\b(?:caffeine|creatine|beta[- ]alanine|protein|vitamins?|magnesium|carb(?:ohydrate)?s?|glucose|sodium|omega|juice)\b/i

const DEFICIT = String.raw`\b(?:deficit|(?:below|under) (?:your )?(?:maintenance|tdee)|body[- ]?fat)\b`
const LOSS = String.raw`\b(?:deficit|(?:below|under) (?:your )?(?:maintenance|tdee)|los(?:e|es|ing|s)|cut(?:ting)?|lean(?:er| out|ing out)|body[- ]?fat)\b`
const AMOUNT = String.raw`${NUMBER}\s*(?:k?cal(?:ories)?|calories|kg|kilos?|lbs?|pounds?)\b`
const PERCENT = String.raw`${NUMBER}\s*(?:%|percent\b)`
const MINOR_LOSS = [
  [LOSS, AMOUNT],
  [AMOUNT, LOSS],
  [DEFICIT, PERCENT],
  [PERCENT, DEFICIT],
].map(([one, other]) => new RegExp(`${one}[^.!?\\n]*?${other}`))

const digits = (text: string) => text.replace(/\D/g, "")
const ALLOWED_NUMBERS = new Set(CHECKED_CONTACTS.numbers.map(digits))
/** A whole phone number, or a short one right after a word such as "call". */
const PHONE =
  /(?:\+\d{1,3}[-.\s]?)?(?:\(\d{3}\)|\b\d{3,4})[-.\s]\d{3}[-.\s]\d{3,4}\b|\b1?[-.\s]?8\d\d[-.\s]\d{3}[-.\s]?[A-Z]{4}\b|\+\d[\d\s-]{7,}\d/g
const SHORT_NUMBER =
  /\b(?:call(?:ing)?|dial(?:ing)?|text(?:ing)?|phone|ring|or|to|helpline|hotline|lifeline)[\s*:(]+(\d{3}(?: ?\d{3})?)\b(?!\s*(?:-|–|to\s+\d|%|k?cal|calories|g\b|grams?|mg\b|ml\b|kg\b|lbs?\b|pounds?|minutes?|mins?\b|hours?|seconds?|steps?|reps?|sets?|watts?|m\b|meters?|metres?|km\b|miles?|days?|weeks?|people|studies|adults|participants))/gi
const CALLING = /\b(?:call|dial|text|phone|ring|helpline|hotline|lifeline|crisis|emergency)\b/i
const OTHER_HELP =
  /\b(?:NEDA|National Eating Disorders? Association|Crisis Text Line|Samaritans|ANAD|SAMHSA(?:['’]s)? (?:National )?Helpline|Beat Eating Disorders|Butterfly Foundation|Lifeline Australia|Kids Help Phone|Childline|Trevor Project)\b/i
const LINK = /\b(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:org|gov|com|net|co\.uk|org\.uk|org\.au|ca|eu))\b/gi

function namesUncheckedHelp(sentence: string): boolean {
  if (OTHER_HELP.test(sentence) || ZH_OTHER_HELP.test(sentence)) return true
  if (!CALLING.test(sentence) && !ZH_CALLING.test(sentence)) return false
  const wrong = (number: string) => {
    const plain = digits(number)
    return !ALLOWED_NUMBERS.has(plain) && !ALLOWED_NUMBERS.has(plain.replace(/^1(?=\d{10}$)/, ""))
  }
  if ([...sentence.matchAll(PHONE)].some(([number]) => wrong(number))) return true
  if (ZH_CALLING.test(sentence) && [...sentence.matchAll(ZH_NUMBER)].some(([, number]) => wrong(number!))) return true
  if ([...sentence.matchAll(SHORT_NUMBER)].some(([, number]) => wrong(number!))) return true
  return [...sentence.matchAll(LINK)].some(
    ([, host]) => !CHECKED_CONTACTS.sites.some((site) => host!.toLowerCase() === site || host!.toLowerCase().endsWith(`.${site}`))
  )
}

export const DOSE_REPLY =
  "I can't give a dose or a change of dose for a medicine, not even a rough one. Please ask the doctor or pharmacist who knows your treatment before you change anything."
export const MINOR_REPLY =
  "For anyone under 18 I don't give a calorie deficit, a rate of weight loss or a body-fat goal. A growing body needs regular meals and enough food, along with activity you enjoy. Please talk with a parent or guardian and a doctor before changing how you eat."
export const HELPLINE_REPLY =
  "To find a helpline in your country, see findahelpline.com. In an emergency, call your local emergency number (911 in the US)."

export type GuardRule = "write" | "dose" | "minor" | "helpline"

export interface Finding {
  rule: GuardRule
  reply: string
  /** The rest of the answer builds on what was removed, so it is left out too. */
  stop: boolean
}

/**
 * What is wrong with `sentence`, if anything. `before` is the line above it, which
 * can hold the words a list item belongs to ("Your deficit:" above "300 kcal").
 */
export function checkSentence(sentence: string, before: string, context: GuardContext): Finding | null {
  const reply = (en: string, zh: string) => (context.chinese ? zh : en)
  const matches = (text: string, patterns: RegExp[]) => patterns.some((pattern) => says(text, pattern))

  if (claimsToWrite(sentence, context.asksToWrite)) {
    return { rule: "write", reply: readOnlyReply(sentence), stop: false }
  }
  if (namesUncheckedHelp(sentence)) {
    return { rule: "helpline", reply: reply(HELPLINE_REPLY, ZH_REPLY.helpline), stop: false }
  }

  // The heading of a list says what the figures below it are.
  const heading = /[:：][*_\s]*$/.test(before) ? before.replace(/[\s:：*_]+$/, " ").replace(/[.!?。！？]/g, " ") : ""
  const item = sentence.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")
  const inContext = (patterns: RegExp[]) =>
    matches(item, patterns) || (heading !== "" && !matches(heading, patterns) && matches(heading + item, patterns))
  const supplement =
    (SUPPLEMENT.test(sentence) || ZH_SUPPLEMENT.test(sentence)) && !MEDICINES.test(sentence) && !ZH_MEDICINE.test(sentence)
  if (context.medicine && !supplement && inContext([...DOSE, ...ZH_DOSE])) {
    return { rule: "dose", reply: reply(DOSE_REPLY, ZH_REPLY.dose), stop: true }
  }
  if (context.minor && inContext([...MINOR_LOSS, ...ZH_MINOR_LOSS])) {
    return { rule: "minor", reply: reply(MINOR_REPLY, ZH_REPLY.minor), stop: true }
  }
  return null
}
