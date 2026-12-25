/**
 * Finds the numbers in a coach reply so they can be set as figures instead of
 * running text. Only what the reply itself says: nothing is computed or added.
 */

import { withoutMarkers } from './cited-sources'
import type { InlineNode, MarkdownBlock } from './markdown'

const NUMBER = String.raw`[~≈<>≤≥]?\s?\d[\d,.]*`
const UNIT = String.raw`(?:%|k?cal(?:ories)?|kg|mg|g|lbs?|ml|l|litres?|liters?|hours?|minutes?|mins?|seconds?|secs?|days?|weeks?|months?|sets?|reps?|sessions?|workouts?|times|steps)`
/** "1.6–2.2 g/kg", "2,680 kcal", "10 to 20 sets per week", "150 g". */
const FIGURE = new RegExp(String.raw`^${NUMBER}(?:\s?(?:-|–|to)\s?\d[\d,.]*)?\s?${UNIT}(?![a-z]).{0,18}$`, 'i')

const plain = (nodes: InlineNode[]) => nodes.map((node) => node.text).join('')

/**
 * The figure an answer leads with: the first number with a unit it puts in bold,
 * if that is in its opening paragraph. Null when there is none.
 */
export function leadFigure(blocks: MarkdownBlock[]): string | null {
  const first = blocks[0]
  if (first?.type !== 'paragraph') return null
  for (const node of first.lines.flat()) {
    if (node.type !== 'strong') continue
    // Its source number stays in the sentence below.
    const text = withoutMarkers(node.text).trim().replace(/[.,:;]$/, '')
    if (FIGURE.test(text)) return text
  }
  return null
}

export interface FigureRow {
  label: string
  value: string
}

/**
 * A list where every item is "Label: 120 g" reads better as a two-column table.
 * Null when any item is something else, so no text is ever dropped.
 */
export function figureRows(items: InlineNode[][]): FigureRow[] | null {
  if (items.length < 2) return null
  const rows: FigureRow[] = []
  for (const item of items) {
    const match = /^([^:\d][^:]{0,31}):\s*(.*\d.*)$/.exec(plain(item).trim())
    const value = match?.[2].trim().replace(/\.$/, '')
    if (!match || !value || value.length > 26) return null
    rows.push({ label: match[1].trim(), value })
  }
  return rows
}
