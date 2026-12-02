'use client'

import { motion } from 'framer-motion'
import { Flame, UtensilsCrossed } from 'lucide-react'
import type { WeeklyTrendData, WeeklyTrendDay } from '@/app/actions/types'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import { formatCalendarDate, getTodayDate } from '@/lib/utils/date'
import { useTabActive } from '@/components/dashboard/tab-active-context'

interface WeeklyActivityProps {
  data?: WeeklyTrendData
  className?: string
}

/** Maps a JS `getDay()` (0=Sun) to a Monday-first index for `weekdays`. */
function monFirstIndex(jsDay: number): number {
  return (jsDay + 6) % 7
}

/** Week-of-month (1-based) for a `YYYY-MM-DD` date, matching the server heuristic. */
function weekOfMonth(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  const firstDay = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  return Math.ceil((d + firstDay) / 7)
}

/**
 * Bar height as a share of the cell's drawing area: the week's peak fills it,
 * and any logged value stays visible as a stub rather than rounding to 0.
 */
function barHeight(kcal: number, max: number): number {
  if (kcal <= 0) return 0
  return Math.max(4, Math.round((kcal / max) * 100))
}

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.1,
    },
  },
}

const cellVariants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.16, 1, 0.3, 1] as const } },
}

/**
 * Weekly trend heat-row: each cell shows the day's intake (primary) and burn
 * (accent) as stacked mini-bars, with a backing tint that scales with the
 * higher of the two. Today is outlined and pulses softly.
 */
export function WeeklyActivity({ data, className }: WeeklyActivityProps) {
  const t = useT()
  const active = useTabActive()
  const days: WeeklyTrendDay[] =
    data?.days ??
    t.dashboard.weekdays.map((label, i) => ({
      dateIso: '',
      dayLabel: label,
      kcalIntake: 0,
      kcalBurn: 0,
      workoutMinutes: 0,
      isToday: false,
      // Force a today on the first cell only when rendering empty fallback so
      // skeleton states stay visually centered.
      ...(i === 0 ? { isToday: true } : {}),
    }))

  // Prefer a locale-derived weekday label from the ISO date so real data
  // follows the selected language; fall back to the server-provided label.
  const labelFor = (day: WeeklyTrendDay): string => {
    if (day.dateIso) {
      // A date-only ISO string parses as UTC midnight, so read the weekday in
      // UTC too — `getDay()` would shift it a day in zones west of UTC.
      const d = new Date(day.dateIso)
      if (!Number.isNaN(d.getTime())) {
        return t.dashboard.weekdays[monFirstIndex(d.getUTCDay())]
      }
    }
    return day.dayLabel
  }
  // Derive the week label on the client so it follows the selected language,
  // from the app's calendar day (not the browser's clock) so it names the same
  // week the server built the trend for.
  const today = getTodayDate()
  const monthName = formatCalendarDate(today, t.common.locale, { month: 'long' })
  const weekLabel = data ? t.dashboard.weeklyTrend.weekLabel(monthName, weekOfMonth(today)) : ''
  // The peak number we scale bars against — guard against zero so the empty
  // state doesn't divide by zero.
  const max = Math.max(1, data?.maxKcal ?? 0)

  const totalIntake = days.reduce((acc, d) => acc + d.kcalIntake, 0)
  const totalBurn = days.reduce((acc, d) => acc + d.kcalBurn, 0)

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1], delay: 0.1 }}
      className={cn('glass glass-highlight rounded-2xl p-5', className)}
    >
      <header className="mb-5 flex items-end justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Weekly Trend
          </p>
          <h2 className="font-display mt-1 text-base font-semibold text-foreground">
            {t.dashboard.weeklyTrend.title}
          </h2>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <Legend
            swatchClass="bg-primary"
            icon={<UtensilsCrossed size={11} />}
            label={t.dashboard.weeklyTrend.intake}
          />
          <Legend
            swatchClass="bg-accent"
            icon={<Flame size={11} />}
            label={t.dashboard.weeklyTrend.burn}
          />
          {weekLabel && <span className="ml-1">{weekLabel}</span>}
        </div>
      </header>

      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="show"
        className="grid grid-cols-7 gap-2"
      >
        {days.map((day, i) => {
          const intakeH = barHeight(day.kcalIntake, max)
          const burnH = barHeight(day.kcalBurn, max)
          const tint = Math.max(day.kcalIntake, day.kcalBurn) / max
          const empty = day.kcalIntake === 0 && day.kcalBurn === 0
          return (
            <motion.div
              key={day.dateIso || `${day.dayLabel}-${i}`}
              variants={cellVariants}
              className="relative flex flex-col items-center gap-2"
            >
              {/* Outside the clipped cell, so it is never cut in half or
                  drawn over the top of a full-height bar. */}
              {day.isToday && (
                <motion.span
                  aria-hidden
                  className="absolute -top-1 left-1/2 z-10 h-2 w-2 -translate-x-1/2 rounded-full bg-primary ring-2 ring-background"
                  animate={active ? { scale: [1, 1.25, 1] } : { scale: 1 }}
                  transition={
                    active
                      ? { duration: 1.6, repeat: Infinity, ease: 'easeInOut' }
                      : { duration: 0 }
                  }
                />
              )}
              <div
                className={cn(
                  'relative flex h-24 w-full items-end justify-center overflow-hidden rounded-xl border transition-colors',
                  day.isToday
                    ? 'border-primary/60 bg-primary/[0.04] ring-2 ring-primary/10'
                    : 'border-border/60'
                )}
                style={
                  empty
                    ? undefined
                    : {
                        backgroundColor: `oklch(from var(--color-primary) l c h / ${0.04 + tint * 0.08})`,
                      }
                }
              >
                <div className="flex h-full w-full items-end justify-center gap-1 px-2 pt-3 pb-2">
                  {/* A zero bar is left out so the other one stays centred. */}
                  {intakeH > 0 && (
                    <motion.div
                      className="w-2.5 rounded-t-sm bg-primary"
                      initial={{ height: 0 }}
                      animate={{ height: `${intakeH}%` }}
                      transition={{
                        duration: 0.7,
                        ease: [0.16, 1, 0.3, 1],
                        delay: 0.25 + i * 0.04,
                      }}
                    />
                  )}
                  {burnH > 0 && (
                    <motion.div
                      className="w-2.5 rounded-t-sm bg-accent"
                      initial={{ height: 0 }}
                      animate={{ height: `${burnH}%` }}
                      transition={{
                        duration: 0.7,
                        ease: [0.16, 1, 0.3, 1],
                        delay: 0.3 + i * 0.04,
                      }}
                    />
                  )}
                </div>
              </div>
              <span
                className={cn(
                  'text-[11px] tabular-nums',
                  day.isToday ? 'font-semibold text-primary' : 'text-muted-foreground'
                )}
              >
                {labelFor(day)}
              </span>
            </motion.div>
          )
        })}
      </motion.div>

      <footer className="mt-5 flex items-center justify-between border-t border-border/60 pt-4 text-[11px] text-muted-foreground">
        <span>
          {t.dashboard.weeklyTrend.totalIntake}{' '}
          <span className="font-semibold tabular-nums text-foreground">{totalIntake.toLocaleString()}</span> kcal
        </span>
        <span>
          {t.dashboard.weeklyTrend.totalBurn}{' '}
          <span className="font-semibold tabular-nums text-foreground">{totalBurn.toLocaleString()}</span> kcal
        </span>
      </footer>
    </motion.section>
  )
}

function Legend({
  swatchClass,
  icon,
  label,
}: {
  swatchClass: string
  icon: React.ReactNode
  label: string
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('h-2 w-2 rounded-sm', swatchClass)} />
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        {icon}
        {label}
      </span>
    </span>
  )
}
