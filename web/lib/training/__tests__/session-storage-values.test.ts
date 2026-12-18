import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildTrainingSessionKey,
  createTrainingSession,
  deserializeSession,
  loadTrainingSession,
  logSet,
  serializeSession,
} from '@/lib/training/session-state'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A stored draft as JSON, with `patch` applied on top of a valid one. */
function storedDraft(patch: Record<string, unknown> = {}): string {
  const session = logSet(
    createTrainingSession('plan-1', {
      name: 'Push',
      rest_day: false,
      exercises: [{ name: 'Bench Press', sets: 3, reps_min: 8, reps_max: 12, weight: 60 }],
    }),
    0,
    1,
    60,
    8
  )
  return JSON.stringify({ ...serializeSession(session), ...patch })
}

describe('stored training drafts from older or damaged writes', () => {
  beforeEach(() => localStorage.clear())

  it.each([
    'null',
    '42',
    '"text"',
    '[]',
    '{}',
    '{"planId":1,"dayName":"Push","startedAt":"2026-07-08T18:00:00Z","exercises":[]}',
  ])('rejects %s', (raw) => {
    expect(deserializeSession(raw)).toBeNull()
  })

  it('rejects a draft whose start time cannot be read', () => {
    expect(deserializeSession(storedDraft({ startedAt: 'yesterday' }))).toBeNull()
  })

  it('drops sets whose time cannot be read and keeps the rest', () => {
    const raw = JSON.parse(storedDraft())
    raw.exercises[0].completedSets.push({ setNumber: 2, weightKg: 65, reps: 6, loggedAt: 'later' })
    const session = deserializeSession(JSON.stringify(raw))!
    expect(session.exercises[0].completedSets).toHaveLength(1)
    expect(session.exercises[0].completedSets[0].weightKg).toBe(60)
  })

  it('drops exercise entries that are not exercises', () => {
    const raw = JSON.parse(storedDraft())
    raw.exercises.push(null, { completedSets: [] }, 'Squat')
    const session = deserializeSession(JSON.stringify(raw))!
    expect(session.exercises).toHaveLength(1)
    expect(session.exercises[0].exercise.name).toBe('Bench Press')
  })

  it('replaces a request id that is not a UUID', () => {
    const session = deserializeSession(storedDraft({ requestId: 'not-a-uuid' }))!
    expect(session.requestId).toMatch(UUID_RE)
    expect(session.requestId).not.toBe('not-a-uuid')
  })

  it.each([-1, 1.5, '3'])(
    'starts counting again from 0 for a stored revision of %s',
    (revision) => {
      expect(deserializeSession(storedDraft({ revision }))!.revision).toBe(0)
    }
  )

  it('treats an unreadable stored value as no draft', () => {
    const params = { userId: 'user-1', planId: 'plan-1', dayId: '', date: '2026-07-08' }
    localStorage.setItem(buildTrainingSessionKey(params), '{"planId":')
    expect(loadTrainingSession(params)).toBeNull()
  })
})
