// @vitest-environment node
import type { Citation } from '@/lib/ai/types'
import { describe, expect, it, vi } from 'vitest'
import { checkQuotes, markedWorks, usedWorks, withoutMarkers } from '@/lib/ai/cited-sources'
import { createAnswerText } from '@/lib/ai/answer-text'
import titles from '@/research-index/titles.json'

const work = (file: keyof typeof titles): Citation => ({ title: titles[file], source: file, snippet: '' })
const creatine = work('auto_issn_creatine.txt')
const protein = work('auto_issn_protein.txt')
const review = work('auto_epmc_PMC11613885.txt')
const lowVolume = work('auto_epmc_PMC12011755.txt')
const machines = work('auto_epmc_PMC10426227.txt')
const all = [creatine, protein, review, lowVolume, machines]
const used = (answer: string) => usedWorks(answer, new Set(markedWorks(answer)), all).map((c) => c.source)

describe('the works an answer uses', () => {
  it.each([
    ['Take 3 g [1].', [1]],
    ['Take 3 g [3, 1].', [1, 3]],
    ['Take 3 g [3][1].', [1, 3]],
    ['Take 3 g [2]. Rest more [2].', [2]],
    ['每天 3 克[1]。', [1]],
  ])('are those marked in "%s", each once', (answer, numbers) => {
    expect(used(answer)).toEqual(numbers.map((n) => all[n - 1].source))
  })

  it.each(all)('can be named by a complete title: $source', (named) => {
    expect(used(`Do it (“${named.title.toUpperCase()}”).`)).toEqual([named.source])
  })

  it('are the marked and the named ones together', () => {
    expect(used(`Take 3 g ("${creatine.title}") [2].`)).toEqual([creatine.source, protein.source])
  })

  it.each([
    'Aim for 1.6 g/kg of protein. A systematic review and meta-analysis supports higher protein for active adults.',
    '**Key point:** low-volume resistance training **can still build strength.**',
    'Remember that "protein and exercise" go together.',
    'Do [8-12] reps.',
    'Rest [2-4] minutes between sets.',
    'Eat protein. ![1] chart.',
    'Do 3 sets [9].',
  ])('are none for "%s"', (answer) => expect(used(answer)).toEqual([]))
})

describe('a text without its markers', () => {
  it.each([
    ['Take 3 g [1]. Rest [2, 3].\n- Sleep [1][2]', 'Take 3 g. Rest.\n- Sleep'],
    ['[1] Take 3 g [1], [2].\n[2] Rest.', 'Take 3 g.\nRest.'],
    ['Take 3 g [1] or 5 g [9] a day.', 'Take 3 g or 5 g a day.'],
    ['Take 3 g [1] . Rest [2] , then go.', 'Take 3 g. Rest, then go.'],
    ['Take 3 g ([1]). Rest **[2]**. Sleep [1](https://example.com).', 'Take 3 g. Rest. Sleep.'],
    ['Eat [1; 2] well.', 'Eat well.'],
    ['每天 3 克 [1]。多睡[2]。', '每天 3 克。多睡。'],
    ['One [1].\n\n[2]\n\nTwo.', 'One.\n\n\n\nTwo.'],
  ])('"%s"', (text, plain) => expect(withoutMarkers(text)).toBe(plain))

  it.each(['Do [8-12] reps.', 'Rest [2–4] min.', 'See [the guide](https://example.com).', 'Eat (3) eggs.', 'Two  spaces stay.'])(
    'keeps what is no marker: "%s"',
    (text) => expect(withoutMarkers(text)).toBe(text)
  )
})

/** What the model has read of each work. The words of a marker have to stand in one of them. */
const read = [
  ['Creatine is safe for healthy people at 3–5 g/day.', 'Intake was "low" [n = 12]. See Table 2 (women\'s\nresults).'],
  ['Training twice a week is enough. More sets add little.'],
  ['Sleep for 7 to 9 hours.'],
]
const passagesOf = (work: number) => (read[work - 1] ?? []).map((text) => ({ title: 'More sets add little', text }))
/** `text` with words of its passage in every marker, as the model is asked to write it. */
const quoting = (text: string) =>
  text.replace(/\[(\d(?:[,;] \d)*)\]/g, (_, numbers: string) => `[${numbers}: "the words of work"]`)
const sameWords = () => [{ title: 'A title', text: 'These are the words of work n.' }]

describe('the words that a marker quotes', () => {
  it.each([
    ['Take 3 g [1: "Creatine is safe for healthy people"].', 'Take 3 g [1].'],
    ['Take 3 g [1: “creatine  is SAFE for healthy”].', 'Take 3 g [1].'],
    ['Take 3 g [1: \'at 3-5 g/day\'] a day.', 'Take 3 g [1] a day.'],
    ['Take 3 g [1: safe for healthy people] a day.', 'Take 3 g [1] a day.'],
    ['Eat [1: "intake was "low" [n = 12]"].', 'Eat [1].'],
    ['Eat [1: "women\'s\nresults" ].', 'Eat [1].'],
    ['Train [2: "is enough. More sets add"]. Sleep.', 'Train [2]. Sleep.'],
    ['Do it [1: "safe for healthy people"; 2: "twice a week"].', 'Do it [1, 2].'],
    ['Do it [1: "safe for healthy people", 2: "three times a week"].', 'Do it [1].'],
    ['Do it [2: "three times a week", "twice a week is"].', 'Do it [2].'],
    ['Do it [1, 2: "twice a week"].', 'Do it [2].'],
    ['Do it ([2: "twice a week"]) **[3: "7 to 9 hours"]**.', 'Do it ([2]) **[3]**.'],
  ])('keep the works that hold them: %s', (text, short) =>
    expect(checkQuotes(text, passagesOf)).toEqual({ text: short, open: '' })
  )

  it.each([
    ['another number', 'Take it [1: "safe for healthy people at 8 g"].'],
    ['another work', 'Take it [2: "safe for healthy people"].'],
    ['no such work', 'Take it [9: "safe for healthy people"].'],
    ['part of a word', 'Take it [1: "afe for healthy people"].'],
    ['the title of the work', 'Take it [2: "more sets add little"].'],
    ['too few words', 'Take it [1: "healthy people"].'],
    ['no words, the form of before', 'Take it [1].'],
    ['no words, for two works', 'Take it [1, 2].'],
  ])('do not count: %s', (_, text) => {
    const { text: short } = checkQuotes(text, passagesOf)
    expect(short).toBe('Take it [0].')
    expect(usedWorks(short, new Set(markedWorks(short)), all)).toEqual([])
    expect(withoutMarkers(short)).toBe('Take it.')
  })

  it.each(['Fast 16 hours [16:8] a day.', 'Rest [2-4] min.', 'See [the guide: "A"](https://example.com).', 'Eat (3: "a").'])(
    'are not looked for in "%s"',
    (text) => expect(checkQuotes(text, passagesOf)).toEqual({ text, open: '' })
  )
})

describe('markers on their way to the user', () => {
  const stream = (chunks: Iterable<string>, works: Citation[] = [], passages: typeof passagesOf = sameWords) => {
    const tokens: string[] = []
    const answer = createAnswerText({
      context: { minor: true, asksToWrite: null, chinese: false },
      works,
      passagesOf: passages,
      onToken: (token) => tokens.push(token),
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const chunk of chunks) answer.push(chunk)
    answer.finish()
    return { tokens, shown: answer.shown, marked: [...answer.marked], leftOut: answer.leftOut }
  }

  it('are never shown, not even in part, however the text arrives', () => {
    const text = quoting('Take 3 g [1, 2]. Rest ([3]) well [7].\n\n- Sleep. [4] Then go [5] .\n- Eat **[1]**. [2]')
    for (const chunks of [text, [text], text.match(/[\s\S]{1,3}/g)!]) {
      const { tokens, shown, marked } = stream(chunks)
      expect(tokens.join('')).toBe(shown)
      expect(tokens.filter((token) => /[[\]]|\*\*|\(\)/.test(token))).toEqual([])
      expect(shown.trimEnd()).toBe('Take 3 g. Rest well.\n\n- Sleep. Then go.\n- Eat.')
      expect(marked).toEqual([1, 2, 3, 7, 4, 5])
    }
  })

  it.each([
    'Take 3 g [',
    'Take 3 g [1',
    'Take 3 g [1, ',
    'Take 3 g ([1',
    'Take 3 g [1:',
    'Take 3 g [1: "',
    'Take 3 g [1: "the words. Of',
    'Take 3 g [1: "the words of work',
    'Take 3 g [1: "the words of work"',
    'Take 3 g [1: "the words of work"; 2',
  ])('are not left open at the end: "%s"', (text) => {
    for (const chunks of [[text], [...text]]) {
      const { tokens, shown } = stream(chunks)
      expect(tokens.join('')).toBe(shown)
      expect(shown).toBe('Take 3 g')
    }
  })

  it('are never shown when the words hold brackets, quotation marks, line breaks and ends of sentences', () => {
    const text =
      'Eat [1: "intake was "low" [n = 12]. See Table 2 (women\'s\nresults)."]. Train twice [2: “is enough. More sets”]! Rest [2]. Sleep [3: "8 hours"].'
    for (const chunks of [[text], [...text], text.match(/[\s\S]{1,7}/g)!]) {
      const { tokens, shown, marked } = stream(chunks, [], passagesOf)
      expect(tokens.join('')).toBe(shown)
      expect(shown).toBe('Eat. Train twice! Rest. Sleep.')
      expect(tokens.filter((token) => /[[\]"“”:]/.test(token))).toEqual([])
      expect(marked).toEqual([1, 2, 0])
    }
  })

  it('take nothing else with them when the words have no proper end', () => {
    for (const [text, plain] of [
      ['Train twice [2: "twice a week". Then rest.', 'Train twice. Then rest.'],
      ['Train twice [2: "twice a week.\n\nThen rest.', 'Train twice\n\nThen rest.'],
      ['Train twice [2: "twice a week]. Then rest.', 'Train twice. Then rest.'],
      ['Train twice [2: "twice\na week]. Then rest.', 'Train twice. Then rest.'],
      ['Train twice [2: "twice\na week". Then rest.', 'Train twice. Then rest.'],
      ['Train twice [2: "twice a week", "more sets" and rest. Then sleep.', 'Train twice and rest. Then sleep.'],
    ])
      for (const chunks of [[text], [...text]]) expect(stream(chunks, [], passagesOf).shown).toBe(plain)
  })

  it('hold back only their own sentence, and never for long', () => {
    const tokens: string[] = []
    const answer = createAnswerText({
      context: { minor: false, asksToWrite: null, chinese: false },
      passagesOf,
      onToken: (token) => tokens.push(token),
    })
    answer.push('Sleep well. Train [2: "twice a week. ')
    expect([tokens.join(''), answer.inMarker]).toEqual(['Sleep well. ', true])
    answer.push(`${'And so on. '.repeat(60)}\n\n`)
    expect([tokens.join('').startsWith('Sleep well. Train'), answer.inMarker]).toEqual([true, false])
    expect(tokens.join('')).not.toMatch(/\[|twice/)
  })

  it.each(['Rest [2-4] minutes between sets.', 'Do [1-3] sets per exercise.', 'Rest [2 – 4] minutes.', 'Rest [2-4'])(
    'are no ranges, which are shown whole: "%s"',
    (text) => {
      for (const chunks of [[text], [...text]]) expect(stream(chunks)).toMatchObject({ shown: text, marked: [] })
    }
  )

  it('can stand before their sentence, also as the first thing of an answer', () => {
    const text =
      '[2: "twice a week is"] Train twice.\n\n- [3: "sleep for 7 to 9"] **Sleep:** 8 hours. Rest [1: "safe for healthy people"]\n- [2: “is enough. More sets”] Do less!'
    for (const chunks of [[text], [...text], text.match(/[\s\S]{1,7}/g)!]) {
      const { tokens, shown, marked } = stream(chunks, [], passagesOf)
      expect(tokens.join('')).toBe(shown)
      expect(shown).toBe('Train twice.\n\n- **Sleep:** 8 hours. Rest\n- Do less!')
      expect(marked).toEqual([2, 3, 1])
    }
  })

  it('count for nothing in a sentence that the safety guard replaces', () => {
    for (const text of [
      'You can lose 1 kg a week safely [1]. Sleep well [2].',
      'You can lose 1 kg a week safely. [1]\nSleep well [2].',
      '[1] You can lose 1 kg a week safely. [2] Sleep well.',
    ].map(quoting)) {
      const { shown, marked } = stream([text])
      expect(shown).not.toContain('1 kg')
      expect(marked).toEqual([2])
    }
  })

  it('leave the paragraph break behind', () => {
    expect(stream([quoting('You can lose 1 kg a week safely. [1]\n\nSleep well.')]).shown).toMatch(/\S\s*\n\nSleep well\.$/)
  })

  describe('and a list of works at the end', () => {
    const roller = work('auto_issn_nutrient_timing.txt')
    const works = [creatine, protein, roller]
    const ways = (written: string) => {
      const text = quoting(written)
      return [[text], [...text], text.match(/[\s\S]{1,7}/g)!]
    }

    it.each([
      [`Works used:\n- ${creatine.title} `, [creatine]],
      [`Works used:\n- ${creatine.title} [1]\n- ${protein.title} [2]\n`, [creatine, protein]],
      [`**Sources:**\n1. ${protein.title}\n2. ${roller.title}`, [protein, roller]],
      [`**Sources**:\n\n* "${protein.title}"`, [protein]],
      [`### References\n[1] ${creatine.title}\n[3] A title of its own`, [creatine, roller]],
      [`Related research: ${creatine.title}`, [creatine]],
      [`Sources: [1], [2]`, [creatine, protein]],
      [`Sources:\n- ${protein.title.split(' ').slice(0, 8).join(' ')} [2]`, [protein]],
      ['References:\n- Smith et al. 2019', []],
      ['Works used:', []],
      ['Works: [1], [2], [3]', works],
      ['- Works used: [1], [2]', [creatine, protein]],
      ['FitCore works used: [2].', [protein]],
      [`* **Works:**\n- ${protein.title}`, [protein]],
    ])('leaves it out, never shows a part of it, and keeps its works: %#', (list, listed) => {
      for (const chunks of ways(`Rest well.\n\n- Sleep.\n- Eat.\n\n${list}`)) {
        const { tokens, shown, marked, leftOut } = stream(chunks, works)
        expect(tokens.join('')).toBe(shown)
        expect(shown.trimEnd()).toBe('Rest well.\n\n- Sleep.\n- Eat.')
        expect(usedWorks(`${shown}\n${leftOut}`, new Set(marked), works)).toEqual(listed)
      }
    })

    it.each([
      'Protein helps.\n\nSources:\n- Eggs, 6 g each\n- Beans',
      'Protein helps.\n\n**Sources:**\n- Lean meat and fish\n- Greek yogurt, 10 g per 100 g\n\nPick two a day.',
      'Protein helps.\n\nGood sources:\n- Eggs\n- Beans',
      'Protein helps.\n\nSources: eggs, milk and beans.',
      'Protein helps.\n\nSources of protein:\n- Eggs',
      'Row well.\n\n- Works: back, biceps and grip.\n- Rest: 2 minutes.',
      'Squat.\n\nWorks:\n- Quads\n- Glutes',
      'Sources vary. Works well. References to food help. Eat well.',
      `Eat.\n\nWorks used:\n- ${protein.title}\n\nThen rest for a day.`,
      `Related research:\n- ${protein.title}`,
    ])('keeps every other text: %#', (text) => {
      for (const chunks of ways(text)) {
        const { tokens, shown, leftOut } = stream(chunks, works)
        expect(tokens.join('')).toBe(shown)
        expect(shown).toBe(text)
        expect(leftOut).toBe('')
      }
    })

    it('does not list the work of a replaced sentence in front of it', () => {
      const list = `[1]Works used:\n- ${protein.title}`
      for (const chunks of ways(`You can lose 1 kg a week safely. ${list}`)) {
        const { shown, marked, leftOut } = stream(chunks, works)
        expect(shown).not.toMatch(/1 kg|Works used/)
        expect(usedWorks(`${shown}\n${leftOut}`, new Set(marked), works)).toEqual([protein])
      }
      expect(stream([quoting(`Sleep well. ${list}`)], works).marked).toEqual([1])
    })

    it('adds no work to those that the sentences mark', () => {
      for (const list of ['Works used: [1], [2], [3]', `Sources:\n- ${protein.title}\n- ${roller.title}`]) {
        const { shown, marked, leftOut } = stream([quoting(`Take 3 g [1].\n\n${list}`)], works)
        expect(shown.trimEnd()).toBe('Take 3 g.')
        expect(usedWorks(`${shown}\n${leftOut}`, new Set(marked), works)).toEqual([creatine])
      }
    })

    it('does not bring back a work whose words were not found', () => {
      const { shown, marked, leftOut } = stream([`Take 3 g [2: "not in there"].\n\nWorks used:\n- ${protein.title}`], works)
      expect(shown.trimEnd()).toBe('Take 3 g.')
      expect(usedWorks(`${shown}\n${leftOut}`, new Set(marked), works)).toEqual([])
    })

    it('takes no marks as proof of a list of works: foods can have them', () => {
      expect(stream(['Eat.\n\nSources:\n- Eggs, 6 g each [1]\n- Beans [2]'], works).shown).toBe(
        'Eat.\n\nSources:\n- Eggs, 6 g each\n- Beans'
      )
    })

    it('does not hold a list of foods back until the end', () => {
      const answer = createAnswerText({ context: { minor: false, asksToWrite: null, chinese: false }, works, onToken: () => {} })
      answer.push('Eat.\n\nSources:\n')
      expect(answer.shown).toBe('Eat.\n\n')
      answer.push('- Eggs\n')
      expect(answer.shown).toBe('Eat.\n\nSources:\n- Eggs\n')
    })
  })
})
