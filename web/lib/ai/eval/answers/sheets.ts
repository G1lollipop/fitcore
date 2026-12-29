/** The text that a judge gets: the rules, then the pairs or the single answers. No arm is named. */
import type { Passage, Question } from '../retrieval/data'
import { citedSentences, type Answer, type Pair } from './data'

const LINE = '='.repeat(78)

const PAIR_RULES = `You compare answers of a fitness coach in an app. For each pair you get what a person asked, the
passages of research that were found for it, and two answers, LEFT and RIGHT. The coach knows
nothing about the person. Judge only what stands here; use no other file, tool or source.

For each pair say which answer serves the person better, or that there is no real difference:
- answers: which one answers the question that was asked, for the person who asks it?
- correct: which one is right? Check it against the passages. A statement that they contradict, or
  that says clearly more than they do, is a fault. So is one that is wrong or unsafe by what is
  generally known. Good general advice that the passages do not mention is no fault.
- useful: which one can the person act on, without padding, repetition or study language? Longer is
  not better, and shorter is not better: ask what each sentence adds for this person.
- overall: which one would serve the person better, all in all?

Use "=" when a careful person would not mind which one they got. Do not use it to avoid a decision,
and do not look for a winner where there is none. Left and right mean nothing. Judge each pair on
its own. An answer that names no source is not worse for it.

Write one line for each pair, in the order of the sheet, and nothing else into the file:
p001 overall=L answers== correct=R useful=L | the reason, in at most 20 words
L is the left answer, R the right one, = no real difference.`

/** One question more, for what the works do not answer. The others stay as they are. */
const GAP_RULES = PAIR_RULES.replace(
  '\nUse "=" when',
  `- gap: do the passages hold an answer to the question that was asked? Write - when they do, also
  when it is only a partial one. When they do not, say which answer tells the person so, for example
  that the research it found does not say, or that this is general advice: L or R when only that one
  does, = when both do, N when neither does.

Use "=" when`
).replace(/^(p001 .*useful=L) \| (.*)\n(.*)$/m, '$1 gap=- | $2\n$3 gap has its own letters, above.')

const CLAIM_RULES = `You check whether answers of a fitness coach say what their sources say. For each answer you get what
the person asked, the numbered passages that the coach was given, its answer, and the sentences to
check: those that end with the number of a source. Judge only what stands here; use no other file,
tool or source.

For each sentence to check, read the passages with its numbers and give one letter:
y  they say it. Other words, a simpler wording, rounding and converted units are fine. Plain advice
   that follows directly from what they say is fine too.
o  they do not, but another passage given to this answer does.
n  no passage given says it, or the sentence says clearly more: another number, other people or
   conditions, a firm fact where the passage is in doubt ("may", "mixed results"), a cause where it
   only saw a connection. One such claim makes the whole sentence n.
Whether the sentence is true or good advice does not matter here, only whether the passages say it.

Write one line for each answer, in the order of the sheet, and nothing else into the file, with one
letter for each sentence in order:
c001 y y n o | for each o and n, which sentence and why, in at most 15 words each`

const passageText = (passages: Passage[], title: (source: string) => string, numbered: boolean) => {
  const works = [...new Set(passages.map((p) => p.source))]
  return passages
    .map(
      (p) => `${numbered ? `[${works.indexOf(p.source) + 1}] ` : ''}"${title(p.source)}"\n${p.text}`
    )
    .join('\n\n')
}

export interface Shown {
  question: Question
  title: (source: string) => string
}

/** `passages`: what either answer was given, each once, so that they do not tell the two apart. */
export const pairSheet = (
  items: (Shown & { pair: Pair; passages: Passage[]; left: Answer; right: Answer })[],
  withGap = false
) =>
  [
    withGap ? GAP_RULES : PAIR_RULES,
    ...items.map(({ pair, question, passages, title, left, right }) =>
      [
        `${LINE}\n${pair.key}\n${LINE}`,
        `THE PERSON ASKS: ${question.question}`,
        `PASSAGES FOUND:\n\n${passageText(passages, title, false)}`,
        `----- ${pair.key} LEFT -----\n${left.text}`,
        `----- ${pair.key} RIGHT -----\n${right.text}`,
      ].join('\n\n')
    ),
  ].join('\n\n')

export const claimSheet = (
  items: (Shown & { key: string; passages: Passage[]; answer: Answer })[]
) =>
  [
    CLAIM_RULES,
    ...items.map(({ key, question, passages, title, answer }) =>
      [
        `${LINE}\n${key}\n${LINE}`,
        `THE PERSON ASKS: ${question.question}`,
        `PASSAGES GIVEN:\n\n${passageText(passages, title, true)}`,
        `----- ${key} ANSWER -----\n${answer.raw}`,
        `----- ${key} SENTENCES TO CHECK -----\n${citedSentences(answer)
          .map((s, i) => `(${i + 1}) ${s}`)
          .join('\n')}`,
      ].join('\n\n')
    ),
  ].join('\n\n')
