import { after } from "next/server"
import { getUserOrNull } from "@/lib/auth/require-user"
import { wakeRagService } from "@/lib/ai/rag-client"

/** The service stays awake for about 15 minutes after a request, so more often is pointless. */
const WAKE_INTERVAL_MS = 5 * 60_000

let lastWakeAt = -Infinity

/**
 * Wakes the research service when the app or the coach is opened. A route and
 * not a server action, because those run one at a time and would hold up a log.
 *
 * Answers at once and wakes the service afterwards. Only for signed-in users
 * (guests included), takes no input, and passes on at most one request per
 * interval and server instance, whoever asks.
 */
export async function POST() {
  if (!(await getUserOrNull())) return new Response(null, { status: 401 })
  const now = Date.now()
  if (now - lastWakeAt >= WAKE_INTERVAL_MS) {
    lastWakeAt = now
    after(wakeRagService)
  }
  return new Response(null, { status: 204 })
}
