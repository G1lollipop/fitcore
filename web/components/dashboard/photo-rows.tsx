'use client'

import { Loader2, RotateCcw, XIcon } from 'lucide-react'
import { DemoSignUp } from '@/components/demo/sign-up'
import { useMealPhoto } from '@/components/log-form/meal-photo-context'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

/**
 * Photos that are being read, as rows of the day's list and on phones in place of its one
 * line. A message over the page would cover Start. One that failed stays until it is tried again or taken away, and one the
 * user has to look at until it was looked at.
 */
export function PhotoRows({ className }: { className?: string }) {
  const t = useT()
  const text = t.logForm.photo
  const { inProgress } = useMealPhoto()
  if (inProgress.length === 0) return null
  return (
    <ul
      className={cn(
        'shrink-0',
        // Several on a low phone share the room there is.
        inProgress.length > 1 &&
          'max-md:max-h-max max-md:min-h-14 max-md:flex-[1_1_0] max-md:overflow-y-auto max-md:overscroll-contain',
        className
      )}
    >
      {inProgress.map(({ previewUrl, note, failed, unsure }) => (
        <li key={previewUrl} className="flex min-h-14 shrink-0 items-center gap-3 py-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewUrl}
            alt={t.dashboard.photoResult.photoAlt}
            className="size-12 shrink-0 rounded-xl object-cover"
          />
          {failed ? (
            <div role="alert" className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <b className="min-w-0 flex-1 text-[15px] leading-snug text-destructive">
                  {failed.title}
                </b>
                {failed.demoOver && (
                  <DemoSignUp className="h-11 shrink-0 rounded-lg px-2 text-sm font-bold transition-colors hover:bg-secondary" />
                )}
                {failed.retry && (
                  <button
                    type="button"
                    onClick={failed.retry}
                    className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-bold transition-colors hover:bg-secondary"
                  >
                    <RotateCcw size={14} aria-hidden />
                    {text.retry}
                  </button>
                )}
                <button
                  type="button"
                  onClick={failed.dismiss}
                  aria-label={text.dismiss}
                  className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <XIcon size={18} aria-hidden />
                </button>
              </div>
              <p className="-mt-1.5 pb-1 text-[13px] leading-snug text-muted-foreground">
                {failed.reason}
              </p>
            </div>
          ) : unsure ? (
            <>
              <p role="status" className="min-w-0 flex-1 leading-snug">
                <span className="line-clamp-1 text-[17px] first-letter:uppercase wrap-anywhere">
                  {unsure.name}
                </span>
                <span className="text-sm text-muted-foreground">{text.notSaved}</span>
              </p>
              <button
                type="button"
                onClick={unsure.check}
                aria-label={text.check.openAria(unsure.name)}
                className="h-11 shrink-0 rounded-lg px-2 text-[15px] font-semibold underline underline-offset-4"
              >
                {text.check.open}
              </button>
            </>
          ) : (
            <p role="status" className="min-w-0 flex-1 leading-snug">
              <span className="flex items-center gap-2 text-[17px]">
                <Loader2 size={16} aria-hidden className="shrink-0 animate-spin" />
                {text.reading}
              </span>
              {note && (
                <span className="line-clamp-1 text-sm text-muted-foreground wrap-anywhere">
                  “{note}”
                </span>
              )}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
