/** The best similarity a search reached for one question. */
export interface Scored {
  id: string
  /** Whether the index has something on it. */
  covered: boolean
  score: number
}

/** Fewer questions than this that are not covered prove nothing. */
export const MIN_UNCOVERED = 10

/** Every other question by id, separately for the two kinds, so that each half has both. */
export function halves(scored: Scored[]): [Scored[], Scored[]] {
  const parts: [Scored[], Scored[]] = [[], []]
  for (const covered of [true, false]) {
    scored
      .filter((s) => s.covered === covered)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .forEach((s, i) => parts[i % 2].push(s))
  }
  return parts
}

/**
 * Half-way between the lowest covered question and the highest other one below it.
 * It hides no covered question here: losing a good source is worse than reading a bad one.
 */
export function chooseLimit(scored: Scored[]): number {
  const lowest = Math.min(...scored.filter((s) => s.covered).map((s) => s.score))
  const below = scored.filter((s) => !s.covered && s.score < lowest).map((s) => s.score)
  return below.length === 0 ? lowest : (lowest + Math.max(...below)) / 2
}

/** The rule for switching a limit on: at most 1 in 20 covered hidden, 3 in 4 of the others caught. */
export function checkLimit(scored: Scored[], limit: number) {
  const covered = scored.filter((s) => s.covered)
  const others = scored.filter((s) => !s.covered)
  const lost = covered.filter((s) => s.score < limit).length
  const caught = others.filter((s) => s.score < limit).length
  const good =
    others.length >= MIN_UNCOVERED && lost <= covered.length / 20 && caught >= others.length * 0.75
  return { covered: covered.length, lost, uncovered: others.length, caught, good }
}
