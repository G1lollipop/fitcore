/**
 * Which models the Google text and vision calls use, in what order, and when
 * a call moves from one model to the next.
 *
 * Pure configuration and control flow: no SDK client is created here, so this
 * module can be imported anywhere on the server (and in tests) without
 * credentials.
 */

/**
 * Gemini generation models, in the order they are tried. The first is the
 * default; the next one is used only when the current one cannot answer right
 * now (see {@link failoverReason}).
 */
export const GEMINI_GENERATION_MODELS = [
  // Default: the free tier gives it far more requests per day (500) than the
  // last three (20 each), which are kept as fallbacks.
  "gemini-3.5-flash-lite",
  // Has 500 a day of its own; see SECOND_FLASH_LITE.
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
] as const

/**
 * Usually quick, but often overloaded, and sometimes slow to say so. It never
 * takes the time of the model behind it ({@link attemptTimeout}). Google lists it
 * until at least 7 May 2027.
 */
const SECOND_FLASH_LITE = "gemini-3.1-flash-lite"

/**
 * Asked after every Gemini model, and only for Quick Log text and new meal
 * photos ({@link QUICK_LOG_MODELS}, {@link MEAL_PHOTO_MODELS}). It is often
 * overloaded, so a 503 gets one more try. It needs minimal thinking: with more,
 * its thoughts come in front of the JSON.
 */
export const LAST_RESORT_MODEL = "gemma-4-26b-a4b-it"

/** Whether a reply names this model: Google may add "models/" before it, or a version after it. */
export function isModel(answeredBy: string, model: string): boolean {
  const name = answeredBy.slice(answeredBy.lastIndexOf("/") + 1)
  return name === model || name.startsWith(`${model}-`)
}

/**
 * Former defaults. Environments still carry them from when the example env
 * files spelled the default out (`AI_CHAT_MODEL=gemini-2.5-flash`), so a value
 * from this list means "nobody chose a model", not "use this model" — it must
 * not pin the app to a retired default.
 */
const SUPERSEDED_GEMINI_MODELS = new Set(["gemini-2.5-flash"])

export const GOOGLE_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"

/**
 * How long one model gets to answer (or, when streaming, to start showing
 * text) before the next model is tried. The last model in the order gets what
 * is left of {@link AI_TOTAL_TIMEOUT_MS} instead.
 */
export const AI_ATTEMPT_TIMEOUT_MS = 30_000
/** How long a call may spend across all models before it gives up. */
export const AI_TOTAL_TIMEOUT_MS = 75_000
/** No model is started with less than this share of an attempt's time left. */
const MIN_ATTEMPT_FRACTION = 0.1

const bareModelName = (name: string) => name.trim().replace(/^models\//i, "").toLowerCase()

/** True when the base URL is Google's OpenAI-compatible Gemini endpoint. */
export function isGoogleGenerativeEndpoint(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === "generativelanguage.googleapis.com"
  } catch {
    return false
  }
}

/** True for a model setting that should be treated as not set at all. */
export function isSupersededModel(configured: string | undefined | null): boolean {
  return SUPERSEDED_GEMINI_MODELS.has(bareModelName(configured ?? ""))
}

/**
 * The ordered list of models to try for one kind of call.
 *
 * On Google's endpoint:
 * - nothing configured, or a superseded default → the standard order;
 * - anything else → that model first, then the rest of the standard order.
 *
 * On any other OpenAI-compatible provider the configured model is used on its
 * own: the Gemini names mean nothing there, so there is nothing to fall back to.
 */
export function resolveModelChain(
  configured: string | undefined | null,
  options: { googleEndpoint?: boolean } = {}
): string[] {
  const name = (configured ?? "").trim()
  if (options.googleEndpoint === false) return [name || GEMINI_GENERATION_MODELS[0]]
  if (!name || isSupersededModel(name)) return [...GEMINI_GENERATION_MODELS]

  const bare = bareModelName(name)
  const standard = GEMINI_GENERATION_MODELS.find((model) => model === bare)
  const first = standard ?? name
  return [first, ...GEMINI_GENERATION_MODELS.filter((model) => model !== first)]
}

// ── When to move to the next model ───────────────────────────────────────────

/** A model did not answer within the time one attempt is given. */
export class AttemptTimeoutError extends Error {
  constructor(
    readonly model: string,
    readonly timeoutMs: number
  ) {
    super(`${model} did not answer within ${Math.round(timeoutMs / 100) / 10}s`)
    this.name = "AttemptTimeoutError"
  }
}

export type FailoverReason = "quota" | "unavailable" | "timeout"

function errorText(error: object): string {
  const e = error as Record<string, unknown>
  const details: string[] = []
  // The status name can sit in the message, the code, or the parsed error body
  // (OpenAI SDK: `error`; Google SDK: `errorDetails`).
  for (const key of ["message", "code", "statusText", "error", "errorDetails", "body"]) {
    const value = e[key]
    if (value === undefined || value === null) continue
    try {
      details.push(typeof value === "string" ? value : JSON.stringify(value))
    } catch {
      // Unserialisable detail: ignore it.
    }
  }
  return details.join(" ")
}

/**
 * Why a failed attempt should be followed by the next model — or `null` when
 * it should not, and the error must be reported as it is.
 *
 * - `quota`: HTTP 429, or Google's `RESOURCE_EXHAUSTED`.
 * - `unavailable`: HTTP 503, or Google's `UNAVAILABLE` (model overloaded).
 * - `timeout`: the attempt ran out of time — our own per-attempt limit, the
 *   SDK's request timeout, or HTTP 504 / `DEADLINE_EXCEEDED` from Google.
 *
 * Everything else is final: invalid requests (400), authentication and
 * permission errors (401 / 403), other server errors, network failures, and a
 * request the caller cancelled. Another model would not fix those, or must not
 * be tried.
 *
 * When the error carries an HTTP status, the status alone decides. The status
 * names are only looked for (as whole, upper-case words) when there is none —
 * for instance an error delivered part-way through a stream — so an ordinary
 * message that happens to say "unavailable" is never mistaken for one.
 */
export function failoverReason(error: unknown): FailoverReason | null {
  if (error instanceof AttemptTimeoutError) return "timeout"
  if (typeof error === "string") return reasonFromText(error)
  if (!error || typeof error !== "object") return null

  const e = error as Record<string, unknown>
  const response = e.response as Record<string, unknown> | undefined
  const status = [e.status, e.statusCode, response?.status].find((s) => typeof s === "number")
  if (status !== undefined) {
    if (status === 429) return "quota"
    if (status === 503) return "unavailable"
    if (status === 504) return "timeout"
    return null
  }

  // The OpenAI SDK's own request timeout.
  if (e.name === "APIConnectionTimeoutError") return "timeout"
  // A cancelled request has no status either; it is never a reason to go on.
  if (e.name === "AbortError" || e.name === "APIUserAbortError") return null
  return reasonFromText(errorText(error))
}

/**
 * True when a model could not answer right now: every one of them out of quota,
 * unavailable, too slow or out of reach. The same request is worth another try later.
 */
export function isTransientAiFailure(error: unknown): boolean {
  if (failoverReason(error) !== null) return true
  if (!(error instanceof Error)) return false
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true
  return /fetch failed|^Connection error/.test(error.message)
}

/**
 * True when the provider was out of quota or unavailable: the only failure after which a
 * guest gets the AI action back. A timeout is not one, because a guest could cause it on
 * purpose with a request that takes long to answer. So {@link withModelFallback} and
 * `streamChatCompletion` report a timeout if any of the models had one.
 */
export function isProviderOut(error: unknown): boolean {
  const reason = failoverReason(error)
  return reason === "quota" || reason === "unavailable"
}

function reasonFromText(text: string): FailoverReason | null {
  if (/\bRESOURCE_EXHAUSTED\b/.test(text)) return "quota"
  if (/\bUNAVAILABLE\b/.test(text)) return "unavailable"
  if (/\bDEADLINE_EXCEEDED\b/.test(text)) return "timeout"
  return null
}

export interface FallbackOptions {
  /** Time one model gets to answer. Default {@link AI_ATTEMPT_TIMEOUT_MS}. */
  attemptTimeoutMs?: number
  /** Time the whole call may take across all models. Default {@link AI_TOTAL_TIMEOUT_MS}. */
  totalTimeoutMs?: number
  /** The caller's cancellation signal. Once aborted, no further model is tried. */
  signal?: AbortSignal
}

export interface AttemptContext {
  /** Aborted when this attempt times out or the caller cancels; pass it to the SDK. */
  signal: AbortSignal
  /** The time this attempt has, already capped by what is left of the total. */
  timeoutMs: number
}

/**
 * What is left of the total time for the next attempt, or `null` when none is.
 *
 * The per-attempt limit exists to move on to the next model. The last model
 * has no next one, so it gets everything that is left of the total instead:
 * cutting it off at the attempt limit would only turn a slow answer into a
 * certain failure (seen in practice with an overloaded fallback model that
 * answered in 35–50s while the earlier models were out of quota).
 */
export function nextAttemptTimeout(
  startedAt: number,
  options: FallbackOptions = {},
  isLastModel = false
): number | null {
  const attempt = options.attemptTimeoutMs ?? AI_ATTEMPT_TIMEOUT_MS
  const total = options.totalTimeoutMs ?? AI_TOTAL_TIMEOUT_MS
  const remaining = total - (Date.now() - startedAt)
  // A sliver of time is not an attempt: starting a model that is certain to be
  // cut off only adds a pointless request.
  if (remaining < attempt * MIN_ATTEMPT_FRACTION) return null
  return isLastModel ? remaining : Math.min(attempt, remaining)
}

/**
 * {@link nextAttemptTimeout} for the model at `index`. {@link SECOND_FLASH_LITE}
 * gets only what leaves the next model a whole attempt, wherever it stands in the
 * list; 0 means that this is nothing, and that it is passed over.
 */
export function attemptTimeout(
  models: readonly string[],
  index: number,
  startedAt: number,
  options: FallbackOptions = {}
): number | null {
  const isLast = index === models.length - 1
  const limit = nextAttemptTimeout(startedAt, options, isLast)
  if (limit === null || isLast || models[index] !== SECOND_FLASH_LITE) return limit
  const attempt = options.attemptTimeoutMs ?? AI_ATTEMPT_TIMEOUT_MS
  const total = options.totalTimeoutMs ?? AI_TOTAL_TIMEOUT_MS
  const spare = total - (Date.now() - startedAt) - attempt
  if (spare >= attempt * MIN_ATTEMPT_FRACTION) return Math.min(limit, spare)
  console.warn(`[ai] no time for ${models[index]}; trying ${models[index + 1]}`)
  return 0
}

/** The error a cancelled call ends with: the caller's own reason when it gave one. */
export function cancellationError(signal: AbortSignal): unknown {
  return signal.reason instanceof Error
    ? signal.reason
    : Object.assign(new Error("The request was cancelled"), { name: "AbortError" })
}

/**
 * Run `attempt` against each model in order.
 *
 * The next model is tried only when the current one is out of quota, is
 * unavailable, or does not answer within its time ({@link failoverReason}).
 * Any other error is thrown as it is. When every model fails over, the last
 * model's error is thrown, or the last timeout if there was one
 * ({@link isProviderOut}). The time limit is enforced here, so a model that never answers is abandoned on time
 * whatever the SDK does; the SDK should be given `context.signal` so that the
 * abandoned request is actually cancelled, and must not retry on its own —
 * that would only delay the move to the next model.
 *
 * The whole call is bounded: no attempt starts once `totalTimeoutMs` has
 * passed, and each attempt gets at most what is left of it.
 */
export async function withModelFallback<T>(
  models: readonly string[],
  attempt: (model: string, context: AttemptContext) => Promise<T>,
  options: FallbackOptions = {}
): Promise<T> {
  if (models.length === 0) throw new Error("No model configured")
  const startedAt = Date.now()
  const userSignal = options.signal
  let retried = false
  let geminiError: unknown
  let timeout: unknown

  for (let i = 0; ; i++) {
    const model = models[i]
    if (userSignal?.aborted) throw cancellationError(userSignal)
    let timeoutMs = attemptTimeout(models, i, startedAt, options)
    // Only reachable after a failed attempt used up the rest of the time.
    if (timeoutMs === null) throw new AttemptTimeoutError(models[i - 1] ?? model, 0)
    if (timeoutMs === 0) continue
    if (models[i + 1] === LAST_RESORT_MODEL) {
      // The last Gemini model may still be slow: it leaves one attempt's time for the last resort.
      const total = options.totalTimeoutMs ?? AI_TOTAL_TIMEOUT_MS
      const attemptMs = options.attemptTimeoutMs ?? AI_ATTEMPT_TIMEOUT_MS
      timeoutMs = Math.max(timeoutMs, total - (Date.now() - startedAt) - attemptMs)
    }

    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let onCancel: (() => void) | undefined
    try {
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new AttemptTimeoutError(model, timeoutMs)
          reject(error)
          controller.abort(error)
        }, timeoutMs)
      })
      const cancelled = new Promise<never>((_, reject) => {
        if (!userSignal) return
        onCancel = () => {
          const error = cancellationError(userSignal)
          reject(error)
          controller.abort(error)
        }
        userSignal.addEventListener("abort", onCancel, { once: true })
      })
      return await Promise.race([
        attempt(model, { signal: controller.signal, timeoutMs }),
        timedOut,
        cancelled,
      ])
    } catch (error) {
      if (userSignal?.aborted) throw cancellationError(userSignal)
      const reason = failoverReason(error)
      if (reason === "timeout") timeout = error
      const again = model === LAST_RESORT_MODEL && reason === "unavailable" && !retried
      if (model === LAST_RESORT_MODEL && !again && geminiError) {
        // The answer to the user stays the one from before the last resort was asked.
        console.warn(`[ai] ${model} could not help either:`, error)
        throw timeout ?? geminiError
      }
      if (reason === null) throw error
      // No model or no time left: report what stopped this one, or an earlier timeout.
      if ((i === models.length - 1 && !again) || nextAttemptTimeout(startedAt, options) === null) {
        throw timeout ?? error
      }
      if (again) {
        retried = true
        i--
      } else {
        geminiError = error
      }
      logFallback(model, models[i + 1], reason)
    } finally {
      clearTimeout(timer)
      if (onCancel) userSignal?.removeEventListener("abort", onCancel)
    }
  }
}

const REASON_TEXT: Record<FailoverReason, string> = {
  quota: "hit a quota or rate limit",
  unavailable: "is unavailable",
  timeout: "timed out",
}

export function logFallback(from: string, to: string, reason: FailoverReason): void {
  console.warn(`[ai] ${from} ${REASON_TEXT[reason]}; trying ${to}`)
}

const SAMPLING_PARAMETERS = ["temperature", "top_p", "frequency_penalty", "presence_penalty"] as const

/**
 * Drop the sampling parameters for the models that no longer take them.
 * Gemini 4 and 3.6+ run at fixed sampling settings: today they ignore
 * `temperature` / `top_p` (with a deprecation warning), and Google has said a
 * later release will reject them. The two Flash Lites are left on their defaults too,
 * so every model in the order gets the same request. Other models keep
 * whatever was passed.
 */
export function withoutUnsupportedSampling<P extends object>(model: string, params: P): P {
  const bare = bareModelName(model)
  if (!GEMINI_GENERATION_MODELS.some((name) => name === bare)) return params
  const copy = { ...params } as Record<string, unknown>
  for (const key of SAMPLING_PARAMETERS) delete copy[key]
  return copy as P
}

// ── Resolved configuration ───────────────────────────────────────────────────

/** Where the text calls go: Google unless another provider is configured. */
export const AI_BASE_URL = process.env.OPENAI_BASE_URL || GOOGLE_OPENAI_BASE_URL
export const AI_USES_GOOGLE = isGoogleGenerativeEndpoint(AI_BASE_URL)

const chatSetting = process.env.AI_CHAT_MODEL
// The fast model follows the chat model unless it has a real setting of its own.
const fastSetting =
  process.env.AI_FAST_MODEL && !(AI_USES_GOOGLE && isSupersededModel(process.env.AI_FAST_MODEL))
    ? process.env.AI_FAST_MODEL
    : chatSetting

/** Coach chat, planning and plan generation. */
export const AI_CHAT_MODELS = resolveModelChain(chatSetting, { googleEndpoint: AI_USES_GOOGLE })
/** Onboarding advice and new numbers for a renamed food; Quick Log adds the last resort. */
export const AI_FAST_MODELS = resolveModelChain(fastSetting, { googleEndpoint: AI_USES_GOOGLE })
/** Meal-photo recognition (always Google: it uses the native Gemini SDK). */
export const GEMINI_VISION_MODELS = resolveModelChain(process.env.GEMINI_VISION_MODEL)

const withLastResort = (models: readonly string[]) => [
  ...models.filter((model) => model !== LAST_RESORT_MODEL),
  LAST_RESORT_MODEL,
]
/** One Quick Log entry. */
export const QUICK_LOG_MODELS = AI_USES_GOOGLE ? withLastResort(AI_FAST_MODELS) : AI_FAST_MODELS
/** A new meal photo. Corrections use {@link GEMINI_VISION_MODELS}: they can change a saved entry unseen. */
export const MEAL_PHOTO_MODELS = withLastResort(GEMINI_VISION_MODELS)

/** The model tried first for the coach and plans (for labels and logs). */
export const AI_CHAT_MODEL = AI_CHAT_MODELS[0]

// Vision always goes to Google; the text settings only count there too.
const settingsToCheck = AI_USES_GOOGLE
  ? (["AI_CHAT_MODEL", "AI_FAST_MODEL", "GEMINI_VISION_MODEL"] as const)
  : (["GEMINI_VISION_MODEL"] as const)
for (const variable of settingsToCheck) {
  if (isSupersededModel(process.env[variable])) {
    console.warn(
      `[ai] ${variable}=${process.env[variable]} is a retired default and is ignored; ` +
        `using ${GEMINI_GENERATION_MODELS[0]}. Remove the variable, or set a current model.`
    )
  }
}
