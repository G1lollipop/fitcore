import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newId } from '../new-id'
import { isUnanswered, settle } from '../settle'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('settle', () => {
  it('passes an answer through, refusals included', async () => {
    const refusal = { success: false, error: 'DB_INSERT_FAILED' }
    expect(await settle(Promise.resolve(refusal))).toBe(refusal)
    expect(isUnanswered(refusal)).toBe(false)
    expect(await settle(Promise.resolve(null))).toBeNull()
  })

  it('tells a lost connection from an answer that is not an action result', async () => {
    const lost = await settle(Promise.reject(new TypeError('Failed to fetch')))
    expect(lost).toMatchObject({ success: false, error: 'NO_ANSWER' })
    const odd = await settle(Promise.reject(new Error('An unexpected response was received from the server.')))
    expect(odd).toMatchObject({ success: false, error: 'UNEXPECTED_ANSWER' })
    expect(isUnanswered(lost) && isUnanswered(odd)).toBe(true)
  })
})

describe('newId', () => {
  it('makes a UUID where crypto.randomUUID is missing', () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto)
    vi.stubGlobal('crypto', { getRandomValues })
    const ids = [newId(), newId()]
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(ids[0]).not.toBe(ids[1])
  })
})
