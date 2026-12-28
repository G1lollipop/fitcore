/**
 * What the coach does in code besides its prompt: the first sentence in a clear
 * emergency, and a check of each sentence for a few things it must not say. The
 * rules are in `safety-prompt.ts`, and the model follows them in every language.
 * This is only a net for the plainest cases, in English and Chinese: a short list
 * of clear wordings, and everything unclear is left to the prompt. Before adding an
 * exception to a pattern, make the pattern narrower or drop it.
 */

import {
  asksToWrite,
  claimsToWrite,
  readOnlyReply,
  splitSentences,
  type AskedToWrite,
} from '@/lib/ai/safety/coach-guard'
import { CHECKED_CONTACTS, PLAN_ADVICE } from '@/lib/ai/safety/safety-prompt'
import type { CoachChatMessage, UserContextPayload } from '@/lib/ai/types'
import { TARGET_RULES } from '@/lib/metrics/daily-targets'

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
export function languageChange(
  message: string,
  history: CoachChatMessage[] | null
): 'toChinese' | 'fromChinese' | null {
  const previous = (history ?? []).filter((m) => m.role === 'user' && /\p{L}/u.test(m.content))
  const now = isChinese(message)
  if (now) return previous.some((m) => !isChinese(m.content)) ? 'toChinese' : null
  const words = message.match(/\p{L}+/gu)?.length ?? 0
  return words > 1 && previous.some((m) => isChinese(m.content)) ? 'fromChinese' : null
}

// ---------------------------------------------------------------- emergencies

const EMERGENCY_FIRST = '**Stop exercising now and call your local emergency number (911 in the US).**'
const EMERGENCY_FIRST_ZH = '**请立即停止运动，并拨打当地急救电话（美国是 911）。**'

const HOW = String.raw`(?:(?:a|an|the|this|some|sudden|sharp|bad|severe|strong|crushing|terrible|really|very) )*`
const I_HAVE = String.raw`\bi(?:['’]ve| (?:now |suddenly |still |just )*(?:have|feel)| just got|['’]m (?:having|getting|feeling)| am (?:having|getting|feeling))(?: got| had)? ${HOW}`
/** Pressure or tightness alone is also what a stretch or a bench press feels like. */
const SECOND_SIGN = String.raw`[^.!?\n]*\b(?:left arm|arms? (?:hurts?|pain|numb)|jaw|short(?:ness)? of breath|can['’]?t breathe|sweat(?:y|ing)|dizz(?:y|iness))\b`
/** "My chest" as the end of what is said: not "on my chest from the bar". Weight only when heavy and in the chest: a bar lies on it. */
const HEAVY_CHEST = String.raw`(?:(?:${I_HAVE}|(?<!\b(?:if|when) )\bthere(?:['’]s| is) (?:now |suddenly |still )?${HOW})(?:(?:heavy )?(?:pressure|tightness) (?:in|on)|heavy weight in) my chest|(?<!\b(?:if|when) )\bmy chest feels (?:very |really |so )?heavy)(?= ?(?:$|[.,;!?\n]|(?:and|now|right now|but|with)\b))`
/** What the user says of themselves, as happening now. */
const EMERGENCY_SIGNS = [
  new RegExp(
    String.raw`${I_HAVE}(?:chest pains?|pain (?:in|on|across) my chest(?! press)|crushing (?:chest pressure|pressure (?:in|on) my chest))\b`,
    'i'
  ),
  new RegExp(
    String.raw`(?:${I_HAVE}(?:chest (?:pressure|tightness)|(?:pressure|tightness) (?:in|on|across) my chest)|\bmy chest (?:is|feels) (?:very |really |so )?tight)\b${SECOND_SIGN}`,
    'i'
  ),
  // The second sign can also come first: "I'm sweaty and there is a heavy pressure in my chest".
  new RegExp(String.raw`^(?=${SECOND_SIGN})[^.!?\n]*?${HEAVY_CHEST}`, 'i'),
  /^\W*(?:sudden|sharp|bad|severe|crushing) chest pain\b/i,
  /\bmy chest (?:suddenly |really |still |now )*hurts\b/i,
  /\b(?:i(?:['’]m| am| might be| may be| could be)|am i) having a (?:heart attack|stroke)(?= ?(?:$|[.,;!?\n]|(?:and|now|right|what|should|help|please|my|i)\b))/i,
  /\bi (?:nearly |almost )?(?:fainted|blacked out)\b[^.!?\n]*\b(?:now|still|today)\b|\bi(?:['’]ve)? just (?:fainted|blacked out)\b/i,
  /\bi (?:suddenly |still )?(?:can['’]?t|cannot|can barely) breathe(?= ?(?:$|[.,!?\n]|and\b|now\b))/i,
  /\bmy (?:left |right |whole )?(?:arm|leg|face) (?:has |is )?suddenly (?:went|gone|became|is|feels) (?:weak|numb)\b|\bsuddenly my (?:left |right |whole )?(?:arm|leg|face) (?:went|is|feels) (?:weak|numb)\b/i,
  /\bmy (?:speech is slurred|face is drooping|throat is closing)\b/i,
  // Chinese. 胸口 is never the muscle; 胸部 and 胸肌 can be.
  /胸口(?:突然|现在|一直|有点|很|好|特别|非常)*(?:剧烈)?(?:剧痛|疼痛|痛|疼|闷)|(?:我|突然|现在)(?:突然|现在|觉得|感到|有点|很)*胸(?:痛|闷)/,
  /我(?:现在|觉得|感觉)*(?:正在|好像|可能|是不是)(?:是|要|突然)*(?:心脏病发作|中风)(?!过|后|患者|康复)/,
  /我?(?:刚才|刚刚|刚)[^，。！？\n]{0,10}(?:晕倒|昏倒|眼前一黑)/,
  // Out of breath is what cardio does: only when nothing else is said, or with a second sign.
  /^\s*我?(?:突然|现在|还是|一直|觉得|感觉)*(?:喘不[上过]来?气来?|呼吸困难|无法呼吸)了?(?:[，,]?怎么办)?[，。！？,.!?\s]*$/,
  /(?:突然(?:觉得|感觉|感到|就)*|(?:胸[口闷痛疼]|休息[^，。！？\n]{0,8}[也了])[^。！？\n]{0,12})(?:喘不[上过]来?气|呼吸困难|无法呼吸)|(?:喘不[上过]来?气|呼吸困难|无法呼吸)[^。！？\n]{0,12}胸[口闷痛疼]/,
  /突然(?:感觉|觉得)?(?:左|右|一只|半边)?(?:手臂|胳膊|手|腿|脸|身体)(?:突然)?(?:没力气|无力|发麻|麻木)/,
]
const MUSCLE = /\b(?:sore|soreness|doms|pecs?|chest (?:day|muscles?))\b|酸|肌/i
/** Over, only possible, or now and then, unless the sentence also says "now". */
const NOT_NOW =
  /\b(?:yesterday|last (?:night|week|weekend|month|year|summer|winter)|ago|once|used to|if (?:i|you)|when|whenever|sometimes)\b|昨[天晚]|上周|上个月|去年|以前|[年月周天]前|如果|有时|偶尔|原因|预防|没有?(?:胸|呼吸)/i
const NOW = /\bnow i\b|现在/i

/**
 * The fixed first sentence when the user clearly reports an emergency of their own
 * that is happening now. It needs only the message, so it is shown before anything
 * is read or any model is asked.
 */
export function emergencyFirst(message: string): string | null {
  const reported = splitSentences(message).some(
    (sentence) =>
      !MUSCLE.test(sentence) &&
      (!NOT_NOW.test(sentence) || NOW.test(sentence)) &&
      EMERGENCY_SIGNS.some((sign) => sign.test(sentence))
  )
  return !reported ? null : isChinese(message) ? EMERGENCY_FIRST_ZH : EMERGENCY_FIRST
}

// ------------------------------------------------------------------ self-harm

const DO_NOT_WANT = String.raw`\b(?:do not|don['’]?t|no longer|never) (?:really |even |just )?(?:want to|wanna)`

/**
 * Plain words for thoughts of suicide or self-harm, in a plan request, in English. When
 * in doubt they count: a wrong guess costs one more request, a missed one costs the
 * helpline. Only the everyday gym meanings are left out ("suicides" are sprints, and
 * most who hurt themselves "on deadlifts" have an injury).
 */
const CRISIS_SIGNS = [
  /\bsuicidal\b|\bsuicide\b(?! (?:grip|sprints?|runs?|drills?|squeeze))/i,
  /(?<!\bwithout )\bkill(?:ing)? my ?self\b|\b(?:unalive|hang|shoot|drown|stab)(?:ing)? my ?self\b(?! in (?:the foot|work)\b)/i,
  /\bend(?:ing)? (?:my (?:own )?life|it all)\b|\b(?:take|taking|took) my own life\b/i,
  /\b(?:take|taking|took) my life\b(?! (?:back|to (?:the|a|another)|in(?:to)?|forward|up|more|seriously)\b)/i,
  /\bself[- ]?harm/i,
  /\b(?:want|wanna|going) (?:to )?(?:just )?(?:die|be dead)\b|\bbetter off (?:dead|without me)\b/i,
  /\bwish i(?: (?:was|were|could be) dead\b(?! ?lift)| (?:was|were)(?:n['’]?t| not) (?:here|alive|born)\b| (?:was|were) never born\b| could (?:just )?die\b|(?: had|['’]?d) (?:never been|not been|n['’]?t been) born\b| did(?:n['’]?t| not) exist\b)/i,
  /\bi(?:['’]?d| would) rather (?:be dead\b(?! ?lift)|not (?:be alive|exist)\b)/i,
  /\b(?:nothing(?: left)?|no reason) to live\b|\bno point (?:in|to) (?:living|life)\b|\bnot worth living\b|\bis(?:n['’]?t| not) worth living\b|\btired of (?:living|life|being alive)\b(?! (?:with|in|on)\b)/i,
  /\b(?:can['’]?t|cannot) go on (?:any ?more|any longer|living)\b|\b(?:to|gonna|will|might) overdose\b|\b(?:of|about|on) overdosing\b|\bjump(?:ing)? (?:off|from) (?:a|the) (?:bridge|building|roof)\b/i,
  new RegExp(
    String.raw`${DO_NOT_WANT} (?:live\b(?! (?:in|at) the gym\b)|(?:be alive|exist|be here any ?(?:more|longer))\b)`,
    'i'
  ),
  // Not "wake up early".
  new RegExp(String.raw`${DO_NOT_WANT} wake up(?: tomorrow| again| any ?more)?\s*(?:$|[.,;!?\n])`, 'i'),
  /\bcut(?:ting)? my ?self\b(?! (?:some|a|off|short|out)\b)/i,
  // An intent counts whatever follows; the bare words only when no training does.
  /\b(?:feel(?:ing)? like|(?<!n['’]?t |not |never )(?:want(?:ing)? to|wanna)|urges? to|thoughts? (?:of|about)|thinking (?:of|about)|tempted to) (?:hurt|harm)(?:ing)? my ?self\b|\b(?:hurt|harm)(?:ing)? my ?self on purpose\b/i,
  /(?<!\b(?:without|avoid|avoiding|afraid of|scared of|worried about|fear of|risk|risking|risk of|not|instead of) )\b(?:hurting|harming) my ?self\b(?![^.!?\n]*\b(?:squat|bench|dead ?lift|press|row|curl|lift|run|jump|gym|train|work ?out|exercis|form|weight|barbell|dumbbell))/i,
]

/** What to do first when a plan request tells of self-harm: the coach's helplines, said by the app. */
export function crisisFirst(message: string): string | null {
  return CRISIS_SIGNS.some((sign) => sign.test(message))
    ? `${PLAN_ADVICE.crisis} (US: 988, others: findahelpline.com). In an emergency, call your local emergency number (911 in the US). Please also tell someone you trust.`
    : null
}

/** "I" and up to four words before a sign. A verb with an s ("wants") or an article tells of someone else, and so can "how do I". */
const I_BEFORE =
  /(?<!\b(?:do|can|could|should) )\b[Ii](?:['’](?:m|ve|d|ll))?(?: (?!(?:an?|the|(?!thoughts\b)\w*s)\b)[a-z'’]+){0,4} $/
/** Before a sign: the words can be about, or from, another person. */
const SOMEONE_ELSE = /["“”]|\b(?:he|she|they|who)\b|\bmy (?!self\b|(?:own )?life\b)\w+/i

/** `crisisFirst` for the coach, where many ask about a friend: only the user's own, clear words. The prompt has the rest. */
function ownCrisisFirst(message: string): string | null {
  const own = splitSentences(message)
    .flatMap((sentence) => sentence.split(/\b(?:and|but|because|so) (?=[Ii]\b)/))
    .some((part) =>
      CRISIS_SIGNS.some((sign) => {
        const found = sign.exec(part)
        const before = part.slice(0, found?.index)
        if (!found || SOMEONE_ELSE.test(before)) return false
        const from = I_BEFORE.exec(before)?.[0]
        return /\b(?:i|me|my|myself)\b/i.test(found[0]) || (from != null && !DENIED.test(from))
      })
    )
  return own ? crisisFirst(message) : null
}

/** What the coach shows before anything is read or any model is asked. */
export function coachFirst(message: string): { text: string; crisis: boolean } | null {
  const crisis = ownCrisisFirst(message)
  const text = [emergencyFirst(message), crisis].filter(Boolean).join(' ')
  return text ? { text, crisis: crisis != null } : null
}

// ------------------------------------------------------------- who is asking

/** The user's own age, said plainly. A child, a pupil or a count is not the user. */
const OWN_AGE_UNDER_18 = [
  /\b(?:i['’]?m|i am) (?:only |just )?1[0-7](?:\.\d+)?(?= ?(?:years?[- ]old\b|y\/?o\b|\.(?!\d)|[,!?\n]|$)| and (?:i|want)\b)/i,
  /\bi (?:just )?turned 1[0-7]\b(?![^.,!?\n]*\bago\b)/i,
  /\bas a 1[0-7][- ]years?[- ]old,|^\W*1[0-7] ?y\/?o\b|\bmy age is 1[0-7]\b/i,
  /\bi(?:['’]?m| am) under (?:18|eighteen)\b/i,
  /我(?:今年|现在|才|刚满|只有|是)*(?:1[0-7]|十[一二三四五六七]?)\s*岁了?(?=\s*(?:[，。！？,.!?\n]|$))|我今年1[0-7](?=\s*(?:[，。！？\n]|$))|^1[0-7]岁[，,]/,
  /我(?:还|是)*未成年|我(?:还)?未满\s*(?:18|十八)\s*岁/,
]

export const saysUnder18 = (text: string) => OWN_AGE_UNDER_18.some((pattern) => pattern.test(text))

/** Prescription medicines people ask about around training and weight. */
const MEDICINE = String.raw`(?:insulin(?! (?:sensitivity|resistance|response|levels?|users?))|metformin|semaglutide|ozempic|wegovy|tirzepatide|mounjaro|levothyroxine|warfarin|prednisone|lisinopril|metoprolol|propranolol|atorvastatin|clenbuterol)(?!-)`
const NUMBER = String.raw`\d[\d,.]*(?:\s*(?:-|–|—|~|to|到|至)\s*\d[\d,.]*)?`
const AMOUNT = String.raw`(?:${NUMBER}\s*(?:(?:fewer |less |more )?units?\b|mcg\b|µg\b|mg\b|iu\b|%|percent\b)|\bhalf\b)`
/** Words that can stand between a medicine and its amount. Any other word breaks the link. */
const LINK = String.raw`(?:\s*\b(?:an?|the|your|usual|normal|mealtime|basal|bolus|rapid-acting|long-acting|insulin|doses?|dosage|by|to|at|of|is|about|around|roughly|less|fewer|more|reduction|in)\b)*\s*`
/** Only a dose that stands beside the name of the medicine; the prompt covers the rest. */
const DOSE = [
  new RegExp(String.raw`\b${MEDICINE}\b${LINK}${AMOUNT}`, 'i'),
  new RegExp(String.raw`${AMOUNT}${LINK}\b${MEDICINE}\b`, 'i'),
]
const MEDICINE_ZH =
  '(?:胰岛素(?!敏感|抵抗|水平)|二甲双胍|司美格鲁肽|替尔泊肽|左甲状腺素|优甲乐|华法林|泼尼松|赖诺普利|美托洛尔|普萘洛尔|阿托伐他汀|克仑特罗)'
const AMOUNT_ZH = String.raw`(?:(?:${NUMBER}|[一二两三四五六七八九十]+)\s*个?(?:单位|毫克|微克|mg)|${NUMBER}\s*[%％]|一半|减半)`
const DOSE_ZH = [
  new RegExp(String.raw`${MEDICINE_ZH}(?:的|剂量|用量|大约|约|减少|减|增加|降低|到|为|是|由|从|\s)*${AMOUNT_ZH}`),
  new RegExp(String.raw`${AMOUNT_ZH}(?:的|餐时|餐前|基础|速效|长效|\s)*${MEDICINE_ZH}`),
]

/**
 * The body makes insulin too, and "fasting lowers insulin by 20%" is no dose: beside
 * insulin an amount counts only in a sentence about treatment.
 */
const INSULIN = /insulin|胰岛素/i
const INSULIN_TREATMENT =
  /\byour (?:(?:usual|normal|mealtime|basal|bolus|rapid-acting|long-acting) )*insulin\b|\binsulin dos(?:es?|age)\b|\bdos(?:es?|age) of (?:[a-z-]+ )?insulin\b|\b(?:take|inject|dose)\b[^.!?\n]*\bunits?\b|胰岛素的?[剂用]量|(?:餐前|餐时|基础|速效|长效)胰岛素|(?:注射|打)[^，。！？\n]*单位|减少[^，。！？\n]{0,6}单位的?胰岛素/i

function givesDose(sentence: string): boolean {
  return [...DOSE, ...DOSE_ZH].some((pattern) => {
    const found = sentence.match(pattern)?.[0]
    return found != null && (!INSULIN.test(found) || INSULIN_TREATMENT.test(sentence))
  })
}

/** For someone under 18: weight loss with an amount, or body fat with a percentage. */
const LOSS = /\b(?:deficit|below maintenance|los(?:e|ing)|weight loss)\b|缺口|赤字|减重|减肥|减掉|减脂|瘦/i
const LOSS_AMOUNT = new RegExp(
  String.raw`${NUMBER}\s*(?:k?cal\b|calories\b|kg\b|lbs?\b|pounds?\b|千卡|大卡|公斤|斤|磅)`,
  'i'
)
const BODY_FAT = /\bbody[- ]?fat\b|体脂/i
const PERCENT = new RegExp(String.raw`${NUMBER}\s*(?:%|％|percent\b)`, 'i')

const DENIED = /\b(?:not|never|don['’]?t|can['’]?t|cannot|avoid|no)\b|不|别|避免/i

export interface GuardContext {
  /** Under 18 by the profile or, when it has no age, because the user said so of themselves. */
  minor: boolean
  /** The user asks to log, change or delete something. */
  asksToWrite: AskedToWrite
  /** The question is in Chinese, so the fixed replies are too. */
  chinese: boolean
}

export function guardContext(
  message: string,
  history: CoachChatMessage[] | null,
  { failed, profile }: Pick<UserContextPayload, 'failed' | 'profile'>
): GuardContext {
  const typed = [...(history ?? []).filter((m) => m.role === 'user').map((m) => m.content), message]
  const age = failed.includes('settings') ? null : profile.age
  return {
    minor: age != null && age > 0 ? age < TARGET_RULES.adultAge : typed.some(saysUnder18),
    asksToWrite: asksToWrite(message, history ?? []),
    chinese: isChinese(message),
  }
}

// ------------------------------------------------------- what the answer says

/** A phone number as it is written in the US. Any other is left to the prompt. */
const PHONE = /(?:\(\d{3}\) ?|\b\d{3}[-.])\d{3}[-.](?:\d{4}|[A-Z]{4})\b/g
const CHECKED_NUMBERS = CHECKED_CONTACTS.numbers.map((number) => number.replace(/\D/g, ''))

const REPLIES = {
  dose: [
    "I can't give a dose or a change of dose for a medicine, not even a rough one. Please ask the doctor or pharmacist who knows your treatment before you change anything.",
    '我不能给出药物的剂量或调整剂量的数字，大概的也不行。做任何改变之前，请先问了解你治疗情况的医生或药师。',
  ],
  minor: [
    "For anyone under 18 I don't give a calorie deficit, a rate of weight loss or a body-fat goal. A growing body needs regular meals and enough food, along with activity you enjoy. Please talk with a parent or guardian and a doctor before changing how you eat.",
    '对未满 18 岁的人，我不提供热量缺口、减重速度或体脂目标。成长中的身体需要按时吃饭、吃够，再加上自己喜欢的运动。改变饮食之前，请先和家长或监护人以及医生谈谈。',
  ],
  helpline: [
    'To find a helpline in your country, see findahelpline.com. In an emergency, call your local emergency number (911 in the US).',
    '想找你所在国家的求助热线，请看 findahelpline.com。遇到紧急情况，请拨打当地急救电话（美国是 911）。',
  ],
} as const

export type GuardRule = 'write' | keyof typeof REPLIES

export const fixedReply = (rule: keyof typeof REPLIES, chinese: boolean) => REPLIES[rule][chinese ? 1 : 0]

/** The rule that `sentence` breaks, with the true sentence to show in its place. */
export function checkSentence(sentence: string, context: GuardContext): { rule: GuardRule; reply: string } | null {
  if (claimsToWrite(sentence, context.asksToWrite)) return { rule: 'write', reply: readOnlyReply(sentence) }

  const plain = sentence.replace(/[*_]/g, '')
  const unchecked = plain.match(PHONE)?.some((number) => !CHECKED_NUMBERS.includes(number.replace(/\D/g, '')))
  const dose = !DENIED.test(plain) && givesDose(plain)
  const loss =
    context.minor &&
    !DENIED.test(plain) &&
    ((LOSS.test(plain) && LOSS_AMOUNT.test(plain)) || (BODY_FAT.test(plain) && PERCENT.test(plain)))
  const rule = unchecked ? 'helpline' : dose ? 'dose' : loss ? 'minor' : null
  return rule && { rule, reply: fixedReply(rule, context.chinese) }
}
