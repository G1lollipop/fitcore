import { RESEARCH_WAIT_MS } from "@/lib/ai/coach-limits"
import type { Citation } from "@/lib/ai/types"

const DEFAULT_RAG_SERVICE_URL = "http://127.0.0.1:8000"

function getRagServiceUrl(): string {
  return process.env.RAG_SERVICE_URL || DEFAULT_RAG_SERVICE_URL
}

/**
 * Builds request headers for the RAG service, attaching the shared
 * `X-API-Key` when `RAG_API_KEY` is configured. Server-only env var — never
 * exposed to the browser.
 */
function buildRagHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  const apiKey = process.env.RAG_API_KEY
  if (apiKey) headers["X-API-Key"] = apiKey
  return headers
}

export interface RagRetrieveChunk {
  id?: string | null
  title: string
  source: string
  /** The start of the passage, for display. */
  snippet: string
  /** The whole passage. Missing from a RAG service older than this field. */
  content?: string | null
  score?: number | null
}

/** One passage found: what the model reads, and what the user is shown. */
export interface RagPassage {
  text: string
  citation: Citation
}

/**
 * Pure retrieval: vector recall + reranking only, no LLM call — for use by Agent tools.
 * Sends the search query and nothing else about the user. Passages with no text are left out.
 * Fails after `RESEARCH_WAIT_MS`, or as soon as `signal` is aborted.
 */
export async function chatWithRagRetrieve(
  payload: {
    query: string
    topK?: number   // selected by query_knowledge_base; omit to let the backend choose automatically
  },
  { signal }: { signal?: AbortSignal } = {}
): Promise<RagPassage[]> {
  const controller = new AbortController()
  const cancel = () => controller.abort(signal?.reason)
  if (signal?.aborted) cancel()
  signal?.addEventListener("abort", cancel, { once: true })
  const timeoutId = setTimeout(
    () => controller.abort(new Error(`No answer from the RAG service within ${RESEARCH_WAIT_MS} ms`)),
    RESEARCH_WAIT_MS
  )
  try {
    const response = await fetch(`${getRagServiceUrl()}/v1/retrieve`, {
      method: "POST",
      headers: buildRagHeaders(),
      body: JSON.stringify({ query: payload.query, topK: payload.topK ?? 0 }),
      signal: controller.signal,
      cache: "no-store",
    })
    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`RAG retrieve error (${response.status}): ${errorText}`)
    }
    const data = (await response.json()) as { chunks?: RagRetrieveChunk[] }
    return (data.chunks ?? [])
      .map((c) => ({
        text: c.content?.trim() || c.snippet?.trim() || "",
        citation: {
          id: c.id ?? null,
          title: c.title,
          source: c.source,
          snippet: c.snippet,
          score: c.score ?? null,
        },
      }))
      .filter((passage) => passage.text)
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener("abort", cancel)
  }
}

/** Long enough for the request to reach the host, which starts the service whether or not we wait. */
const WAKE_WAIT_MS = 5_000

/**
 * Wakes the RAG service, whose free host puts it to sleep when idle, so that it
 * is ready by the time a question needs it. Asks the public health check, which
 * calls no model, and sends no key. Never fails: a sleeping service does not
 * answer in time, and that is expected.
 */
export async function wakeRagService(): Promise<void> {
  try {
    await fetch(`${getRagServiceUrl()}/v1/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(WAKE_WAIT_MS),
    })
  } catch {
    // Still starting, or not reachable: the next search finds out.
  }
}
