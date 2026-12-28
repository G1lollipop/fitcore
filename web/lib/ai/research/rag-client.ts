import { RESEARCH_MAX_PASSAGES, RESEARCH_WAIT_MS } from "@/lib/ai/coach-limits"
import { EMBEDDING_DIM, EMBEDDING_MODEL, loadResearchIndex, searchIndex } from "@/lib/ai/research/research-index"
import { passageExcerpt } from "@/lib/ai/coach/markdown"
import type { Citation } from "@/lib/ai/types"
import titles from "@/research-index/titles.json"

const DEFAULT_RAG_SERVICE_URL = "http://127.0.0.1:8000"
const EMBEDDING_URL = `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:embedContent`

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
  /** The start of the passage. */
  snippet?: string
  /** The whole passage. Missing from a RAG service older than this field. */
  content?: string | null
  score?: number | null
}

/** One passage found: what the model reads, and what the user is shown. */
export interface RagPassage {
  text: string
  citation: Citation
}

/** The title of a work, from its publisher's record. Works are stored under file names. */
function titleOf(source: string): string {
  return (titles as Record<string, string>)[source] ?? source
}

/** Only the search query leaves the app, to Google's embedding model. */
async function embedQuery(query: string, signal: AbortSignal): Promise<number[]> {
  const response = await fetch(EMBEDDING_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GOOGLE_AI_STUDIO_API_KEY ?? "" },
    body: JSON.stringify({
      content: { parts: [{ text: query }] },
      taskType: "RETRIEVAL_QUERY",
      outputDimensionality: EMBEDDING_DIM,
    }),
    signal,
    cache: "no-store",
  })
  if (!response.ok) throw new Error(`Query embedding error (${response.status}): ${await response.text()}`)
  const data = (await response.json()) as { embedding?: { values?: number[] } }
  return data.embedding?.values ?? []
}

/** Searches the index shipped with the app. */
async function searchBuiltIn(query: string, topK: number, signal: AbortSignal): Promise<RagRetrieveChunk[]> {
  const [index, vector] = await Promise.all([loadResearchIndex(), embedQuery(query, signal)])
  return searchIndex(index, query, vector, topK).map(({ id, source, text, score }) => ({
    id,
    title: titleOf(source),
    source,
    content: text,
    score,
  }))
}

/** Asks a server at `RAG_SERVICE_URL`. The evaluations start one that gives stored passages. */
async function searchService(query: string, topK: number, signal: AbortSignal): Promise<RagRetrieveChunk[]> {
  const response = await fetch(`${getRagServiceUrl()}/v1/retrieve`, {
    method: "POST",
    headers: buildRagHeaders(),
    body: JSON.stringify({ query, topK }),
    signal,
    cache: "no-store",
  })
  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`RAG retrieve error (${response.status}): ${errorText}`)
  }
  const data = (await response.json()) as { chunks?: RagRetrieveChunk[] }
  return data.chunks ?? []
}

/**
 * Pure retrieval: nearest vectors and word search, no LLM call — for use by Agent tools.
 * Searches the index in the app, or asks a server with `RESEARCH_BACKEND=service` (evaluations only).
 * Sends the search query and nothing else about the user. Passages with no text are left out.
 * Fails after `RESEARCH_WAIT_MS`, or as soon as `signal` is aborted.
 */
export async function chatWithRagRetrieve(
  payload: {
    query: string
    topK?: number   // left out by the coach: as many as one answer may be given
  },
  { signal }: { signal?: AbortSignal } = {}
): Promise<RagPassage[]> {
  const controller = new AbortController()
  const cancel = () => controller.abort(signal?.reason)
  if (signal?.aborted) cancel()
  signal?.addEventListener("abort", cancel, { once: true })
  const timeoutId = setTimeout(
    () => controller.abort(new Error(`No answer from the research search within ${RESEARCH_WAIT_MS} ms`)),
    RESEARCH_WAIT_MS
  )
  try {
    const search = process.env.RESEARCH_BACKEND === "service" ? searchService : searchBuiltIn
    const chunks = await search(payload.query, payload.topK ?? RESEARCH_MAX_PASSAGES, controller.signal)
    return chunks
      .map((c) => ({
        text: c.content?.trim() || c.snippet?.trim() || "",
        citation: {
          id: c.id ?? null,
          title: c.title,
          source: c.source,
          // A sentence of the whole passage: its start is often a table or a title.
          snippet: c.content?.trim() ? passageExcerpt(c.content) : (c.snippet ?? ""),
          score: c.score ?? null,
        },
      }))
      .filter((passage) => passage.text)
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener("abort", cancel)
  }
}
