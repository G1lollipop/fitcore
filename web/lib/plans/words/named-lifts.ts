/**
 * Which lift an amount in a request was named for, so that a reply cannot put it on
 * another one: "bench 80 and squat 100" with the two swapped. It refuses only what is
 * certain. Without a lift in the words, or with one that no exercise here is known by,
 * nothing is refused: the user sees the weight in the preview or the message. Pure.
 */

/** Words that are part of an exercise's name right before the lift itself. */
const QUALIFIER = String.raw`(?:dumbbell|barbell|kettlebell|cable|machine|smith|incline|decline|flat|close grip|wide grip|hammer|goblet|hack|sumo|bulgarian|split|seated|standing|lying|walking|reverse|lateral|side|rear|delt|preacher|overhead|military|back|front|romanian|leg|hamstring|lat|calf|hip|shoulder|chest|biceps?|triceps?)`
/** What stands between the lifts of a list: "bench, squat and my rows". */
const LIST = /^(?:\s|[,;/&+]|\b(?:and|or|plus|both|the|my|to|on)\b)*$/
/** "Everything but bench": the lift that is named is not the one it is for. */
const ALL = /\b(?:everything|(?:all|each|every)(?: (?:the|my|other))? (?:lifts?|exercises?|weights?))\b/

export interface NamedLift {
  /** All of its words: "incline bench". */
  words: string[]
  /** Those that say which lift it is: "bench". */
  heads: string[]
}

const ALIASES: [RegExp, string][] = [
  [/\b(pull|push|chin|sit|step)[ -]?(up|down)s?\b/g, '$1$2'],
  [/\b(?:dead lift|dedlift)(s|ing)?\b/g, 'deadlift'],
  [/\b(face|skull)(?=pull|crusher)/g, '$1 '],
  [/\bohp\b/g, 'overhead press'],
  [/\brdls?\b/g, 'romanian deadlift'],
  [/\b(?:military|shoulder) press/g, 'overhead press'],
  [/\b(chest|incline|decline|flat|floor) press/g, '$1 bench'],
  [/\b(squatt?|bench|deadlift|press)ing\b/g, '$1'],
  [/\bsquatt\b/g, 'squat'],
  [/\b(?:flies|flyes|flys)\b/g, 'fly'],
  [/\b(\w+(?:ch|ss|sh))es\b/g, '$1'],
  [/\b(\w+[^s\W])s\b/g, '$1'],
]

/** "Bench Presses" and "chest press" are both a bench. */
function wordsOf(name: string): string[] {
  let text = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
  for (const [from, to] of ALIASES) text = text.replace(from, to)
  const words = new Set(text.split(' ').filter(Boolean))
  if (words.has('bench')) for (const extra of ['press', 'chest', 'flat']) words.delete(extra)
  return [...words]
}

/** An exercise can be known by more words than its name has: a dumbbell press can be a bench. */
function exerciseWords(name: string): Set<string> {
  const words = new Set(wordsOf(name))
  if (words.has('bench')) words.add('press')
  else if (words.has('press') && words.has('dumbbell') && !words.has('overhead') && !words.has('leg'))
    words.add('bench')
  // "Incline Dumbbell Press".
  if (/\b(?:incline|decline|floor|chest)\b.*\bpress/i.test(name)) words.add('bench').add('press')
  return words
}

/**
 * The lifts that each amount in a sentence stands beside, or an empty list.
 *
 * @param said the request with its numbers as digits
 * @param lifts the usual lifts, as a pattern
 * @param targets the lifts and the names of the exercises, as a pattern
 */
export function liftsBeside(
  said: string,
  { lifts, targets, before, after }: { lifts: string; targets: string; before: string; after: string },
  amounts: { from: number; end: number; sameAsLast: boolean }[]
): NamedLift[][] {
  type Found = NamedLift & { start: number; end: number }
  const phrases = [
    ...said.matchAll(new RegExp(String.raw`(?:(?:\b${QUALIFIER}|${targets})[ -]+)*(?:${targets})`, 'g')),
  ].map((match): Found => {
    const heads = (match[0].match(new RegExp(lifts, 'g')) ?? []).flatMap(wordsOf)
    const words = wordsOf(match[0])
    return {
      start: match.index,
      end: match.index + match[0].length,
      words,
      heads: words.filter((word) => heads.includes(word)),
    }
  })
  const touchesLeft = new RegExp(`^(?:${before})*$`)
  const touchesRight = new RegExp(`^(?:${after})*$`)
  const between = (a: Found, b: Found) => LIST.test(said.slice(a.end, b.start))

  const sides = amounts.map(({ from, end }, i) => {
    const left = phrases.filter((one) => one.start >= (amounts[i - 1]?.end ?? 0) && one.end <= from)
    const right = phrases.filter((one) => one.start >= end && one.end <= (amounts[i + 1]?.from ?? said.length))
    const last = left.at(-1)
    const first = right[0]
    const run = { left: [] as Found[], right: [] as Found[] }
    if (last && touchesLeft.test(said.slice(last.end, from))) {
      run.left = [last]
      for (const one of left.slice(0, -1).reverse())
        if (between(one, run.left[0]!)) run.left.unshift(one)
        else break
    }
    if (first && touchesRight.test(said.slice(end, first.start))) {
      run.right = [first]
      for (const one of right.slice(1))
        if (between(run.right.at(-1)!, one)) run.right.push(one)
        else break
    }
    return run
  })
  // "80 kg bench 100 kg squat" or "bench 80 squat 100": as the first amount has it.
  const leftFirst = !!sides.find((run) => run.left.length || run.right.length)?.left.length
  const chosen = sides.map(({ left, right }) => (left.length && (leftFirst || !right.length) ? left : right))
  chosen.forEach((run, i) => {
    // "Add 5 to row and squat 100": the last one is for the second amount.
    const next = chosen[i + 1]
    if (next && run.length > 1 && run.at(-1) === next.at(-1)) {
      chosen[i] = run.slice(0, -1)
      chosen[i + 1] = next.slice(-1)
    }
  })

  const result: NamedLift[][] = []
  amounts.forEach(({ from, sameAsLast }, i) => {
    const start = Math.max(...['.', ';', '!', '?', '\n'].map((sign) => said.lastIndexOf(sign, from - 1))) + 1
    const sentence = said.slice(start).split(/[.;!?\n](?!\d)/)[0]!
    result.push(ALL.test(sentence) ? [] : !chosen[i]!.length && sameAsLast ? (result[i - 1] ?? []) : chosen[i]!)
  })
  return result
}

const MUSCLE = /^(?:tricep|bicep|calf|hamstring|lat|leg|shoulder|chest|hip)$/

/** How well an exercise fits a lift: below 0 it is surely another one, 0 is not known. */
function fit({ words, heads }: NamedLift, exercise: Set<string>, all: Set<string>[]): number {
  const isIt = (one: Set<string>) => words.every((word) => one.has(word))
  if (isIt(exercise)) return words.length
  if (all.some(isIt)) return -1
  // "Barbell squat" where the plan has a Back Squat, "tricep extension" where it has a pushdown.
  const hints = [...heads, ...words.filter((word) => MUSCLE.test(word))]
  const alike = (one: Set<string>) => hints.some((hint) => one.has(hint))
  return alike(exercise) ? 0.5 : all.some(alike) ? -1 : 0
}

/** Whether the words name an amount for a lift that this exercise surely is not. */
export function isForAnotherLift(
  exercise: string,
  lifts: NamedLift[],
  others: NamedLift[],
  exercises: string[]
): boolean {
  if (!lifts.length) return false
  const it = exerciseWords(exercise)
  const all = exercises.map(exerciseWords)
  const best = Math.max(...lifts.map((lift) => fit(lift, it, all)))
  // "Bench 80, incline bench 60": 80 is not for the incline bench.
  return best < 0 || others.some((lift) => fit(lift, it, all) > Math.max(best, 0.5))
}
