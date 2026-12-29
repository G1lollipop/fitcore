/** Answers in place of Gemini, to rehearse a comparison from end to end. */
import type { createCoach } from './turn'

type Send = NonNullable<Parameters<typeof createCoach>[0]['send']>

/**
 * Repeats the start of some passages with their numbers. The 5th request of all is refused for
 * overload, the 12th is cut off and the 23rd stays empty, so that those ways are rehearsed too.
 */
export function standIn(before: number): Send {
  let sent = before
  return async (params) => {
    sent++
    if (sent === 5) throw Object.assign(new Error('503 overloaded'), { status: 503 })
    const read = params.messages
      .map((m) => (m.role === 'tool' && typeof m.content === 'string' ? m.content : ''))
      .join('\n')
    const found = [...read.matchAll(/^\[(\d+)\] "[^\n]*"\n([^\n]{20,120})/gm)]
    const said = found.slice(sent % 3, (sent % 3) + 1 + (sent % 2))
    const content =
      sent === 23
        ? ''
        : `A stand-in, no model. ${said.map(([, n, text]) => `It says ${text!.replace(/[.\[\]]/g, ' ').trim()} [${n}].`).join(' ')}`
    const chars = params.messages.reduce((n, m) => n + String(m.content ?? '').length, 0)
    const usage = { prompt_tokens: chars, completion_tokens: 9, total_tokens: chars + 9 }
    const chunk = {
      id: 'stand-in',
      object: 'chat.completion.chunk',
      created: 0,
      model: params.model,
    }
    return (async function* () {
      yield { ...chunk, choices: [{ index: 0, delta: { content }, finish_reason: null }] }
      const finish_reason = sent === 12 ? 'length' : 'stop'
      yield { ...chunk, usage, choices: [{ index: 0, delta: {}, finish_reason }] }
    })()
  }
}
