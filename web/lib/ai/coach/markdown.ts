/**
 * A small, safe reader for the Markdown the coach's models write: paragraphs,
 * `#` headings, `-`/`*`/`1.` lists, **bold**, *italic* and `code`. It returns
 * plain data (never HTML), so a reply can't inject markup into the page.
 * Anything it doesn't recognise stays as text.
 */

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'code'; text: string }

export type MarkdownBlock =
  | { type: 'paragraph'; lines: InlineNode[][] }
  | { type: 'heading'; content: InlineNode[] }
  /** `start`: the number of the first item, which is not 1 when something stood in between. */
  | { type: 'list'; ordered: boolean; start?: number; items: InlineNode[][] }

const INLINE = /(\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|`([^`\n]+?)`|\*([^*\s][^*\n]*?)\*|(?<![\w])_([^_\s][^_\n]*?)_(?![\w]))/g

export function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0
    if (start > last) nodes.push({ type: 'text', text: text.slice(last, start) })
    if (m[2] !== undefined || m[3] !== undefined) nodes.push({ type: 'strong', text: m[2] ?? m[3] })
    else if (m[4] !== undefined) nodes.push({ type: 'code', text: m[4] })
    else nodes.push({ type: 'em', text: m[5] ?? m[6] })
    last = start + m[0].length
  }
  if (last < text.length) nodes.push({ type: 'text', text: text.slice(last) })
  return nodes
}

const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/
const HEADING = /^\s*#{1,6}\s+(.*)$/

export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  let paragraph: InlineNode[][] | null = null
  let list: Extract<MarkdownBlock, { type: 'list' }> | null = null

  const closeParagraph = () => {
    if (paragraph) blocks.push({ type: 'paragraph', lines: paragraph })
    paragraph = null
  }
  const closeList = () => {
    if (list) blocks.push(list)
    list = null
  }

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    if (line.trim() === '') {
      closeParagraph()
      closeList()
      continue
    }
    const heading = HEADING.exec(line)
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBERED.exec(line)
    if (heading) {
      closeParagraph()
      closeList()
      blocks.push({ type: 'heading', content: parseInline(heading[1]) })
    } else if (bullet || numbered) {
      closeParagraph()
      const ordered = Boolean(numbered)
      if (list && list.ordered !== ordered) closeList()
      if (!list) {
        const start = Number(numbered?.[1] ?? 1)
        list = { type: 'list', ordered, ...(start !== 1 && { start }), items: [] }
      }
      list.items.push(parseInline(bullet ? bullet[1] : numbered![2]))
    } else {
      closeList()
      if (!paragraph) paragraph = []
      paragraph.push(parseInline(line.trim()))
    }
  }
  closeParagraph()
  closeList()
  return blocks
}

/** The reply as plain text, for previews: no `**`, `#` or list markers. */
export function stripMarkdown(source: string): string {
  return parseMarkdown(source)
    .flatMap((block) =>
      block.type === 'paragraph'
        ? block.lines
        : block.type === 'heading'
          ? [block.content]
          : block.items
    )
    .map((nodes) => nodes.map((n) => n.text).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Text of a passage without its markup, for the preview of a source. A stored preview is one
 * line, cut at any place, so headings are found in the middle of it too.
 */
export function plainPassage(passage: string): string {
  const text = passage
    .replace(/<\/?(?:i|b|em|strong|sub|sup)>/gi, '')
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|[>*+-])\s+|(?<=\s)#{2,6}\s+/g, '')
  return parseInline(text)
    .map((node) => node.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

/** What the files put above a work's text. */
const FILE_HEAD = /^(?:Title|Source URL|License|Tags):/
/** What a publisher adds says nothing about the work. */
const PUBLISHER_NOTE = /\b(?:competing interests?|publisher|this journal)\b/i
const EXCERPT_CHARS = 180
/** A full stop after these ends no sentence: "Smith et al. found". */
const ABBREVIATION = /(?:\b(?:al|vs|cf|ca|approx|no|figs?|eq|refs?|dr|e\.g|i\.e|[A-Z])\.)$/i

/** The sentences of one line. What is left at its end without a full stop is none. */
function sentencesOf(line: string): string[] {
  const sentences: string[] = []
  let start = 0
  for (const end of line.matchAll(/[.!?]["”')\]]*(?=\s+["“'([]*[A-Z]|\s*$)/g)) {
    if (ABBREVIATION.test(line.slice(start, end.index + 1))) continue
    sentences.push(line.slice(start, end.index + end[0].length).trim())
    start = end.index + end[0].length
  }
  return sentences
}

/** Starts like a sentence (a passage can begin in the middle of one) and is made of words, not of numbers. */
function readsWell(sentence: string): boolean {
  // The key under a table: "RT: resistance training; ET: endurance training".
  if ((sentence.match(/[:=;] /g)?.length ?? 0) > 2) return false
  const parts = sentence.split(' ')
  const words = parts.filter((part) => /^["“'([]*\p{L}[\p{L}'’-]+[\])"”',.;:!?]*$/u.test(part))
  return /^["“'([]*\p{Lu}/u.test(sentence) && words.length >= 6 && words.length >= parts.length * 0.6
}

/**
 * What the user is shown of a whole passage: its first readable sentence and what follows in
 * the same paragraph. Tables with their captions, headings and references are skipped; empty when nothing is left.
 */
export function passageExcerpt(passage: string): string {
  let afterTable = false
  for (const line of passage.split(/\r?\n/)) {
    // The line right below a table is its caption.
    const caption = afterTable
    afterTable = line.includes('|')
    if (caption || afterTable || FILE_HEAD.test(line) || HEADING.test(line) || PUBLISHER_NOTE.test(line)) continue
    const sentences = sentencesOf(plainPassage(line))
    const first = sentences.findIndex(readsWell)
    if (first < 0) continue
    const text = sentences.slice(first).join(' ')
    if (text.length <= EXCERPT_CHARS) return text
    return `${text.slice(0, text.lastIndexOf(' ', EXCERPT_CHARS - 1))}…`
  }
  return ''
}
