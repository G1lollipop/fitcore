import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

/** Where a coach turn starts; everything these import counts as coach code. */
const COACH_ENTRY_FILES = [
  'lib/ai/coach/agent.ts',
  'lib/ai/coach/coach-turn.ts',
  'lib/ai/eval/coach/context.ts',
]

const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g

const readSource = (root: string, file: string) =>
  readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n')

function resolveImport(root: string, from: string, spec: string): string | null {
  const base = spec.startsWith('@/')
    ? spec.slice(2)
    : spec.startsWith('.')
      ? posix.join(posix.dirname(from), spec)
      : null
  if (!base) return null
  const file = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(
    (f) => /\.\w+$/.test(f) && existsSync(join(root, f))
  )
  if (!file) throw new Error(`Cannot find "${spec}", imported by ${from}`)
  return file
}

/** The source files that decide what the coach sends to the model, sorted. */
export function coachCodeFiles(root = WEB_ROOT, entries = COACH_ENTRY_FILES): string[] {
  const seen = new Set<string>()
  const queue = [...entries]
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const [, from, dynamic] of readSource(root, file).matchAll(IMPORT_RE)) {
      const next = resolveImport(root, file, from ?? dynamic)
      if (next) queue.push(next)
    }
  }
  return [...seen].sort()
}

/**
 * Changes with the prompt, the tools, the context format, the limits or the
 * model order, so nobody has to remember to raise a version number.
 */
export function computeCoachCodeHash(root = WEB_ROOT, entries = COACH_ENTRY_FILES): string {
  const hash = createHash('sha256')
  for (const file of coachCodeFiles(root, entries)) {
    hash.update(`${file}\0${readSource(root, file)}\0`)
  }
  return `sha256:${hash.digest('hex')}`
}
