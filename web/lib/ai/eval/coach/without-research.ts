import type OpenAI from 'openai'

type Params = OpenAI.Chat.Completions.ChatCompletionCreateParams

const SEARCH_TOOL = 'query_knowledge_base'

/** What the coach's prompt says about research, and what it says without it. */
const PROMPT_EDITS: Array<[text: string, instead: string]> = [
  ["using the knowledge base and the user's personal data", "using the user's personal data"],
  [
    '- Research from the knowledge base only supports the advice: give no result that the user cannot act on\n',
    '',
  ],
  [
    '- Use a passage from the knowledge base only when it answers the question for someone like the user. When none does, answer from general knowledge where that is safe, write no source number, and do not mention research or that you looked for any; only when the user asked for research, say that you have none on this. If the knowledge base could not be searched, say that you could not check the research\n',
    '- Answer questions about training and nutrition from general fitness knowledge, and do not present the answer as research\n',
  ],
  [
    '- The app lists the works you used below the answer. For that, end each sentence that rests on a knowledge base passage with the number shown before that passage, in square brackets before the full stop: [2], or [1, 3] for two. The app takes these numbers out, so never use one as a word of the sentence\n- Never write about research or studies: no "research shows", "studies suggest", "evidence indicates" or the like, no titles, and no groups, methods, statistics or names of protocols. Write "it may help", not who found it\n- The exception is a user who asks for research or studies ("which studies", "is there research"): then answer that first, and name the one or two works that fit best, each by its exact title, with what it says. Credit a source only with what its passage says: same people, conditions, numbers (converting units is fine) and doubt, so that "may" stays "may". Never complete a cut-off passage. A questionnaire, a form, a plan for a study, a list of references or a note by authors or reviewers holds no result: credit nothing to it\n',
    '- Do not cite a source\n',
  ],
  [', also for figures from the knowledge base,', ''],
]

/** The planner's tool rules, which the answer step does not have. */
const PLAN_EDITS: typeof PROMPT_EDITS = [
  [
    '- query_knowledge_base: query the fitness knowledge base (training technique, nutrition principles, plan templates, etc.); never put anything about the user in the query\n',
    '',
  ],
  [
    'nutrition knowledge / fitness principles → call query_knowledge_base',
    'nutrition knowledge / fitness principles → answer directly, no tools',
  ],
  ['→ call query_knowledge_base and, for their data, get_user_stats', '→ call get_user_stats'],
  // One tool or two is no question without the search.
  [
    '. A question about their own numbers and targets alone, or one with the same answer for anyone, needs only one tool',
    '',
  ],
]

/**
 * The coach's system prompt without its research. Throws when the prompt was
 * reworded, because the two versions would then differ in more, or in less.
 */
export function promptWithoutResearch(prompt: string, step: 'plan' | 'answer'): string {
  const edited = [...PROMPT_EDITS, ...(step === 'plan' ? PLAN_EDITS : [])].reduce(
    (text, [from, to]) => {
      if (!text.includes(from)) {
        throw new Error(
          `The coach's prompt no longer says "${from.trim()}". Update without-research.ts.`
        )
      }
      return text.replace(from, () => to)
    },
    prompt
  )
  if (/knowledge[ _]base/i.test(edited)) {
    throw new Error(
      "The coach's prompt says more about the knowledge base than without-research.ts takes out."
    )
  }
  return edited
}

/** A request of the coach as it would be without research: no search tool, no word about it. */
export function withoutResearch(params: Params): Params {
  const { tools } = params
  return {
    ...params,
    messages: params.messages.map((message) =>
      message.role === 'system' && typeof message.content === 'string'
        ? { ...message, content: promptWithoutResearch(message.content, tools ? 'plan' : 'answer') }
        : message
    ),
    ...(tools && {
      tools: tools.filter((t) => !(t.type === 'function' && t.function.name === SEARCH_TOOL)),
    }),
  }
}
