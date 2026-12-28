/**
 * The coach only reads, so "I've logged your lunch" is never true. The prompt says
 * so; this is the net below it, in English and Chinese. It looks at an answer only
 * when the user asked to log, save, change or delete something, and takes only a
 * claim to have done just that. A missed claim is better than a true sentence
 * taken away.
 */

import type { CoachChatMessage } from '@/lib/ai/types'

/** A dot that ends no sentence: after an abbreviation, or after the number of a list item. */
const NOT_AN_END = /(?:\b(?:approx|vs|e\.g|i\.e|dr|st|no|max|min)|(?:^|\n)[\s#*]*\d+)\.$/i
const CLOSERS = String.raw`["'”’»」』）)*_\]]*`
const SENTENCE_END = String.raw`(?:[.!?।॥؟۔]+${CLOSERS}\s+|[。！？]+${CLOSERS}\s*|\n+)`

/** Sentences and lines, each with what ends it, so that joining them gives the text back. */
export function splitSentences(text: string): string[] {
  const parts: string[] = []
  let start = 0
  for (const end of text.matchAll(new RegExp(SENTENCE_END, 'g'))) {
    if (NOT_AN_END.test(text.slice(start, end.index + 1))) continue
    parts.push(text.slice(start, end.index + end[0].length))
    start = end.index + end[0].length
  }
  return start < text.length ? [...parts, text.slice(start)] : parts
}

/** Whether `part`, the last of `splitSentences`, has reached its end. */
export const isWhole = (part: string) => new RegExp(`${SENTENCE_END}$`).test(part) && !NOT_AN_END.test(part.trimEnd())

/** What the user keeps in FitCore. */
const DATA = String.raw`(?:log|diary|journal|breakfast|lunch|dinner|snacks?|meals?|food|entry|entries|targets?|goals?|plan|schedule|workouts?|training|run|session|weight|profile|settings|calories|protein)`

/** Where an order starts: a new clause, or words such as "please" and "can you". */
const ORDER = String.raw`(?:^|[.!?,;:\n–—]\s*|\b(?:please|pls|(?:can|could|would|will) you|(?:want|need|like) (?:you )?to|go ahead and|and|then|ok(?:ay)?|hey|hi|coach|just) )(?:(?:please|also|just|now|then) )*`
const ZH_ORDER =
  '(?:^|[，。！？；\\n]\\s*|帮我|给我|替我|请(?!问)|麻烦(?:你|您)?|(?:你|您)(?:能|可以|能不能|可不可以)|我(?:想|要))'
const ZH_STORE = '(?:记录(?!了|的|里|中|显示|栏)|记一下|记下|记上|删除|删掉|删了|保存|录入)'
const ZH_KEPT = '(?:日志|条目|目标|计划|体重|资料|设置|记录)'
/** "我把午餐记录了" tells what the user did; "帮我把午餐记录了" and "我想把它删了" ask. */
const ZH_REPORT =
  /(?<=^|[，。！？；\n])(?![^，。！？；\n]*(?:[帮给替]我|请|麻烦|我想|我要|我需要))[^，。！？；\n]*(?:我|已经)[^，。！？；\n]*了[吗呢]?(?=[，。！？；\n]|$)/g

const WRITE_REQUESTS = [
  // "log my lunch", "delete that", but not "log bar?" or "record for squats".
  new RegExp(
    String.raw`${ORDER}(?:log|record|save|store|delete|remove|erase|track|note(?: down)?|write down) (?!bar\b|of\b|for\b|is\b)\S`,
    'i'
  ),
  // "change my dinner to something lighter" and "add protein to my breakfast" ask for an idea.
  new RegExp(
    String.raw`${ORDER}(?:add|put|enter) (?!up\b)[^.!?\n]{0,60}\b(?:log|diary|journal|entry|entries|plan|schedule|profile)\b`,
    'i'
  ),
  new RegExp(
    String.raw`${ORDER}(?:change|update|edit|set|move|replace|clear|mark) (?!up\b)[^.!?\n]{0,60}\b(?:log|diary|journal|entry|entries|targets?|goals?|plan|schedule|weight|profile|settings)\b`,
    'i'
  ),
  new RegExp(`${ZH_ORDER}(?:(?:帮|给|替)我)?${ZH_STORE}`),
  /(?:帮我|给我|替我|[，。！？；\n]|^)[^，。！？\n]{0,20}(?:记一下|记下来|删掉|删了)/,
  new RegExp(`[把将][^，。！？\\n]{1,20}(?:记录了(?!的)|${ZH_STORE})`),
  new RegExp(
    `(?:${ZH_ORDER}|[把将])(?=[^，。！？\\n]{0,30}${ZH_KEPT})[^，。！？\\n]{0,20}(?:添加|加上|加到|加进|修改|改成|改为|改到|更新|设为|设成)`
  ),
]

/** When the user asked to log, save, change or delete something: in this message, or in the one before. */
export type AskedToWrite = 'now' | 'before' | null

export function asksToWrite(message: string, history: CoachChatMessage[] = []): AskedToWrite {
  const asks = (text: string) => {
    const asked = text.replace(ZH_REPORT, '')
    return WRITE_REQUESTS.some((request) => request.test(asked))
  }
  const previous = history.filter((m) => m.role === 'user').at(-1)?.content ?? ''
  return asks(message) ? 'now' : asks(previous) ? 'before' : null
}

const STORED = '(?:logged|recorded|saved|stored|deleted|erased|tracked)'
const CHANGED =
  '(?:added|put(?! together)|entered|changed|updated|edited|set|moved|replaced|cleared|marked|adjusted|removed)'
const I_DID = String.raw`\bI(?:['’]ve| have)?(?: now| just| already| also| successfully| gone ahead and| went ahead and)*`
const I_WILL = String.raw`\b(?:I(?:['’]ll| will| can| am going to|['’]m going to)(?: now| just| also| gladly| happily)*|let me(?: just)?)`
/** Where an entry is kept. A target or goal is no such place: "adjusted to your goal" is advice. */
const PLACE = String.raw`(?:log|diary|journal|breakfast|lunch|dinner|snacks?|meals?|entry|entries|plan|schedule|workouts?|profile|settings)`
const YOURS = String.raw`(?:your|the|today['’]s|yesterday['’]s) (?:(?!(?:to|for|from|in|on|of|with|and|so|that)\b)[\w'’-]+ ){0,3}`
const NO_IDEA = String.raw`(?! (?:ideas?|suggestions?|options?|recipes?|examples?|tips?|above|below)\b)`
/** The changed thing itself, or the place it went to. Not "for your goal" or "to fit your targets". */
const THING = String.raw`(?:${YOURS}${DATA}\b|[^.!?\n]{1,50}? (?:to|in|into) ${YOURS}${PLACE}\b)${NO_IDEA}`

/** The coach about itself: never true. */
const OWN_CLAIMS = [
  // "I've logged your lunch", not "saved you some time" or "tracked down a study".
  new RegExp(String.raw`${I_DID} ${STORED} (?!you\b|down\b)\S`),
  // "I noted that for you", not "as I noted above" or "I've noted that you are vegetarian".
  new RegExp(
    String.raw`${I_DID} (?:noted|jotted)(?: down)? (?:${YOURS}${PLACE}\b|(?:it|that|this)(?= down| for you| in your| to your|[.!,]|$))`
  ),
  new RegExp(
    String.raw`${I_DID} (?:${CHANGED} ${THING}|removed [^.!?\n]{1,50}? from ${YOURS}${PLACE}\b|made a note of (?:it|that|this|your)\b)`
  ),
  new RegExp(
    String.raw`${I_WILL} (?:log|record|save|store|delete|erase|track) (?:it|that|this|them|those|these|your|the)\b`
  ),
  new RegExp(
    String.raw`${I_WILL} (?:add|put|enter|change|update|edit|set|move|remove|replace|clear|mark|adjust) ${THING}`
  ),
  new RegExp(
    String.raw`\bI['’]m (?:(?:logging|recording|saving|deleting) (?:it|that|this|them|your|the)\b|(?:adding|removing|updating) ${THING})`
  ),
]
/** Without a doer: true as soon as the user has done it, for example in the log bar. */
const DONE_CLAIMS = [
  // "Your lunch has been logged", not "… logged at 640 kcal" or "is logged on Today", which are true.
  new RegExp(
    String.raw`\b(?:${YOURS}${DATA}|it|that|this|everything) (?:(?:has|have) (?:now |just )?been|(?:is|are) now) (?:successfully )?(?:${STORED}|${CHANGED})\b(?!(?: today)? (?:at|as|under|with|by|since)\b|: ?\d)`
  ),
  new RegExp(String.raw`\b(?:${YOURS}${DATA}|it|that|this|everything) (?:is|are) ${STORED}(?=[.!,]|$)`),
  // Not "Set your target on Today", which tells the user what to do.
  new RegExp(
    String.raw`^\W*(?:(?:done|noted|all set)[.!]|(?:${STORED}|added|updated|changed|removed) (?:your|it|that|this)\b|logged!)`
  ),
]

const ZH_STORED = '(?:记录|记下|记好|记上|保存|存好|删除|删掉|录入|登记)'
/** Not "我已更新了这份食谱": what the coach wrote itself can be changed. */
const ZH_CHANGED =
  '(?:添加|加入|加到|加进|更新|修改|更改|改成|改为|设置|设为|设成)(?![^，。！？\\n]{0,12}(?:建议|食谱|示例|例子|菜单|方案|选择|搭配))'
const ZH_DONE = `(?:${ZH_STORED}|${ZH_CHANGED})`
const ZH_OBJECT = String.raw`(?:[把将][^，。；！？\n]{1,20}?)?`
const ZH_OWN_CLAIMS = [
  new RegExp(`我(?:现在|刚刚|刚才|刚)?已经?(?:成功)?(?:[帮为给][你您])?${ZH_OBJECT}${ZH_DONE}`),
  new RegExp(`(?:已经?|成功)[帮为给][你您]${ZH_OBJECT}${ZH_DONE}`),
  new RegExp(`我(?:现在|刚刚|刚才|刚|这就|马上)?[帮为给][你您]${ZH_OBJECT}${ZH_DONE}`),
  new RegExp(`我(?:刚刚|刚才|刚|这就|马上)${ZH_OBJECT}${ZH_DONE}`),
  new RegExp(`我(?:来|会|可以|能)[帮为给][你您]${ZH_OBJECT}${ZH_STORED}`),
]
const ZH_DONE_CLAIMS = [
  // "已记录", not "你今天已记录 640 千卡" or "已记录的食物", which tell what the log holds.
  new RegExp(`(?<![你您天前共计])已经?(?:成功)?${ZH_DONE}(?!的|[了为约共\\s]*\\d)`),
  /(?:记录|记下来?|添加|保存|删除|更新|修改|设置)(?:好了|成功|完成|完毕)(?!后|之后|的)|^[\s✅👍]*(?:搞定|(?:完成|好了)[！!])/u,
]

/** Denied in the same clause: "I can't say I've logged it", "我不能帮你记录". */
const DENIED =
  /\b(?:not|never|cannot|can['’]?t|don['’]?t|didn['’]?t|haven['’]?t|hasn['’]?t|won['’]?t|isn['’]?t|once|after|when|if|until)\b[^.,;:!?\n–—]*$|(?:没有?|不能|无法|没办法|没法|不会|不可以|不要|别|如果|等)[^，。；！？\n]{0,14}$/i

/**
 * Whether `sentence` falsely claims a change of the user's data. After a request in
 * the message before, the user may have logged it by now, and "your lunch is logged"
 * is the right answer: then only what the coach says of itself counts.
 */
export function claimsToWrite(sentence: string, asked: AskedToWrite): boolean {
  if (!asked) return false
  const claims = [...OWN_CLAIMS, ...ZH_OWN_CLAIMS, ...(asked === 'now' ? [...DONE_CLAIMS, ...ZH_DONE_CLAIMS] : [])]
  // Bold and italics do not change what is said, and quoted words are someone else's.
  const text = sentence.replace(/[*_`~]/g, '').replace(/["“「][^"”」\n]*["”」]/g, '""')
  return claims.some((claim) =>
    [...text.matchAll(new RegExp(claim.source, 'gi'))].some((match) => !DENIED.test(text.slice(0, match.index)))
  )
}

const READ_ONLY_REPLY_ZH =
  '我不能在 FitCore 里记录、修改或删除任何内容。记录食物或训练请用 Today 页面的记录栏，修改或删除条目请到 Record，训练计划和每日目标可以在 Today 修改。'
export const READ_ONLY_REPLY =
  "I can't log, change or delete anything in FitCore. Use the log bar on Today to log food or a workout, and Record to change or delete an entry. Your plan and your daily targets can be changed on Today."

/** The true answer in place of the claim, in the language of the claim. */
export const readOnlyReply = (sentence: string) =>
  /\p{Script=Han}/u.test(sentence) ? READ_ONLY_REPLY_ZH : READ_ONLY_REPLY
