/**
 * Quick Logs that have no answer yet. The server finishes one also when the page is
 * reloaded, so the new page has to know that the day may still change. Kept for the tab.
 */
export interface OpenQuickLog {
  userId: string
  requestId: string
  /** The day it goes to. */
  date: string
  sentAt: number
}

const KEY = 'fitcore:open-quick-logs'

/**
 * When a day is read again, counted from the sending. The AI gets 25 seconds
 * (`QUICK_LOG_TIMEOUTS`), so after the last one there is nothing left to wait for.
 */
export const READ_AGAIN_AT_MS = [3_000, 6_000, 12_000, 30_000] as const

function read(): OpenQuickLog[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]')
    const newest = Date.now() - READ_AGAIN_AT_MS.at(-1)!
    return Array.isArray(kept) ? kept.filter((log: OpenQuickLog) => log?.sentAt > newest) : []
  } catch {
    return [] // Without storage a reload shows what the first read finds.
  }
}

function write(logs: OpenQuickLog[]) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(logs))
  } catch {}
}

export const openQuickLogs = (userId: string) => read().filter((log) => log.userId === userId)

export const rememberOpenQuickLog = (log: OpenQuickLog) => write([...read(), log])

export const forgetOpenQuickLog = (requestId: string) =>
  write(read().filter((log) => log.requestId !== requestId))
