/**
 * Temporary compatibility re-export for `web/lib/ai/eval/eval-quick-log.ts`,
 * which still imports `../../openaiClient`. Application code and tests import
 * `@/lib/ai/openai-compatible-client` directly.
 *
 * Remove this file once `eval-quick-log.ts` is updated to import
 * `../openai-compatible-client`.
 */
export { openai } from './ai/openai-compatible-client'
