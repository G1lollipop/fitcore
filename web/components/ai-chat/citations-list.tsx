'use client'

import { ArrowUpRight } from 'lucide-react'
import type { Citation } from '@/lib/ai/types'
import { useT } from '@/lib/i18n/provider'
import { plainPassage } from '@/lib/ai/markdown'
import links from '@/research-index/links.json'
import { isHttpUrl } from './utils'

/** How the works in the index are stored, e.g. "auto_issn_protein.txt": nothing for a reader. */
const isFileName = (source: string) => /^\w+\.txt$/.test(source)

/**
 * Where a source can be read. Answers name a work by its file, so the link is looked up
 * here: that way it is also there for answers from before the coach had links.
 */
function linkOf(source: string): string | undefined {
  const name = source.trim()
  if (isHttpUrl(name)) return name
  return Object.hasOwn(links, name) ? (links as Record<string, string>)[name] : undefined
}

/**
 * One entry for each work. The answer's "[n]" counts passages, so an entry keeps the
 * number of every passage of its work, and shows the first of them.
 */
function byWork(citations: Citation[]) {
  const works = new Map<string, Citation & { numbers: number[] }>()
  citations.forEach((citation, i) => {
    const key = JSON.stringify([citation.source, citation.title])
    const work = works.get(key)
    const number = citation.number ?? i + 1
    if (work) work.numbers.push(number)
    else works.set(key, { ...citation, numbers: [number] })
  })
  return [...works]
}

export function CitationsList({ citations }: { citations: Citation[] }) {
  const t = useT()
  if (citations.length === 0) return null
  return (
    <section className="mt-5">
      <h4 className="pb-1.5 text-sm text-muted-foreground">{t.aiChat.citations}</h4>
      <ol className="space-y-1.5">
        {byWork(citations).map(([key, c]) => {
          const link = linkOf(c.source ?? '')
          return (
            <li
              key={key}
              className="relative flex min-h-11 gap-2 rounded-2xl bg-secondary px-4 py-3 text-sm transition-colors has-[a:hover]:bg-accent"
            >
              <span className="max-w-14 min-w-4 shrink-0 text-muted-foreground">{c.numbers.join(', ')}</span>
              <div className="min-w-0 flex-1">
                {link ? (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    // The whole box is its target.
                    className="block leading-snug font-bold wrap-anywhere underline decoration-input underline-offset-2 outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring"
                  >
                    {c.title}
                    <span className="sr-only"> {t.aiChat.opensInNewTab}</span>
                  </a>
                ) : (
                  <p className="leading-snug font-bold wrap-anywhere">{c.title}</p>
                )}
                {c.source && !isFileName(c.source) && (
                  <p className="mt-0.5 wrap-anywhere text-muted-foreground">{c.source}</p>
                )}
                {/* Answers from before the excerpts were sentences can hold rows of a table. */}
                {c.snippet && !c.snippet.includes('|') && (
                  <p className="mt-0.5 line-clamp-2 text-muted-foreground">{plainPassage(c.snippet)}</p>
                )}
              </div>
              {link && <ArrowUpRight size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
