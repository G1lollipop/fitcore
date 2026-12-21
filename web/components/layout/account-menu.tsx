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
    // 44px target around a 34px circle; the margin lines the circle up with the page edge.
    <button
      type="button"
      onClick={openSettings}
      aria-label={t.nav.account}
      className="group -mr-[5px] flex size-11 shrink-0 items-center justify-center rounded-full outline-none"
    >
      <span className="flex size-[34px] items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground transition-opacity group-hover:opacity-85 group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background">
        {initial}
      </span>
    </button>
  )
}
