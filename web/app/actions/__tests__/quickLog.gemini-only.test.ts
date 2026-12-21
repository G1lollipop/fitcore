// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Quick Log's only outside AI call is Gemini. This runs the action with the
 * real SDK client and a stubbed network, and with every setting that used to
 * route to Modal still present, as it may be in a deployed environment.
 */
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'test-user' }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const LEGACY_MODAL_ENV = {
  NUTRITION_PARSE_API_URL: 'https://legacy-v1.modal.run',
  NUTRITION_V2_URL: 'https://legacy-v2.modal.run',
  NUTRITION_V2_MODAL_KEY: 'legacy-key',
  NUTRITION_V2_MODAL_SECRET: 'legacy-secret',
  NUTRITION_WARMUP_ENABLED: 'true',
  QUICK_LOG_QWEN_BUDGET_MS: '1',
}

const GEMINI_ITEMS = [
  { kind: 'food', food_name: 'two eggs', calories: 143, protein: 13, carbs: 1, fat: 10 },
  { kind: 'food', food_name: 'a bowl of rice', calories: 240, protein: 4, carbs: 53, fat: 0 },
  {
    kind: 'workout',
    workout_name: 'Running',
    sets: null,
    duration_minutes: 30,
    calories_burned: 330,
  },
]

const requestedHosts: string[] = []
const network = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  requestedHosts.push(url.hostname)
  if (url.hostname !== 'generativelanguage.googleapis.com') throw new TypeError('fetch failed')
  return Response.json({
    id: 'stub',
    object: 'chat.completion',
    created: 0,
    model: 'gemini-3.5-flash-lite',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: { role: 'assistant', content: JSON.stringify({ items: GEMINI_ITEMS }) },
      },
    ],
  })
})

beforeEach(() => {
  vi.resetModules()
  requestedHosts.length = 0
  network.mockClear()
  vi.stubGlobal('fetch', network)
  vi.stubEnv('GOOGLE_AI_STUDIO_API_KEY', 'test-key')
  for (const name of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'AI_CHAT_MODEL', 'AI_FAST_MODEL']) {
    vi.stubEnv(name, '')
  }
  mocks.rpc.mockImplementation(async (name: string, args: { p_items?: unknown }) =>
    name === 'get_quick_log_result'
      ? { data: null, error: null }
      : { data: { items: args.p_items }, error: null }
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Quick Log network calls', () => {
  it.each([
    ['without legacy Modal settings', {}],
    ['with every legacy Modal setting present', LEGACY_MODAL_ENV],
  ])('makes one Gemini request and none to Modal %s', async (_label, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    const { quickLog } = await import('../quickLog')

    const result = await quickLog('two eggs, a bowl of rice and a 30 min run', crypto.randomUUID())

    expect(requestedHosts).toEqual(['generativelanguage.googleapis.com'])
    expect(result).toMatchObject({
      success: true,
      items: [
        { kind: 'food', name: 'Two eggs', calories: 143, nutritionSource: 'gemini' },
        { kind: 'food', name: 'Bowl of rice', calories: 240, nutritionSource: 'gemini' },
        { kind: 'workout', name: 'Running', caloriesBurned: 330 },
      ],
    })
  })
})
