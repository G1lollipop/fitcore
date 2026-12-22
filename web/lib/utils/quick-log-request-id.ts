'use client'

import { useSyncExternalStore } from 'react'

/**
 * Failed Quick Log requests, shared by the home bar and the ⌘K bar.
 *
 * The server saves each request id once. A request that failed here may still
 * have been saved (only its response was lost), so a retry must reuse its id,
 * or the entry is saved twice. This list holds only requests waiting for a
 * retry: sending one again takes it off, and only another failure puts it back.
 * So once a retry gets through, neither bar can send that id again.
 */
interface FailedRequest {
  userId: string
  text: string
  /** The day it was meant for, if chosen in Record; without it, the day it is sent. */
  date?: string
  requestId: string
  failedAt: number
}

/** After this long, the same text is more likely another portion than a retry. */
const RETRY_WINDOW_MS = 10 * 60 * 1000

let failedRequests: readonly FailedRequest[] = []
const listeners = new Set<() => void>()

function update(next: readonly FailedRequest[]): void {
  failedRequests = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function take(request: FailedRequest | undefined): string | undefined {
  if (request) update(failedRequests.filter((r) => r !== request))
  return request?.requestId
}

export function rememberFailedRequest(
  userId: string,
  text: string,
  requestId: string,
  date?: string
): void {
  update([...failedRequests, { userId, text, date, requestId, failedAt: Date.now() }])
}

/**
 * The id to send `text` with: that of its recent failure, else a new one. The same
 * words for another day are another entry.
 */
export function takeRequestId(userId: string, text: string, date?: string): string {
  const recentFailure = failedRequests.find(
    (r) =>
      r.userId === userId &&
      r.text === text &&
      r.date === date &&
      Date.now() - r.failedAt < RETRY_WINDOW_MS
  )
  return take(recentFailure) ?? crypto.randomUUID()
}

/** The id for an explicit Retry, however old; undefined if it was already sent again. */
export function takeFailedRequest(userId: string, requestId: string): string | undefined {
  return take(failedRequests.find((r) => r.userId === userId && r.requestId === requestId))
}

/** Whether this request failed and has not been sent again since, from either bar. */
export function useCanRetry(userId: string | undefined, requestId: string | undefined): boolean {
  const canRetry = () =>
    failedRequests.some((r) => r.userId === userId && r.requestId === requestId)
  return useSyncExternalStore(subscribe, canRetry, canRetry)
}
