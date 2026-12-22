// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { chatWithRagRetrieve } from '@/lib/ai/rag-client'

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
