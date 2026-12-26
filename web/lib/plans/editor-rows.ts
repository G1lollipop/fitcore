import type { CustomPlanDay } from '@/app/actions/plans'
import { exerciseProblems, type ExerciseField } from './plan-limits'
import {
  normalizePlanStructure,
  type PlanDay,
  type PlanExercise,
  type PlanStructure,
} from './types'
import { measured, metricOf, PLANNED, type GymUnit, type Measure } from '@/lib/units'

export interface ExerciseRow {
  name: string
  sets: string
  repsMin: string
  repsMax: string
  /** Typed in kg or lb, saved in kg. */
  weight: Measure<GymUnit>
  /** Added in the form, so it is dropped if nothing is filled in. */
  isNew?: boolean
}

export interface DayRow {
  name: string
  /** A rest day is saved without exercises, but its rows stay here until then. */
  rest: boolean
  exercises: ExerciseRow[]
}

export function blankExerciseRow(): ExerciseRow {
  return {
    name: '',
    sets: '3',
    repsMin: '8',
    repsMax: '12',
    weight: measured(null),
    isNew: true,
  }
}

const isUntouched = (row: ExerciseRow) => {
  const blank = blankExerciseRow()
  return (
    !!row.isNew &&
    metricOf(PLANNED, row.weight) === null &&
    (['sets', 'repsMin', 'repsMax'] as const).every((key) => row[key] === blank[key])
  )
}

const toExercise = (row: ExerciseRow): PlanExercise => ({
  name: row.name.trim(),
  sets: row.sets ? Number(row.sets) : null,
  reps_min: row.repsMin ? Number(row.repsMin) : null,
  reps_max: row.repsMax ? Number(row.repsMax) : null,
  weight: metricOf(PLANNED, row.weight),
})

/** What cannot be saved, by day and exercise: `0:2` is the third exercise of Monday. */
export type RowProblems = Readonly<Record<string, ExerciseField[]>>

/**
 * `stored`: the days that are saved now. A row without a name is a problem, because leaving
 * it out would delete an exercise without a word; only an untouched new one is left out.
 */
export function rowProblems(rows: DayRow[], stored?: PlanDay[]): RowProblems {
  const found: Record<string, ExerciseField[]> = {}
  rows.forEach((day, dayIdx) => {
    if (day.rest) return
    day.exercises.forEach((row, exIdx) => {
      const problems = exerciseProblems(toExercise(row), stored)
      if (!row.name.trim()) {
        if (isUntouched(row)) return
        problems.unshift('name')
      }
      if (problems.length > 0) found[`${dayIdx}:${exIdx}`] = problems
    })
  })
  return found
}

/** Default Mon/Wed/Fri training week used when creating a new plan manually. */
export function starterWeekRows(): DayRow[] {
  return Array.from({ length: 7 }, (_, i) => {
    const training = i === 0 || i === 2 || i === 4
    return {
      name: training ? `Day ${Math.floor(i / 2) + 1}` : 'Rest',
      rest: !training,
      exercises: training ? [blankExerciseRow()] : [],
    }
  })
}

export function structureToRows(structure: unknown): DayRow[] {
  const norm = normalizePlanStructure(structure)
  return norm.days.map((d) => ({
    name: d.name,
    rest: d.rest_day,
    exercises: d.exercises.map((e) => ({
      name: e.name,
      sets: e.sets != null ? String(e.sets) : '',
      repsMin: e.reps_min != null ? String(e.reps_min) : '',
      repsMax: e.reps_max != null ? String(e.reps_max) : '',
      weight: measured(e.weight),
    })),
  }))
}

/**
 * Convert editable rows into a persisted `PlanStructure` using sheet semantics:
 * blank strings become `null`, while explicit `"0"` stays `0`.
 */
export function rowsToStructure(rows: DayRow[], blanks: 'null'): PlanStructure
/**
 * Convert editable rows into `CustomPlanDay[]` using editor semantics:
 * blank strings, `"0"`, and invalid numbers fall back to 3 / 8 / 12 (or the
 * other end of the reps, if that is beyond), and
 * `weight` is omitted so create payloads stay identical.
 */
export function rowsToStructure(rows: DayRow[], blanks: 'default'): { days: CustomPlanDay[] }
export function rowsToStructure(
  rows: DayRow[],
  blanks: 'null' | 'default'
): PlanStructure | { days: CustomPlanDay[] } {
  if (blanks === 'default') {
    const days: CustomPlanDay[] = rows.map((d, i) => {
      if (d.rest) return { name: d.name.trim() || 'Rest', rest_day: true, exercises: [] }
      const exercises = d.exercises
        .filter((e) => e.name.trim())
        .map((e) => ({
          name: e.name.trim(),
          sets: Number(e.sets) || 3,
          reps_min: Number(e.repsMin) || Math.min(8, Number(e.repsMax) || 8),
          reps_max: Number(e.repsMax) || Math.max(12, Number(e.repsMin) || 12),
        }))
      return {
        name: d.name.trim() || `Day ${i + 1}`,
        rest_day: exercises.length === 0,
        exercises,
      }
    })
    return { days }
  }

  return {
    days: rows.map((d, i) => {
      if (d.rest) return { name: d.name.trim() || 'Rest', rest_day: true, exercises: [] }
      const exercises = d.exercises
        .filter((e) => e.name.trim())
        .map(toExercise)
      return {
        name: d.name.trim() || `Day ${i + 1}`,
        rest_day: exercises.length === 0,
        exercises,
      }
    }),
  }
}

export const rowEdits = {
  patchDay: (rows: DayRow[], idx: number, patch: Partial<DayRow>): DayRow[] =>
    rows.map((d, i) => (i === idx ? { ...d, ...patch } : d)),

  toggleRest: (rows: DayRow[], idx: number): DayRow[] =>
    rows.map((d, i) => {
      if (i !== idx) return d
      // Ticking Rest by mistake must not cost the day's exercises.
      return {
        ...d,
        rest: !d.rest,
        exercises: d.rest && !d.exercises.length ? [blankExerciseRow()] : d.exercises,
      }
    }),

  patchExercise: (
    rows: DayRow[],
    dayIdx: number,
    exIdx: number,
    patch: Partial<ExerciseRow>
  ): DayRow[] =>
    rows.map((d, i) =>
      i === dayIdx
        ? { ...d, exercises: d.exercises.map((e, j) => (j === exIdx ? { ...e, ...patch } : e)) }
        : d
    ),

  addExercise: (rows: DayRow[], dayIdx: number): DayRow[] =>
    rows.map((d, i) =>
      i === dayIdx ? { ...d, exercises: [...d.exercises, blankExerciseRow()] } : d
    ),

  removeExercise: (rows: DayRow[], dayIdx: number, exIdx: number): DayRow[] =>
    rows.map((d, i) =>
      i === dayIdx ? { ...d, exercises: d.exercises.filter((_, j) => j !== exIdx) } : d
    ),

  moveExercise: (rows: DayRow[], dayIdx: number, from: number, to: number): DayRow[] => {
    if (from === to) return rows
    return rows.map((d, i) => {
      if (i !== dayIdx) return d
      const exercises = [...d.exercises]
      const [moved] = exercises.splice(from, 1)
      if (moved === undefined) return d
      exercises.splice(to, 0, moved)
      return { ...d, exercises }
    })
  },
}
