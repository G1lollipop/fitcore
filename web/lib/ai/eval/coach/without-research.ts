import type OpenAI from 'openai'

type Params = OpenAI.Chat.Completions.ChatCompletionCreateParams

const SEARCH_TOOL = 'query_knowledge_base'

/** What the coach's prompt says about research, and what it says without it. */
const PROMPT_EDITS: Array<[text: string, instead: string]> = [
  ["using the knowledge base and the user's personal data", "using the user's personal data"],
  [
    '- Research from the knowledge base only supports the advice, and comes after it in a sentence or two. No study language (groups, methods, statistics, names of protocols), no list of studies or protocols, no result the user cannot act on\n',
    '',
  ],
  [
    '- Use a passage from the knowledge base only when it answers the question for someone like the user. When none does, answer from general knowledge where that is safe, name no source, and do not mention research or that you looked for any; only when the user asked for research, say that you have none on this. If the knowledge base could not be searched, say that you could not check the research\n',
    '- Answer questions about training and nutrition from general fitness knowledge, and do not present the answer as research\n',
  ],
  [
    '- Name each knowledge base source you used once, by its exact title in quotation marks, not translated. Credit a source only with what its passage says (same people, conditions and numbers; converting units is fine), never complete a cut-off passage, and give anything else without a source. A questionnaire, a form, a plan for a study, a list of references or a note by authors or reviewers holds no result: credit nothing to it\n',
    '- Do not cite a source\n',
  ],
  [', also for figures from the knowledge base,', ''],
]

/** The planner's tool rules, which the answer step does not have. */
const PLAN_EDITS: typeof PROMPT_EDITS = [
  [
    '- query_knowledge_base: query the fitness knowledge base (training technique, nutrition principles, plan templates, etc.) with an optional k parameter for retrieval count (3=simple fact, 5=general, 8=complex); never put anything about the user in the query\n',
    '',
  ],
  [
    'nutrition knowledge / fitness principles → call query_knowledge_base',
    'nutrition knowledge / fitness principles → answer directly, no tools',
  ],
  ['→ call both query_knowledge_base and get_user_stats', '→ call get_user_stats'],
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
