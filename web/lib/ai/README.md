# `web/lib/ai/` — Production AI modules & evaluation boundary

Production server-side AI modules for FitCore's web app live directly in this directory. Offline evaluation harnesses live in `web/lib/ai/eval/` and are kept separate from runtime imports. Web CI still type-checks evaluation source files; only the Vitest step excludes `lib/ai/eval/__tests__/quick-log-scoring.test.ts` because it reads the combined frozen cases file.

## Production modules

| Module | Responsibility |
| --- | --- |
| `model.ts` | Pure Gemini model fallback ordering, timeout limits, error classification, and sampling compatibility helpers (no SDK client created). |
| `openai-compatible-client.ts` | Shared OpenAI SDK client pointed at Gemini's OpenAI-compatible endpoint (`GOOGLE_AI_STUDIO_API_KEY` by default; `OPENAI_API_KEY` / `OPENAI_BASE_URL` override when set). Server-only. *(A temporary re-export remains at `web/lib/openaiClient.ts` until `eval/eval-quick-log.ts` updates its relative import.)* |
| `chat-completion.ts` | `createChatCompletion` and `streamChatCompletion` wrappers applying fallback order, attempt/total timeouts, and pre-text-only streaming failover. |
| `gemini-client.ts` | Native `@google/generative-ai` client for meal-photo vision JSON (`generateVisionJson`) with the same fallback contract. Server-only. |
| `quick-log-parser.ts` | Pure natural-language splitting, validation of Gemini's nutrition estimates, and normalization shared by `app/actions/quickLog.ts` and offline evaluation. |
| `agent.ts` | Read-only streaming coach agent (`runAgent`) combining tool planning, knowledge-base retrieval, personal-context reads, and cited answers. |
| `agent-tools.ts` | Tool definitions (`query_knowledge_base`, `get_user_stats`) and system prompt shared by `runAgent` and offline evaluation. |
| `safety-prompt.ts` | Safety sections of the coach, plan and onboarding prompts. Hand checks: [`docs/coach-safety-checks.md`](../../../docs/coach-safety-checks.md). |
| `coach-limits.ts` | Longest coach question and most research text per answer. Browser-safe. |
| `plan-step.ts` | Coach Step 1 planning-only LLM call (tool selection without execution). |
| `rag-client.ts` | Research search for the coach, 8 s timeout. Embeds the query with Gemini and searches the shipped index; `RESEARCH_BACKEND=service` calls the FastAPI RAG service's `/v1/retrieve` instead (`RAG_SERVICE_URL`, optional `RAG_API_KEY` header). Sends only the query. |
| `research-index.ts`, `retrieval-k.ts` | Loads `web/research-index/` once per server instance and ranks passages by vectors and BM25 ([details](../../../docs/research-index.md)). |
| `user-context.ts` | Server-side Supabase reader assembling a user's daily intake, targets, and logs for coach context, and naming the reads that failed. Server-only. |
| `conversation-title.ts` | Names a saved coach conversation from the user's first meaningful message, on every read (nothing stored, no model call). |
| `conversation-id.ts` | Browser-safe conversation ID generation and `localStorage` key helpers for coach threads. |
| `markdown.ts` | Safe, HTML-free Markdown AST parser for rendering coach replies without markup injection. |
| `types.ts` | Shared TypeScript types for coach messages, agent modes, citations, and user context payloads. |

## Contracts and boundaries

- **One system message:** Put all system text in one message at the start of a request. Google's OpenAI-compatible endpoint keeps only the last system message and drops the others silently; `chat-completion.ts` refuses a request with a second one.
- **Fallback order:** Do not call `openai.chat.completions.create` or the Gemini SDK with a single model directly. Use `createChatCompletion`, `streamChatCompletion`, or `generateVisionJson` so model order and timeout guards stay centralized in `model.ts`.
- **Server-only credentials:** `openai-compatible-client.ts`, `gemini-client.ts`, `rag-client.ts`, and `user-context.ts` must never be imported from Client Components.
- **Evaluation isolation:** `web/lib/ai/eval/` holds offline evaluation tooling and frozen cases. `.github/workflows/web-ci.yml` still type-checks evaluation source files; its Vitest step excludes `lib/ai/eval/__tests__/quick-log-scoring.test.ts` because it reads the combined frozen cases file before split filtering. See [`docs/evaluation.md`](../../../docs/evaluation.md) for evidence boundaries.
