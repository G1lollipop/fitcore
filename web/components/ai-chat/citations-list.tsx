'use client'

import { ArrowUpRight } from 'lucide-react'
import type { Citation } from '@/lib/ai/types'
import { useT } from '@/lib/i18n/provider'
import bylines from '@/research-index/bylines.json'
import links from '@/research-index/links.json'
import { isHttpUrl } from './utils'

/** How the works in the index are stored, e.g. "auto_issn_protein.txt": nothing for a reader. */
const isFileName = (source: string) => /^\w+\.txt$/.test(source)

const lookUp = (list: Record<string, string>, name: string) => (Object.hasOwn(list, name) ? list[name] : undefined)

/**
 * Where a source can be read. Answers name a work by its file, so the link is looked up
 * here, as are its authors and licence: that way they are also there for older answers.
 */
function linkOf(source: string): string | undefined {
  const name = source.trim()
  if (isHttpUrl(name)) return name
  return lookUp(links, name)
}

/**
 * The works an answer used. It does not say which sentence rests on which. Nor does it show
 * their `snippet`, which is kept for the feedback: a sentence out of a passage, first or best
 * matching, is often beside the question (docs/coach-research-eval.md).
 */
export function CitationsList({ citations }: { citations: Citation[] }) {
  const t = useT()
  if (citations.length === 0) return null
  return (
    <section className="mt-5">
      <h4 className="pb-1.5 text-sm text-muted-foreground">{t.aiChat.citations}</h4>
      <ul className="space-y-1.5">
        {citations.map((c) => {
          const link = linkOf(c.source ?? '')
          const byline = lookUp(bylines, c.source?.trim() ?? '')
          return (
            <li
              key={JSON.stringify([c.source, c.title])}
              className="relative flex min-h-11 gap-2 rounded-2xl bg-secondary px-4 py-3 text-sm transition-colors has-[a:hover]:bg-accent"
            >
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
                {byline && <p className="mt-0.5 wrap-anywhere text-muted-foreground">{byline}</p>}
                {c.source && !isFileName(c.source) && (
                  <p className="mt-0.5 wrap-anywhere text-muted-foreground">{c.source}</p>
                )}
              </div>
              {link && <ArrowUpRight size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
