import { CalendarDays, ChartNoAxesColumn, MessageCircle, type LucideIcon } from 'lucide-react'
import type { Dictionary } from '@/lib/i18n'

type NavKey = keyof Dictionary['nav']

export type NavId = 'dashboard' | 'nutrition' | 'coach'

export interface NavItem {
  id: NavId
  /** Dictionary key (under `nav`) for the label. */
  labelKey: NavKey
  /** Beside the label in the tab bar, never instead of it. */
  icon: LucideIcon
}

/**
 * The app's three destinations, shared by the phone tab bar and the top bar.
 * Today and Record are views of the home route; Coach is the panel owned by
 * `useCoach()`, so choosing it leaves the current view mounted underneath.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'dashboard', labelKey: 'dashboard', icon: CalendarDays },
  { id: 'nutrition', labelKey: 'nutrition', icon: ChartNoAxesColumn },
  { id: 'coach', labelKey: 'coach', icon: MessageCircle },
]
