import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadRestPreferences,
  loadRunningRest,
  restSeconds,
  saveRestPreferences,
  saveRunningRest,
} from '../rest-preferences'

const KEY = 'fitcore-rest-preferences:user-1'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('rest preferences', () => {
  it('come back as they were saved, for that user only', () => {
    saveRestPreferences('user-1', { seconds: { squat: 180 }, muted: true })
    const mine = loadRestPreferences('user-1')
    expect(restSeconds(mine, 'squat')).toBe(180)
    expect(mine.muted).toBe(true)
    expect(restSeconds(loadRestPreferences('user-2'), 'squat')).toBe(90)
  })

  it.each(['', 'not json', 'null', '[]', '7', '{"seconds":null}', '{"seconds":"x","muted":"yes"}'])(
    'fall back to 90 seconds with sound for a stored %j',
    (raw) => {
      localStorage.setItem(KEY, raw)
      const loaded = loadRestPreferences('user-1')
      expect(restSeconds(loaded, 'squat')).toBe(90)
      expect(loaded.muted).toBe(false)
    }
  )

  it('drop only the values that make no sense', () => {
    localStorage.setItem(
      KEY,
      '{"seconds":{"a":-15,"b":"60","c":1e9,"d":null,"e":0,"f":22.5,"squat":120}}'
    )
    expect(loadRestPreferences('user-1').seconds).toEqual({ squat: 120 })
  })

  it('do not mistake a built-in property for a length', () => {
    expect(restSeconds(loadRestPreferences('user-1'), 'constructor')).toBe(90)
  })

  it('are the defaults when storage is blocked', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const method of ['getItem', 'setItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('no', 'SecurityError')
      })
    }
    expect(() => saveRestPreferences('user-1', { seconds: {}, muted: true })).not.toThrow()
    expect(restSeconds(loadRestPreferences('user-1'), 'squat')).toBe(90)
  })
})

describe('a running rest', () => {
  const rest = { exercise: 'squat', seconds: 90, endsAt: 100_000 }

  it('is found again until it ends, by its own session', () => {
    saveRunningRest('s-1', rest)
    expect(loadRunningRest('s-1', 50_000)).toEqual(rest)
    expect(loadRunningRest('s-1', 100_000)).toBeNull()
    expect(loadRunningRest('s-2', 50_000)).toBeNull()
    saveRunningRest('s-1', null)
    expect(loadRunningRest('s-1', 50_000)).toBeNull()
  })

  it.each(['{', '{}', '{"exercise":"squat","seconds":90}', '{"exercise":"squat","seconds":90,"endsAt":9e15}'])(
    'is ignored when stored as %j',
    (raw) => {
      localStorage.setItem('fitcore-rest-running:s-1', raw)
      expect(loadRunningRest('s-1', 50_000)).toBeNull()
    }
  )
})
