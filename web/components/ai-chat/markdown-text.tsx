'use client'

import { Fragment, useMemo } from 'react'
import { parseMarkdown, type InlineNode } from '@/lib/ai/markdown'

function Inline({ nodes }: { nodes: InlineNode[] }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.type) {
          case 'strong':
            return <strong key={i} className="font-semibold">{node.text}</strong>
          case 'em':
            return <em key={i}>{node.text}</em>
          case 'code':
            return (
              <code key={i} className="rounded bg-secondary/70 px-1 py-px font-mono text-[12px]">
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

/** A coach reply's Markdown rendered as elements (no raw HTML). */
export function MarkdownText({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return (
    <div className="space-y-2">
      {blocks.map((block, i) => {
        if (block.type === 'heading') {
          return (
            <p key={i} className="font-semibold">
              <Inline nodes={block.content} />
            </p>
          )
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul'
          return (
            <ListTag
              key={i}
              className={`space-y-1 pl-4 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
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
