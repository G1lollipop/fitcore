// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RESEARCH_WAIT_MS } from '@/lib/ai/coach-limits'
import { chatWithRagRetrieve } from '@/lib/ai/rag-client'
import { loadResearchIndex } from '@/lib/ai/research-index'
import titles from '@/research-index/titles.json'

function ragAnswers(chunks: unknown[]) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ chunks })))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const chunk = { id: '1', title: 'ISSN', source: 'issn.txt', snippet: 'Take 3', score: 0.8 }

describe('with RESEARCH_BACKEND=service', () => {
  beforeEach(() => vi.stubEnv('RESEARCH_BACKEND', 'service'))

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
      { text: 'Take 3 to 5 g a day, with or without food.', citation: { ...chunk, snippet: 'Take 3 to 5 g a day, with or without food.' } },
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
})

describe.each(['service', 'builtin'])('a %s search that does not answer', (backend) => {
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
  beforeEach(() => vi.stubEnv('RESEARCH_BACKEND', backend))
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
})

describe('the search in the app', () => {
  const values = Array.from({ length: 768 }, (_, i) => Math.sin(i))
  const embeds = () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ embedding: { values } }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('is the default, and sends only the query, to the embedding model alone', async () => {
    vi.stubEnv('GOOGLE_AI_STUDIO_API_KEY', 'key')
    const fetchMock = embeds()
    const passages = await chatWithRagRetrieve({ query: 'creatine loading dose', topK: 3 })

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent')
    expect(JSON.parse(init.body as string)).toEqual({
      content: { parts: [{ text: 'creatine loading dose' }] },
      taskType: 'RETRIEVAL_QUERY',
      outputDimensionality: 768,
    })
    expect(passages).toHaveLength(3)
    for (const { text, citation } of passages) {
      expect(citation.source).toMatch(/^auto_.+\.txt$/)
      expect(citation.title).toMatch(/^[A-Z].* .*[^.]$/)
      expect(citation.title).not.toMatch(/_|\.txt/)
      expect(citation.snippet.length).toBeLessThanOrEqual(180)
      expect(text.replace(/\s+/g, ' ')).toContain(citation.snippet.replace(/…$/, ''))
      expect(citation.snippet).toMatch(/^[A-Z].*[.!?…]$/)
    }
  })

  it('has the title of every work in the index', async () => {
    const { sources } = (await loadResearchIndex()).file
    expect(Object.keys(titles).sort()).toEqual([...sources].sort())
  })

  it('chooses the number of passages when none is named', async () => {
    embeds()
    expect(await chatWithRagRetrieve({ query: 'What is creatine' })).toHaveLength(3)
    expect(await chatWithRagRetrieve({ query: 'creatine' })).toHaveLength(5)
    expect(await chatWithRagRetrieve({ query: 'Compare creatine and caffeine for strength training' })).toHaveLength(8)
  })

  it('fails when the query could not be embedded, instead of searching worse', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('quota', { status: 429 })))
    await expect(chatWithRagRetrieve({ query: 'q' })).rejects.toThrow('429')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
    await expect(chatWithRagRetrieve({ query: 'q' })).rejects.toThrow('0 values')
  })
})
