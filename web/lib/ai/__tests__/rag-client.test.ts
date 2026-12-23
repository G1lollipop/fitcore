// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RESEARCH_WAIT_MS } from '@/lib/ai/coach-limits'
import { chatWithRagRetrieve, wakeRagService } from '@/lib/ai/rag-client'

function ragAnswers(chunks: unknown[]) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ chunks })))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => vi.unstubAllGlobals())

const chunk = { id: '1', title: 'ISSN', source: 'issn.txt', snippet: 'Take 3', score: 0.8 }

it('sends the query and the number of passages, nothing about the user', async () => {
  const fetchMock = ragAnswers([])
  await chatWithRagRetrieve({ query: 'creatine dose', topK: 5 })
  await chatWithRagRetrieve({ query: 'creatine dose' })

  const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string))
  expect(bodies).toEqual([
    { query: 'creatine dose', topK: 5 },
    { query: 'creatine dose', topK: 0 },
  ])
})

it('reads the whole passage from a RAG service that sends it, and keeps it out of the citation', async () => {
  ragAnswers([{ ...chunk, content: 'Take 3 to 5 g a day, with or without food.' }])
  expect(await chatWithRagRetrieve({ query: 'q' })).toEqual([
    { text: 'Take 3 to 5 g a day, with or without food.', citation: chunk },
  ])
})

it('falls back to the snippet with an older RAG service', async () => {
  ragAnswers([chunk, { ...chunk, content: null }, { ...chunk, content: ' ' }])
  expect((await chatWithRagRetrieve({ query: 'q' })).map((p) => p.text)).toEqual(['Take 3', 'Take 3', 'Take 3'])
})

it('drops a passage with no text', async () => {
  ragAnswers([{ ...chunk, snippet: '', content: '' }])
  expect(await chatWithRagRetrieve({ query: 'q' })).toEqual([])
})

describe('a RAG service that does not answer', () => {
  /** Answers never, and fails like `fetch` when it is aborted. */
  const neverAnswers = () => {
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
        )
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }
  afterEach(() => vi.useRealTimers())

  it('is given up on after the search limit', async () => {
    vi.useFakeTimers()
    neverAnswers()
    const failed = vi.fn()
    chatWithRagRetrieve({ query: 'q' }).catch(failed)
    await vi.advanceTimersByTimeAsync(RESEARCH_WAIT_MS - 1)
    expect(failed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(failed).toHaveBeenCalledOnce()
  })

  it('is given up on as soon as the turn ends', async () => {
    neverAnswers()
    const turn = new AbortController()
    const search = chatWithRagRetrieve({ query: 'q' }, { signal: turn.signal })
    turn.abort(new Error('stopped'))
    await expect(search).rejects.toThrow('stopped')
  })

  it('is woken through its health check, without the key and without failing', async () => {
    vi.stubEnv('RAG_API_KEY', 'secret')
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => {
      throw new DOMException('timed out', 'TimeoutError')
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(wakeRagService()).resolves.toBeUndefined()
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toMatch(/\/v1\/health$/)
    expect(JSON.stringify(init)).not.toContain('secret')
    vi.unstubAllEnvs()
  })
})
