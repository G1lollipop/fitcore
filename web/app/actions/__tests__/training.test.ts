import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  rpc: vi.fn(),
  weight: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: mocks.auth }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    rpc: mocks.rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.weight }) }) }),
  },
}))

import { finishTrainingSession, type FinishTrainingInput } from '../training'

const requestId = '2b1d6f0e-3c4a-4b5d-9e8f-7a6b5c4d3e2f'
const planId = '8f6fdf1b-47ac-479c-b494-aef4429ba457'
// Three sets logged: the session has been edited three times.
const input: FinishTrainingInput = {
  requestId,
  revision: 3,
  planId,
  workoutName: 'Push Day',
  startedAt: '2026-07-08T04:00:00.000Z',
  exercises: [
    {
      name: 'Bench Press',
      completedSets: [
        { setNumber: 1, weightKg: 60, reps: 10 },
        { setNumber: 2, weightKg: 60, reps: 8 },
      ],
    },
    { name: 'Push-up', completedSets: [{ setNumber: 1, weightKg: null, reps: 20 }] },
  ],
}
// The same session one edit later: a second push-up set.
const withExtraSet: FinishTrainingInput = {
  ...input,
  revision: 4,
  exercises: [
    input.exercises[0],
    {
      name: 'Push-up',
      completedSets: [
        { setNumber: 1, weightKg: null, reps: 20 },
        { setNumber: 2, weightKg: null, reps: 15 },
      ],
    },
  ],
}
// Another tab's copy of the session: also three edits, but different sets.
const otherTabSameRevision: FinishTrainingInput = {
  ...input,
  exercises: [
    {
      name: 'Bench Press',
      completedSets: [
        { setNumber: 1, weightKg: 80, reps: 5 },
        { setNumber: 2, weightKg: 80, reps: 5 },
        { setNumber: 3, weightKg: 80, reps: 4 },
      ],
    },
    { name: 'Push-up', completedSets: [] },
  ],
}

const saved = (revision: number) => ({
  success: true,
  workoutLogId: requestId,
  revision,
  durationMinutes: expect.any(Number),
})
/** Stored by an earlier call, which also set the duration. */
const unchanged = (revision: number) => ({ success: true, workoutLogId: requestId, revision })
const conflict = { success: false, error: 'SAVE_CONFLICT' }

type RpcArgs = {
  p_user_id: string
  p_request_id: string
  p_revision: number
  p_date: string
  p_plan_id: string
  p_workout_name: string
  p_duration_minutes: number
  p_calories_burned: number
  p_sets: { exercise_name: string; set_number: number; weight_kg: number | null; reps: number | null }[]
}

/**
 * In-memory stand-in for the `finish_training_session` database function,
 * following its contract: the summary row and its sets are stored together or
 * not at all; only a strictly newer revision replaces the stored session; the
 * stored snapshot sent again is confirmed unchanged; an older revision is
 * stale and the same revision with other content is a conflict, and neither
 * changes anything; once the saved workout is edited or deleted in Record,
 * every further save is a conflict. It checks how the action behaves against that contract —
 * the SQL itself is verified by `supabase/tests/production_hardening.sql`.
 */
function fakeDatabase() {
  const workouts = new Map<
    string,
    { userId: string; date: string; name: string; revision: number; durationMinutes: number }
  >()
  const sets = new Map<string, RpcArgs['p_sets']>()
  const closedByRecord = new Set<string>()
  let failSetInsert = false
  let dropResponse = false

  mocks.rpc.mockImplementation(async (name: string, args: RpcArgs) => {
    if (name !== 'finish_training_session') throw new Error(`unexpected rpc ${name}`)
    // The set insert failing aborts the transaction: nothing above it survives.
    if (failSetInsert) return { data: null, error: { message: 'set insert failed' } }

    const existing = workouts.get(args.p_request_id)
    let status: 'saved' | 'unchanged' | 'stale' | 'conflict'
    if (closedByRecord.has(args.p_request_id)) {
      // Edited or deleted in Record since it was saved: no training save applies.
      status = 'conflict'
    } else if (!existing || existing.revision < args.p_revision) {
      status = 'saved'
      workouts.set(args.p_request_id, {
        userId: args.p_user_id,
        date: existing?.date ?? args.p_date,
        name: args.p_workout_name,
        revision: args.p_revision,
        durationMinutes: args.p_duration_minutes,
      })
      sets.set(args.p_request_id, args.p_sets)
    } else if (existing.revision > args.p_revision) {
      status = 'stale'
    } else {
      const sameSnapshot =
        existing.name === args.p_workout_name &&
        JSON.stringify(sets.get(args.p_request_id)) === JSON.stringify(args.p_sets)
      status = sameSnapshot ? 'unchanged' : 'conflict'
    }

    // Committed (or left alone), but the reply never reaches the caller.
    if (dropResponse) throw new Error('fetch failed')
    return {
      data: {
        workout_log_id: args.p_request_id,
        status,
        revision: workouts.get(args.p_request_id)?.revision ?? null,
      },
      error: null,
    }
  })

  return {
    workouts,
    sets,
    /** What Record's edit does: change the saved row, which closes the session. */
    editInRecord: (id: string, durationMinutes: number) => {
      workouts.set(id, { ...workouts.get(id)!, durationMinutes })
      closedByRecord.add(id)
    },
    /** What Record's delete does: remove the workout, which closes the session. */
    deleteInRecord: (id: string) => {
      workouts.delete(id)
      sets.delete(id)
      closedByRecord.add(id)
    },
    failSetInsert: (value: boolean) => (failSetInsert = value),
    dropResponse: (value: boolean) => (dropResponse = value),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  // 04:45 UTC on the 8th is still 23:45 on the 7th in the app time zone
  // (America/Chicago, CDT) — the UTC date is a day ahead.
  vi.setSystemTime(new Date('2026-07-08T04:45:00.000Z'))
  mocks.auth.mockResolvedValue({ ok: true, userId: 'user-1' })
  mocks.weight.mockResolvedValue({ data: { weight: 80 }, error: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('finishTrainingSession', () => {
  it('sends the summary and every set in one transactional call', async () => {
    const db = fakeDatabase()

    expect(await finishTrainingSession(input)).toEqual({ ...saved(3), durationMinutes: 45 })

    // One call carries everything: there is no second write that could fail
    // after the first has already been committed.
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(mocks.rpc).toHaveBeenCalledWith('finish_training_session', {
      p_user_id: 'user-1',
      p_request_id: requestId,
      p_revision: 3,
      p_date: '2026-07-07',
      p_plan_id: planId,
      p_workout_name: 'Push Day',
      p_duration_minutes: 45,
      p_calories_burned: 117, // 3.5 MET x 80 kg x the 25 minutes three sets account for
      p_sets: [
        { exercise_name: 'Bench Press', set_number: 1, weight_kg: 60, reps: 10 },
        { exercise_name: 'Bench Press', set_number: 2, weight_kg: 60, reps: 8 },
        { exercise_name: 'Push-up', set_number: 1, weight_kg: null, reps: 20 },
      ],
    })
    expect(db.sets.get(requestId)).toHaveLength(3)
  })

  it.each([
    ['is not set', async () => ({ data: { weight: null }, error: null })],
    ['has no settings row', async () => ({ data: null, error: null })],
    ['cannot be read', async () => ({ data: null, error: { message: 'connection lost' } })],
    ['read throws', async () => Promise.reject(new Error('fetch failed'))],
  ])('still saves the workout, for a 70 kg adult, when the weight %s', async (_why, read) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fakeDatabase()
    mocks.weight.mockImplementation(read)
    expect(await finishTrainingSession(input)).toEqual(saved(3))
    expect(mocks.rpc.mock.calls[0]![1].p_calories_burned).toBe(102)
  })

  it('does not store the hours a session was left open', async () => {
    fakeDatabase()
    vi.setSystemTime(new Date('2026-07-08T13:00:00.000Z')) // nine hours after the start
    await finishTrainingSession(input)
    expect(mocks.rpc.mock.calls[0]![1]).toMatchObject({ p_duration_minutes: 25, p_calories_burned: 117 })
  })

  it('dates the workout by the app calendar on either side of Chicago midnight', async () => {
    fakeDatabase()
    const dateSent = () => mocks.rpc.mock.calls.at(-1)![1].p_date
    const other = (id: string) => ({ ...input, requestId: id })

    // 23:59 CDT on the 7th, then 00:00 CDT on the 8th.
    vi.setSystemTime(new Date('2026-07-08T04:59:00.000Z'))
    await finishTrainingSession(other('11111111-1111-4111-8111-111111111111'))
    expect(dateSent()).toBe('2026-07-07')
    vi.setSystemTime(new Date('2026-07-08T05:00:00.000Z'))
    await finishTrainingSession(other('22222222-2222-4222-8222-222222222222'))
    expect(dateSent()).toBe('2026-07-08')

    // In winter (CST) midnight is an hour later in UTC.
    vi.setSystemTime(new Date('2026-01-15T05:30:00.000Z'))
    await finishTrainingSession(other('33333333-3333-4333-8333-333333333333'))
    expect(dateSent()).toBe('2026-01-14')
    vi.setSystemTime(new Date('2026-01-15T06:00:00.000Z'))
    await finishTrainingSession(other('44444444-4444-4444-8444-444444444444'))
    expect(dateSent()).toBe('2026-01-15')
  })

  it('reports failure and stores nothing when the sets cannot be saved', async () => {
    const db = fakeDatabase()
    db.failSetInsert(true)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await finishTrainingSession(input)).toEqual({
      success: false,
      error: 'DB_INSERT_FAILED',
    })
    // No summary row without its sets.
    expect(db.workouts.size).toBe(0)
    expect(db.sets.size).toBe(0)

    // The retry (same request id) then stores the whole session exactly once.
    db.failSetInsert(false)
    expect((await finishTrainingSession(input)).success).toBe(true)
    expect(db.workouts.size).toBe(1)
    expect(db.sets.get(requestId)).toHaveLength(3)
    errorSpy.mockRestore()
  })

  it('confirms an identical retry after a lost response without a second workout', async () => {
    const db = fakeDatabase()
    db.dropResponse(true)

    // The save commits, but the caller only sees a network error.
    await expect(finishTrainingSession(input)).rejects.toThrow('fetch failed')
    expect(db.workouts.size).toBe(1)

    // Ten minutes later the same snapshot is sent again: same request id, same
    // revision, same sets. It is confirmed as already stored.
    db.dropResponse(false)
    vi.setSystemTime(new Date('2026-07-08T04:55:00.000Z'))
    expect(await finishTrainingSession(input)).toEqual(unchanged(3))

    expect(mocks.rpc.mock.calls.map(([, args]) => [args.p_request_id, args.p_revision])).toEqual([
      [requestId, 3],
      [requestId, 3],
    ])
    expect(mocks.rpc.mock.calls[1][1].p_sets).toEqual(mocks.rpc.mock.calls[0][1].p_sets)
    expect(db.workouts.size).toBe(1)
    expect(db.sets.get(requestId)).toHaveLength(3)
    // The later clock time of the retry does not make it a different snapshot.
    expect(db.workouts.get(requestId)?.durationMinutes).toBe(45)
  })

  it('keeps one workout with the latest sets when a set is added before the retry', async () => {
    const db = fakeDatabase()
    db.dropResponse(true)
    await expect(finishTrainingSession(input)).rejects.toThrow('fetch failed')
    db.dropResponse(false)

    expect(await finishTrainingSession(withExtraSet)).toEqual(saved(4))

    expect(db.workouts.size).toBe(1)
    expect(db.sets.get(requestId)).toHaveLength(4)
    // The workout stays on the day it was first saved.
    expect(db.workouts.get(requestId)?.date).toBe('2026-07-07')
  })

  it('reports a conflict, and overwrites nothing, when another snapshot has the same revision', async () => {
    const db = fakeDatabase()

    // One tab saves its copy of the session at revision 3...
    expect(await finishTrainingSession(input)).toEqual(saved(3))
    // ...then a second tab sends different sets, also at revision 3.
    expect(await finishTrainingSession(otherTabSameRevision)).toEqual(conflict)

    // The first save is intact: the later equal-revision write did not win.
    expect(db.workouts.size).toBe(1)
    expect(db.sets.get(requestId)).toEqual([
      { exercise_name: 'Bench Press', set_number: 1, weight_kg: 60, reps: 10 },
      { exercise_name: 'Bench Press', set_number: 2, weight_kg: 60, reps: 8 },
      { exercise_name: 'Push-up', set_number: 1, weight_kg: null, reps: 20 },
    ])

    // The first tab retrying its own snapshot is still confirmed.
    expect(await finishTrainingSession(input)).toEqual(unchanged(3))
  })

  it('does not let a delayed retry with an older snapshot overwrite a newer save', async () => {
    const db = fakeDatabase()

    // The newer snapshot (4 sets) reaches the database first...
    expect(await finishTrainingSession(withExtraSet)).toEqual(saved(4))
    expect(db.sets.get(requestId)).toHaveLength(4)

    // ...then the delayed retry of the older one (3 sets) finally arrives.
    const late = await finishTrainingSession(input)

    // The stored workout is untouched, and the late caller is not told that
    // its snapshot — or anything it could mistake for it — was saved.
    expect(db.sets.get(requestId)).toHaveLength(4)
    expect(db.workouts.get(requestId)?.revision).toBe(4)
    expect(db.workouts.size).toBe(1)
    expect(late).toEqual(conflict)
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_revision)).toEqual([4, 3])
  })

  it('keeps the newer save when an older request whose response was lost is replayed', async () => {
    const db = fakeDatabase()

    // The first save commits but its response is lost.
    db.dropResponse(true)
    await expect(finishTrainingSession(input)).rejects.toThrow('fetch failed')
    db.dropResponse(false)
    // The user logs another set and retries: stored.
    expect(await finishTrainingSession(withExtraSet)).toEqual(saved(4))
    // A duplicate of the first request is delivered after all.
    expect(await finishTrainingSession(input)).toEqual(conflict)

    expect(db.workouts.size).toBe(1)
    expect(db.sets.get(requestId)).toEqual(
      expect.arrayContaining([{ exercise_name: 'Push-up', set_number: 2, weight_kg: null, reps: 15 }])
    )
    expect(db.sets.get(requestId)).toHaveLength(4)
  })

  it('does not bring back a workout that was deleted in Record', async () => {
    const db = fakeDatabase()
    // Saved, but the response was lost, so the device still holds the session.
    db.dropResponse(true)
    await expect(finishTrainingSession(input)).rejects.toThrow('fetch failed')
    db.dropResponse(false)
    db.deleteInRecord(requestId)

    // Neither the identical retry nor a newer snapshot re-creates it.
    expect(await finishTrainingSession(input)).toEqual(conflict)
    expect(await finishTrainingSession(withExtraSet)).toEqual(conflict)

    expect(db.workouts.size).toBe(0)
    expect(db.sets.size).toBe(0)
  })

  it('does not confirm or overwrite a workout that was edited in Record', async () => {
    const db = fakeDatabase()
    db.dropResponse(true)
    await expect(finishTrainingSession(input)).rejects.toThrow('fetch failed')
    db.dropResponse(false)
    db.editInRecord(requestId, 90)

    // The identical retry is not "already saved": what is stored has changed.
    expect(await finishTrainingSession(input)).toEqual(conflict)
    // A newer snapshot does not replace the edit either.
    expect(await finishTrainingSession(withExtraSet)).toEqual(conflict)

    expect(db.workouts.get(requestId)).toMatchObject({ revision: 3, durationMinutes: 90 })
    expect(db.sets.get(requestId)).toHaveLength(3)
  })

  it('treats a reply that does not confirm the submitted snapshot as a failed save', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = { success: false, error: 'DB_INSERT_FAILED' }
    const reply = (data: unknown) => mocks.rpc.mockResolvedValue({ data, error: null })

    reply({ workout_log_id: 'something-else', status: 'saved', revision: 3 })
    expect(await finishTrainingSession(input)).toEqual(failed)
    reply(null)
    expect(await finishTrainingSession(input)).toEqual(failed)
    // Without a status the caller could not tell whose snapshot is stored.
    reply({ workout_log_id: requestId, revision: 3 })
    expect(await finishTrainingSession(input)).toEqual(failed)
    reply({ workout_log_id: requestId, status: 'something-new', revision: 3 })
    expect(await finishTrainingSession(input)).toEqual(failed)
    // "Saved", but at a revision other than the one sent, confirms nothing —
    // whether it is older or newer than this snapshot.
    reply({ workout_log_id: requestId, status: 'saved', revision: 2 })
    expect(await finishTrainingSession(input)).toEqual(failed)
    reply({ workout_log_id: requestId, status: 'unchanged', revision: 4 })
    expect(await finishTrainingSession(input)).toEqual(failed)

    errorSpy.mockRestore()
  })

  it('rejects malformed input and unauthenticated callers without writing', async () => {
    const invalid = { success: false, error: 'VALIDATION_FAILED' }
    expect(await finishTrainingSession({ ...input, requestId: 'not-a-uuid' })).toEqual(invalid)
    expect(await finishTrainingSession({ ...input, planId: 'not-a-uuid' })).toEqual(invalid)
    expect(await finishTrainingSession({ ...input, startedAt: 'yesterday' })).toEqual(invalid)
    expect(await finishTrainingSession({ ...input, revision: -1 })).toEqual(invalid)
    expect(await finishTrainingSession({ ...input, revision: 1.5 })).toEqual(invalid)

    mocks.auth.mockResolvedValue({ ok: false, result: { success: false, error: 'UNAUTHORIZED' } })
    expect(await finishTrainingSession(input)).toEqual({ success: false, error: 'UNAUTHORIZED' })

    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('rejects lists over the limits without inspecting their entries', async () => {
    // Entries that count every time validation looks inside them.
    let reads = 0
    const counted = <T extends object>(value: T): T =>
      new Proxy(value, {
        get: (target, key, receiver) => (reads++, Reflect.get(target, key, receiver)),
      })
    const set = { setNumber: 1, weightKg: 60, reps: 10 }
    const exercise = { name: 'Bench Press', completedSets: [set] }

    const tooManyExercises = Array.from({ length: 101 }, () => counted({ ...exercise }))
    const tooManySets = Array.from({ length: 201 }, (_, i) => counted({ ...set, setNumber: i + 1 }))
    const invalid = { success: false, error: 'VALIDATION_FAILED' }

    expect(await finishTrainingSession({ ...input, exercises: tooManyExercises })).toEqual(invalid)
    expect(
      await finishTrainingSession({
        ...input,
        exercises: [{ name: 'Bench Press', completedSets: tooManySets }],
      })
    ).toEqual(invalid)
    expect(reads).toBe(0)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('checks the set limit on every exercise and leaves other bad input to the schema', async () => {
    const invalid = { success: false, error: 'VALIDATION_FAILED' }
    let reads = 0
    const lastTooLong = [
      ...Array.from({ length: 99 }, () => ({ name: 'Plank', completedSets: [] })),
      {
        name: 'Bench Press',
        completedSets: Array.from(
          { length: 201 },
          (_, i) =>
            new Proxy(
              { setNumber: i + 1, weightKg: 60, reps: 5 },
              { get: (target, key, receiver) => (reads++, Reflect.get(target, key, receiver)) }
            )
        ),
      },
    ]
    expect(await finishTrainingSession({ ...input, exercises: lastTooLong })).toEqual(invalid)
    // Rejected by the length check, before any set was validated.
    expect(reads).toBe(0)

    // Not lists at all: the guard lets them through and the schema rejects them as before.
    const notLists = [
      null,
      { ...input, exercises: 'Bench Press' },
      { ...input, exercises: [{ name: 'Bench Press', completedSets: null }] },
    ]
    for (const value of notLists) {
      expect(await finishTrainingSession(value as unknown as FinishTrainingInput)).toEqual(invalid)
    }
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('still accepts lists at the limits', async () => {
    fakeDatabase()
    const fullExercise = {
      name: 'Bench Press',
      completedSets: Array.from({ length: 200 }, (_, i) => ({
        setNumber: i + 1,
        weightKg: null,
        reps: 1,
      })),
    }
    const atLimits = {
      ...input,
      exercises: [
        fullExercise,
        ...Array.from({ length: 99 }, () => ({ name: 'Plank', completedSets: [] })),
      ],
    }

    expect(await finishTrainingSession(atLimits)).toEqual(saved(3))
    expect(mocks.rpc.mock.calls[0][1].p_sets).toHaveLength(200)
  })

  it('accepts the same id formats as before and rejects malformed ones', async () => {
    fakeDatabase()
    const invalid = { success: false, error: 'VALIDATION_FAILED' }
    // A device id from crypto.randomUUID(), an upper-case id, and an 8-4-4-4-12 hex id
    // without RFC version digits: all were accepted before the zod 4 upgrade.
    for (const id of [
      crypto.randomUUID(),
      '2B1D6F0E-3C4A-4B5D-9E8F-7A6B5C4D3E2F',
      '2b1d6f0e-3c4a-0b5d-0e8f-7a6b5c4d3e2f',
    ]) {
      expect(await finishTrainingSession({ ...input, requestId: id, planId: id })).toEqual({
        success: true,
        workoutLogId: id,
        revision: 3,
        durationMinutes: expect.any(Number),
      })
    }
    for (const id of [
      '2b1d6f0e3c4a4b5d9e8f7a6b5c4d3e2f',
      '{2b1d6f0e-3c4a-4b5d-9e8f-7a6b5c4d3e2f}',
      '',
    ]) {
      expect(await finishTrainingSession({ ...input, requestId: id })).toEqual(invalid)
    }
    expect(await finishTrainingSession({ ...input, startedAt: '2026-07-08T04:00:00Z' })).toEqual(
      saved(3)
    )
    for (const startedAt of ['2026-07-08T04:00:00+02:00', '2026-07-08']) {
      expect(await finishTrainingSession({ ...input, startedAt })).toEqual(invalid)
    }
  })

  it('checks every set value at its bounds', async () => {
    fakeDatabase()
    const withSets = (completedSets: unknown[]) =>
      ({ ...input, exercises: [{ name: 'Bench Press', completedSets }] }) as FinishTrainingInput
    expect(
      await finishTrainingSession(
        withSets([
          { setNumber: 1000, weightKg: 2000, reps: 10_000 },
          { setNumber: 1, weightKg: 0, reps: 0 },
          { setNumber: 2, weightKg: null, reps: null },
        ])
      )
    ).toEqual(saved(3))
    expect(mocks.rpc).toHaveBeenCalledTimes(1)

    const set = { setNumber: 1, weightKg: 60, reps: 5 }
    for (const bad of [
      { ...set, setNumber: 0 },
      { ...set, setNumber: 1001 },
      { ...set, setNumber: 1.5 },
      { ...set, weightKg: -1 },
      { ...set, weightKg: 2000.5 },
      { ...set, weightKg: Infinity },
      { ...set, weightKg: '60' },
      { ...set, reps: 10_001 },
      { ...set, reps: 2.5 },
      { setNumber: 1, reps: 5 },
    ]) {
      expect(await finishTrainingSession(withSets([bad])), JSON.stringify(bad)).toEqual({
        success: false,
        error: 'VALIDATION_FAILED',
      })
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('passes only known fields to the database', async () => {
    fakeDatabase()
    const withExtras = {
      ...input,
      userId: 'someone-else',
      exercises: [
        {
          name: 'Bench Press',
          notes: 'felt heavy',
          completedSets: [{ setNumber: 1, weightKg: 60, reps: 10, rpe: 9 }],
        },
      ],
    } as unknown as FinishTrainingInput

    expect(await finishTrainingSession(withExtras)).toEqual(saved(3))
    const args = mocks.rpc.mock.calls[0][1]
    expect(args.p_user_id).toBe('user-1')
    expect(args.p_sets).toEqual([
      { exercise_name: 'Bench Press', set_number: 1, weight_kg: 60, reps: 10 },
    ])
  })
})
