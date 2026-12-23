const COMPLEX = [
  "difference", "contrast", "compare", "comparison", "plan", "program", "how to", "how do", "steps",
  "process", "comprehensive", "thorough", "detailed", "summary", "analyze", "explain",
]
const SIMPLE = [
  "what is", "definition", "what's it called", "how many grams", "how many reps", "how many sets", "how many days",
]

/** How many passages a query gets when the caller names no number: the rules of `rag/`'s `adaptive_k.py`. */
export function adaptiveK(query: string): number {
  const q = query.trim().toLowerCase()
  const complex = COMPLEX.filter((s) => q.includes(s)).length
  if (complex >= 2 || q.length > 40) return 8
  if (complex === 0 && SIMPLE.some((s) => q.includes(s))) return 3
  return 5
}
