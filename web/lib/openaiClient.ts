/**
 * Temporary compatibility re-export kept so `web/lib/ai/eval/eval-quick-log.ts`
 * (outside the permitted rename scope in this round) continues to resolve
 * `../../openaiClient`. All permitted callers import
 * `@/lib/ai/openai-compatible-client` directly.
 *
 * Remove this file once `eval-quick-log.ts` is updated to import
 * `../openai-compatible-client`.
 */
export { openai } from './ai/openai-compatible-client'
