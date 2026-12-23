'use client'

import { useSettings } from '@/components/settings/settings-context'
import { useT } from '@/lib/i18n/provider'

interface AccountMenuProps {
  userName: string
}

/** Account initial in the top bar. Opens the Settings sheet. */
export function AccountMenu({ userName }: AccountMenuProps) {
  const t = useT()
  const { open: openSettings } = useSettings()
  const displayName = userName || t.nav.myAccount
  const initial = displayName.trim().charAt(0).toUpperCase() || '?'

  return (
    <button
      type="button"
      onClick={openSettings}
      aria-label={t.nav.account}
      className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-secondary text-[15px] font-bold text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {initial}
    </button>
  )
}
