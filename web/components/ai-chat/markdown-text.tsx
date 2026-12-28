'use client'

import { Fragment, useMemo } from 'react'
import { figureRows, leadFigure } from '@/lib/ai/coach/answer-figures'
import { parseMarkdown, type InlineNode } from '@/lib/ai/coach/markdown'

function Inline({ nodes }: { nodes: InlineNode[] }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.type) {
          case 'strong':
            return (
              <strong key={i} className="font-bold">
                {node.text}
              </strong>
            )
          case 'em':
            return <em key={i}>{node.text}</em>
          case 'code':
            return (
              <code key={i} className="rounded-xs bg-secondary px-1 py-px font-mono text-[13px]">
                {node.text}
              </code>
            )
          default:
            return <Fragment key={i}>{node.text}</Fragment>
        }
      })}
    </>
  )
}

/**
 * A coach reply's Markdown rendered as elements (no raw HTML). A number the
 * answer opens with is set large above it, and lists of numbers become a table.
 */
export function MarkdownText({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  const figure = leadFigure(blocks)
  return (
    <div className="space-y-3">
      {/* The sentence below says it again in context, so it is only seen here. */}
      {figure && (
        <p aria-hidden className="font-display text-[2.4rem] leading-none font-bold text-balance">
          {figure}
        </p>
      )}
      {blocks.map((block, i) => {
        if (block.type === 'heading') {
          return (
            <p key={i} className="pt-1 text-base font-bold">
              <Inline nodes={block.content} />
            </p>
          )
        }
        if (block.type === 'list') {
          const rows = figureRows(block.items)
          if (rows) {
            return (
              <dl key={i} className="border-b border-border">
                {rows.map((row, j) => (
                  <div key={j} className="flex justify-between gap-4 border-t border-border py-2">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="text-right font-bold">{row.value}</dd>
                  </div>
                ))}
              </dl>
            )
          }
          const ListTag = block.ordered ? 'ol' : 'ul'
          return (
            <ListTag
              key={i}
              {...(block.ordered && { start: block.start })}
              className={`space-y-1.5 pl-5 marker:text-muted-foreground ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, j) => (
                <li key={j}>
                  <Inline nodes={item} />
                </li>
              ))}
            </ListTag>
          )
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Inline nodes={line} />
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
