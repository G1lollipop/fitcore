# `web/lib/ai/` — Production AI modules & evaluation boundary

Production server-side AI modules for FitCore's web app live directly in this directory. Offline evaluation harnesses live in `web/lib/ai/eval/` and are kept separate from runtime imports. Web CI still type-checks evaluation source files; only the Vitest step excludes `lib/ai/eval/__tests__/quick-log-scoring.test.ts` because it reads the combined frozen cases file.

## Production modules

| Module | Responsibility |
| --- | --- |
| `model.ts` | Pure Gemini model fallback ordering, timeout limits, error classification, and sampling compatibility helpers (no SDK client created). |
| `model-json.ts` | Reads a model's JSON reply, also from a code fence, with only the end of one after it, or in a list of one. Pure. |
| `openai-compatible-client.ts` | Shared OpenAI SDK client pointed at Gemini's OpenAI-compatible endpoint (`GOOGLE_AI_STUDIO_API_KEY` by default; `OPENAI_API_KEY` / `OPENAI_BASE_URL` override when set). Server-only. *(A temporary re-export remains at `web/lib/openaiClient.ts` until `eval/eval-quick-log.ts` updates its relative import.)* |
| `chat-completion.ts` | `createChatCompletion` and `streamChatCompletion` wrappers applying fallback order, attempt/total timeouts, and pre-text-only streaming failover. |
| `gemini-client.ts` | Native `@google/generative-ai` client for meal-photo vision JSON (`generateVisionJson`) with the same fallback contract. Server-only. |
| `quick-log-parser.ts` | Pure natural-language splitting, validation of Gemini's nutrition estimates, and normalization shared by `app/actions/quickLog.ts` and offline evaluation. |
| `agent.ts` | Read-only streaming coach agent (`runAgent`) combining tool planning, knowledge-base retrieval, personal-context reads, and cited answers. |
| `agent-tools.ts` | Tool definitions (`query_knowledge_base`, `get_user_stats`, `get_training_history`) and system prompt shared by `runAgent` and offline evaluation. |
| `safety-prompt.ts` | Safety sections of the coach, plan and onboarding prompts. Hand checks: [`docs/coach-safety-checks.md`](../../../docs/coach-safety-checks.md). |
| `coach-guard.ts` | Splits an answer into sentences and finds a false claim to have saved or changed data, in English and Chinese. Pure. |
| `coach-safety-guard.ts` | A net for the plainest cases below the prompt, in English and Chinese: the fixed first sentence in a clear emergency, who is under 18, and the check of each sentence of an answer. Pure. |
| `answer-info.ts` | What is stored with an answer for the page (label, works, failed search), and the check when it is read back. |
| `answer-text.ts` | The answer on its way to the user: whole, checked sentences only. Tells whether a reply without a finish reason is whole. |
| `visible-text.ts` | Whether a reply shows anything. One of only spaces or invisible characters counts as empty. |
| `coach-limits.ts` | Longest coach question and most research text per answer. Browser-safe. |
| `coach-turn.ts` | The one clock of a coach turn: ends it when the first word is late, the turn is too long or the user stops. |
| `plan-step.ts` | Coach Step 1 planning-only LLM call (tool selection without execution). |
| `cited-sources.ts` | The `[n]` markers the model writes for the app: which works an answer used (only those are listed), and taking every marker out before the user sees it. |
| `rag-client.ts` | Research search for the coach, 8 s timeout. Embeds the query with Gemini and searches the shipped index; `RESEARCH_BACKEND=service` calls the FastAPI RAG service's `/v1/retrieve` instead (`RAG_SERVICE_URL`, optional `RAG_API_KEY` header). Sends only the query. |
| `research-index.ts`, `retrieval-k.ts` | Loads `web/research-index/` once per server instance and ranks passages by vectors and BM25 ([details](../../../docs/research-index.md)). |
| `user-context.ts` | Server-side Supabase reader of the user's settings, active plan and last seven days for the coach, naming the parts that failed. Server-only. |
| `training-history.ts` | Server-side read of the user's own workouts with their sets, run only when the model asks for training history. Server-only. |
| `coach-context.ts` | Pure wording of that data for the model: the short block in every request, and the results of the two personal tools. Converts to the user's units and puts typed names in quotation marks. |
| `conversation-title.ts` | Names a saved coach conversation from the user's first meaningful message, on every read (nothing stored, no model call). |
| `conversation-id.ts` | Browser-safe conversation ID generation and `localStorage` key helpers for coach threads. |
| `markdown.ts` | Safe, HTML-free Markdown AST parser for rendering coach replies without markup injection. |
| `answer-figures.ts` | Finds the numbers in an answer, so that the page can show them as figures. Adds nothing of its own. Pure. |
| `types.ts` | Shared TypeScript types for coach messages, agent modes, citations, and user context payloads. |

## Contracts and boundaries

- **One system message:** Put all system text in one message at the start of a request. Google's OpenAI-compatible endpoint keeps only the last system message and drops the others silently; `chat-completion.ts` refuses a request with a second one.
- **Fallback order:** Do not call `openai.chat.completions.create` or the Gemini SDK with a single model directly. Use `createChatCompletion`, `streamChatCompletion`, or `generateVisionJson` so model order and timeout guards stay centralized in `model.ts`. Only Quick Log and new meal photos may use the last resort there (`LAST_RESORT_MODEL`). The order and the time limits are in [Model fallback](../../../DEVELOPMENT.md#model-fallback).
- **Server-only credentials:** `openai-compatible-client.ts`, `gemini-client.ts`, `rag-client.ts`, `training-history.ts`, and `user-context.ts` must never be imported from Client Components.
- **Evaluation isolation:** `web/lib/ai/eval/` holds offline evaluation tooling and frozen cases. `.github/workflows/web-ci.yml` still type-checks evaluation source files; its Vitest step excludes `lib/ai/eval/__tests__/quick-log-scoring.test.ts` because it reads the combined frozen cases file before split filtering. See [`docs/evaluation.md`](../../../docs/evaluation.md) for evidence boundaries.
