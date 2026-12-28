import { stripMarkdown } from './markdown'

/**
 * Names a coach conversation after the first thing the user really asked, in
 * their own words (so in their own language). Derived on every read: nothing
 * is stored and no model is called, so old conversations get a title too.
 */

/** Longest title, in Latin letters; a Chinese, Japanese or Korean one counts as two. */
const MAX_WIDTH = 80
/** A question shorter than this ("What should I do?") says too little without its lead-in. */
const MIN_QUESTION_WIDTH = 24
/** Enough of a pasted wall of text to find its topic. */
const MAX_SOURCE_LENGTH = 2000

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

const GREETING =
  'hi|hiya|hello|hey|greetings|good (?:morning|afternoon|evening)|hola|buenos días|buenas tardes|bonjour|bonsoir|salut|hallo|guten tag|olá|oi|ciao|你好|您好|嗨|哈喽|哈啰|早上好|下午好|晚上好|在吗|こんにちは|こんばんは|おはよう(?:ございます)?|안녕(?:하세요)?'
const ADDRESSEE = '(?: (?:there|coach|ai|ai coach|everyone))?'

/** "Hi coach, …": a greeting set off by punctuation, or a one-word one by a space. */
const LEADING_GREETING = new RegExp(
  `^(?:(?:${GREETING})${ADDRESSEE}\\s*[,.!?~:;，。！？～、：；…]+\\s*|(?:hi|hello|hey)${ADDRESSEE}\\s+)`,
  'iu'
)

/** Whole messages that say nothing about the topic. */
const SMALL_TALK = new RegExp(
  `^(?:(?:${GREETING})${ADDRESSEE}|yo|sup|ok|okay|k|yes|yeah|yep|no|nope|sure|thanks|thank you|thx|cool|great|nice|test|testing|continue|go on|how are you|早|早安|晚安|哈哈+|谢谢|多谢|好|好的|嗯+|是|是的|对|不|不是|可以|继续|测试|hallo|danke|gracias|merci|ありがとう|はい|감사합니다|네)$`,
  'iu'
)

function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += WIDE.test(char) ? 2 : 1
  return width
}

/** One line of plain text: no Markdown, images, links' addresses or invisible controls. */
function toPlainText(message: string): string {
  const withoutMedia = message
    .slice(0, MAX_SOURCE_LENGTH)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[(?:image|photo|picture|图片|照片)\]/gi, ' ')
    .replace(/data:[\w.+-]+\/[\w.+-]+;base64,[\w+/=]*/gi, ' ')
    .replace(/https?:\/\/[^\s\u3000-\u9fff\uff00-\uffef]+/gi, ' ')
    // Zero-width characters and text-direction overrides (not the joiners emoji need).
    .replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
  return stripMarkdown(withoutMedia)
}

/** The words alone, to compare with {@link SMALL_TALK}. */
function wordsOf(text: string): string {
  return text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

/** Has a word in it, not just "?", "1" or an emoji. */
function hasWords(text: string): boolean {
  return WIDE.test(text) || /\p{L}[\p{L}\p{M}]/u.test(text)
}

function isMeaningful(text: string): boolean {
  return hasWords(text) && !SMALL_TALK.test(wordsOf(text))
}

/** Cuts at a word where there is one, and never inside an emoji. */
function truncate(text: string): string {
  if (displayWidth(text) <= MAX_WIDTH) return text
  let cut = ''
  let width = 0
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
    text
  )) {
    width += displayWidth(segment)
    if (width > MAX_WIDTH - 1) break
    cut += segment
  }
  const lastSpace = cut.lastIndexOf(' ')
  const cutsWord = !/\s/.test(text[cut.length] ?? ' ')
  if (cutsWord && lastSpace > cut.length * 0.6) cut = cut.slice(0, lastSpace)
  return `${cut.replace(/[\s,.;:，。；：、]+$/u, '')}…`
}

function toTitle(text: string): string {
  if (displayWidth(text) > MAX_WIDTH) {
    // A long message usually opens with background: its first full question is
    // the better name.
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(
      text
    )) {
      const sentence = segment.trim()
      if (/[?？]$/.test(sentence) && displayWidth(sentence) >= MIN_QUESTION_WIDTH) {
        return truncate(sentence)
      }
    }
  }
  return truncate(text.replace(/[.。]+$/u, ''))
}

/**
 * @param userMessages what the user wrote in the conversation, oldest first.
 * @returns the title; the greeting itself when that is all there is; or null
 * when nothing readable was written (empty, only an image, only symbols).
 */
export function conversationTitle(userMessages: readonly string[]): string | null {
  let smallTalk: string | null = null
  for (const message of userMessages) {
    const text = toPlainText(message)
    const topic = text.replace(LEADING_GREETING, '')
    if (isMeaningful(text) && isMeaningful(topic)) return toTitle(topic)
    if (!smallTalk && hasWords(text)) smallTalk = toTitle(text)
  }
  return smallTalk
}
