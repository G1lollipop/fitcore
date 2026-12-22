'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { StatusPage } from '@/components/ui/status-page'
import { useT } from '@/lib/i18n/provider'

export interface ErrorPageProps {
  error: unknown
  /** Reads and renders the page again. */
  retry: () => void
}

/** Shared by `app/error.tsx` and `app/global-error.tsx`. */
export function ErrorPage({ error, retry }: ErrorPageProps) {
  const t = useT()
  useEffect(() => {
    console.error('[error-page]', error)
  }, [error])

  return (
    <StatusPage title={t.resilience.errorTitle} description={t.resilience.errorBody}>
      <Button type="button" onClick={() => retry()}>
        {t.common.tryAgain}
      </Button>
      <Button asChild variant="outline">
        {/* A full page load, to leave behind whatever broke. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/">{t.resilience.backToToday}</a>
      </Button>
    </StatusPage>
  )
}
