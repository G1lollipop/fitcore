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
  | { type: 'list'; ordered: boolean; items: InlineNode[][] }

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
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/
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
      if (!list) list = { type: 'list', ordered, items: [] }
      list.items.push(parseInline((bullet ?? numbered)![1]))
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
 * The start of a passage as plain text, for the preview of a source. A preview is one line,
 * cut at any place, so headings and table rows are found in the middle of it too.
 */
export function plainPassage(passage: string): string {
  const text = passage
    .replace(/<\/?(?:i|b|em|strong|sub|sup)>/gi, '')
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|[>*+-])\s+|(?<=\s)#{2,6}\s+/g, '')
    // The rule under a table's head, then the walls between its cells.
    .replace(/\|?(?:\s*:?-{3,}:?\s*\|)+/g, ' ')
    .replace(/\s*\|[\s|]*/g, ' ')
  return parseInline(text)
    .map((node) => node.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}
