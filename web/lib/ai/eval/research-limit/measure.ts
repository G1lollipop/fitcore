/**
 * Is there a similarity below which a search found nothing useful?
 *
 *   npx tsx lib/ai/eval/research-limit/measure.ts            only stored vectors, sends nothing
 *   npx tsx lib/ai/eval/research-limit/measure.ts --embed    first embeds the questions in questions.json
 *                                                            that have no vector yet, one request each
 *
 * The limit is chosen on one half of the questions and checked on the other. The coach
 * has no limit so far: docs/coach-research-eval.md says why, and when to add one.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  loadResearchIndex,
  searchIndex,
} from '@/lib/ai/research-index'
import fixture from '../fixtures/research-queries.json'
import { checkLimit, chooseLimit, halves, type Scored } from './limit'
import questions from './questions.json'

const VECTORS = resolve(__dirname, 'vectors.json')
const GOLDEN = resolve(__dirname, '../../../../../rag/eval/golden_dataset_en.json')

type Golden = { id: string; question: string; in_scope: boolean }

const decode = (vector: string) => [
  ...new Int16Array(Uint8Array.from(Buffer.from(vector, 'base64')).buffer),
]

async function embed(query: string): Promise<string> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:embedContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': process.env.GOOGLE_AI_STUDIO_API_KEY ?? '',
      },
      body: JSON.stringify({
        content: { parts: [{ text: query }] },
        taskType: 'RETRIEVAL_QUERY',
        outputDimensionality: EMBEDDING_DIM,
      }),
    }
  )
  if (!response.ok) throw new Error(`Embedding failed (${response.status})`)
  const { embedding } = (await response.json()) as { embedding: { values: number[] } }
  const largest = Math.max(...embedding.values.map(Math.abs))
  const whole = Int16Array.from(embedding.values, (v) => Math.round((v / largest) * 32767))
  return Buffer.from(whole.buffer).toString('base64')
}

async function main() {
  const extra: Record<string, string> = existsSync(VECTORS)
    ? JSON.parse(readFileSync(VECTORS, 'utf8'))
    : {}
  if (process.argv.includes('--embed')) {
    for (const { id, query } of questions) {
      if (extra[id]) continue
      extra[id] = await embed(query)
      // After each one, so that a stopped run asks for none twice.
      writeFileSync(VECTORS, `${JSON.stringify(extra, null, 2)}\n`)
    }
  }

  const index = await loadResearchIndex()
  const best = (text: string, vector: string) =>
    Math.max(...searchIndex(index, text, decode(vector), 5).map((hit) => hit.score ?? 0))
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Golden[]
  const stored = fixture.queries as Record<string, { vector: string }>
  const scored: Scored[] = [
    ...golden
      .filter(({ id }) => stored[id])
      .map((g) => ({
        id: g.id,
        covered: g.in_scope,
        score: best(g.question, stored[g.id].vector),
      })),
    ...questions
      .filter(({ id }) => extra[id])
      .map((q) => ({ id: q.id, covered: false, score: best(q.query, extra[q.id]) })),
  ].sort((a, b) => a.score - b.score)

  for (const { id, covered, score } of scored) {
    console.log(score.toFixed(3), covered ? 'covered    ' : 'not covered', id)
  }
  const [first, second] = halves(scored)
  for (const [label, choose, check] of [
    ['chosen on the first half', first, second],
    ['chosen on the second half', second, first],
  ] as const) {
    const limit = chooseLimit(choose)
    const { covered, lost, uncovered, caught, good } = checkLimit(check, limit)
    console.log(
      `\n${label}: ${limit.toFixed(3)}. On the other half it hides ${lost} of ${covered} covered questions ` +
        `and catches ${caught} of ${uncovered} that are not. ${good ? 'Meets the rule.' : 'Does not meet the rule.'}`
    )
  }
  console.log(`\nWithout a vector: ${questions.filter(({ id }) => !extra[id]).length} questions.`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
