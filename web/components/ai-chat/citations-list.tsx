'use client'

import type { Citation } from '@/lib/ai/types'
import { useT } from '@/lib/i18n/provider'
import { isHttpUrl } from './utils'

/** How the works in the index are stored, e.g. "auto_issn_protein.txt": nothing for a reader. */
const isFileName = (source: string) => /^\w+\.txt$/.test(source)

export function CitationsList({ citations }: { citations: Citation[] }) {
  const t = useT()
  if (citations.length === 0) return null
  return (
    <section className="mt-5">
      <h4 className="pb-1.5 text-sm text-muted-foreground">{t.aiChat.citations}</h4>
      <ol className="space-y-1.5">
        {citations.map((c, i) => (
          <li key={c.id ?? `${c.source}-${i}`} className="flex gap-2 rounded-2xl bg-secondary px-4 py-3 text-sm">
            <span className="w-4 shrink-0 text-muted-foreground">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="leading-snug font-bold wrap-anywhere">{c.title}</p>
              {c.source &&
                !isFileName(c.source) &&
                (isHttpUrl(c.source) ? (
                  <a
                    href={c.source.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    // Padding makes a one-line link a full touch target.
                    className="-my-1.5 block truncate py-2.5 text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
                  >
                    {c.source}
                  </a>
                ) : (
                  <p className="mt-0.5 wrap-anywhere text-muted-foreground">{c.source}</p>
                ))}
              {c.snippet && <p className="mt-0.5 line-clamp-2 text-muted-foreground">{c.snippet}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
