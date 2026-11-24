#!/usr/bin/env node
/* eslint-disable no-console -- CLI measurement script */
/**
 * Quick Log latency, as the user sees it, on a phone-sized viewport.
 *
 * Drives a real Chrome (playwright-core + the system browser) against a running
 * FitCore server — normally a local production build started with
 * QUICK_LOG_TIMING=1 so the server prints per-stage timings — submits one
 * sentence in the home Quick Log bar and records, with in-page timestamps:
 *
 *   submit → visible feedback   the "Logging…" status replaces the input text
 *   submit → confirmed save     the "Logged · …" line, shown only after the
 *                               server action returns success (the commit ran)
 *
 * plus when the browser actually sent the quickLog request (server actions are
 * sent one at a time per page), the server's stage timings for that request,
 * and the time from the server finishing to the confirmation appearing.
 *
 * Usage (from web/, server already running):
 *   node scripts/quick-log-latency.mjs --scenario warm --runs 3 \
 *     --server-log ../path/to/next-start.log --out results.jsonl
 *
 * Scenarios (labels only; the caller controls how long Modal was idle):
 *   warm        page already open, the page-load warmup ping suppressed
 *   cold-open   like warm, but run after the nutrition model has been idle
 *   cold-fresh  fresh page load with the app's warmup ping
 *
 * Every page open waits --typing-ms (default 8 s) before submitting, as a user
 * would while typing; later runs on the same page wait --gap-ms.
 *
 * Env: FITCORE_E2E_STATE (Playwright storageState of a signed-in test account),
 * or FITCORE_E2E_EMAIL + FITCORE_E2E_PASSWORD to sign in; CHROME_PATH.
 */

import fs from 'node:fs'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const opt = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : fallback
}

const BASE = opt('--base', 'http://localhost:3100')
const SCENARIO = opt('--scenario', 'warm')
const RUNS = parseInt(opt('--runs', '1'), 10)
const TEXT = opt('--text', 'I ate two eggs and a bowl of rice, then ran three miles.')
const TYPING_MS = parseInt(opt('--typing-ms', '8000'), 10)
const GAP_MS = parseInt(opt('--gap-ms', '15000'), 10)
const SERVER_LOG = opt('--server-log')
const OUT = opt('--out')
const IDLE_NOTE = opt('--idle-note', '')
const STATE = process.env.FITCORE_E2E_STATE
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const WARMUP_KEY = 'nutrition_api_last_warmup'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** In-page probe: submit time and the first appearance of each feedback state. */
function probe() {
  const state = { submit: null, feedback: null, confirmed: null, error: null, message: null }
  window.__quickLogProbe = state
  window.__quickLogProbeReset = () => {
    state.submit = state.feedback = state.confirmed = state.error = state.message = null
  }
  const now = () => performance.timeOrigin + performance.now()
  document.addEventListener(
    'keydown',
    (e) => {
      const t = e.target
      if (e.key === 'Enter' && t?.getAttribute?.('aria-label') === 'Quick Log' && t.value.trim()) {
        state.submit = now()
      }
    },
    true
  )
  const check = () => {
    if (!state.submit) return
    const bar = document.querySelector('input[aria-label="Quick Log"]')?.closest('section')
    if (!bar) return
    const text = bar.textContent || ''
    const t = now()
    if (!state.feedback && text.includes('Logging…')) state.feedback = t
    if (!state.confirmed && text.includes('Logged ·')) {
      state.confirmed = t
      state.message = text.slice(text.indexOf('Logged ·')).slice(0, 160)
    }
    if (!state.error && text.includes('Retry')) {
      state.error = t
      state.message = text.slice(0, 200)
    }
  }
  new MutationObserver(check).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
  })
}

function serverTiming(requestId) {
  if (!SERVER_LOG || !requestId || !fs.existsSync(SERVER_LOG)) return null
  const lines = fs.readFileSync(SERVER_LOG, 'utf8').split(/\r?\n/)
  for (const line of lines.reverse()) {
    const i = line.indexOf('[quickLog:timing] ')
    if (i < 0) continue
    try {
      const parsed = JSON.parse(line.slice(i + '[quickLog:timing] '.length))
      if (parsed.requestId === requestId) return parsed
    } catch {
      // ignore partial lines
    }
  }
  return null
}

/**
 * Qwen calls that missed the fallback budget settle after the response and are
 * logged as late-qwen lines (fallback build only); their durations show
 * whether the nutrition model was cold. Waits up to `waitMs` for `expected`.
 */
async function lateQwen(requestId, expected, waitMs) {
  const deadline = Date.now() + waitMs
  for (;;) {
    const found = []
    if (SERVER_LOG && fs.existsSync(SERVER_LOG)) {
      for (const line of fs.readFileSync(SERVER_LOG, 'utf8').split(/\r?\n/)) {
        const i = line.indexOf('[quickLog:late-qwen] ')
        if (i < 0) continue
        try {
          const parsed = JSON.parse(line.slice(i + '[quickLog:late-qwen] '.length))
          if (parsed.requestId === requestId) found.push({ ms: parsed.ms, ok: parsed.ok })
        } catch {
          // ignore partial lines
        }
      }
    }
    if (found.length >= expected || Date.now() >= deadline) return found
    await sleep(1000)
  }
}

function labelAction(body) {
  if (body === '[]') return 'page-load warmup (no-argument action)'
  if (body.includes('user-settings')) return 'settings prefetch'
  return 'other server action'
}

async function signIn(page) {
  await page.goto(`${BASE}/sign-in`)
  await page.fill('input[type="email"]', process.env.FITCORE_E2E_EMAIL)
  await page.fill('input[type="password"]', process.env.FITCORE_E2E_PASSWORD)
  await page.click('button[type="submit"]')
  await page.waitForURL((url) => !url.pathname.startsWith('/sign-in'), { timeout: 60_000 })
}

async function openHome(context, { suppressWarmup }) {
  const page = await context.newPage()
  await page.addInitScript(
    ({ key, suppress }) => {
      try {
        if (suppress) localStorage.setItem(key, String(Date.now()))
        else localStorage.removeItem(key)
      } catch {
        // storage unavailable
      }
    },
    { key: WARMUP_KEY, suppress: suppressWarmup }
  )
  await page.addInitScript(probe)

  const actions = []
  page.on('request', (req) => {
    if (req.method() !== 'POST' || !req.headers()['next-action']) return
    actions.push({ req, sentAt: Date.now(), body: req.postData() ?? '', endedAt: null })
  })
  page.on('requestfinished', (req) => {
    const a = actions.find((x) => x.req === req)
    if (a) a.endedAt = Date.now()
  })
  page.on('requestfailed', (req) => {
    const a = actions.find((x) => x.req === req)
    if (a) a.endedAt = Date.now()
  })

  const navStarted = Date.now()
  await page.goto(BASE + '/')
  if (page.url().includes('/sign-in')) {
    if (!process.env.FITCORE_E2E_EMAIL)
      throw new Error('Not signed in: set FITCORE_E2E_STATE or FITCORE_E2E_EMAIL/PASSWORD')
    await signIn(page)
    await page.goto(BASE + '/')
  }
  await page.locator('input[aria-label="Quick Log"]').waitFor({ state: 'visible', timeout: 60_000 })
  return { page, actions, pageReadyMs: Date.now() - navStarted }
}

async function measure(page, actions) {
  await page.evaluate(() => window.__quickLogProbeReset())
  const input = page.locator('input[aria-label="Quick Log"]')
  await input.fill(TEXT)
  const submittedAtNode = Date.now()
  // Label in-flight server actions instead of storing their bodies (which
  // can carry user-specific arguments).
  const inFlight = actions
    .filter((a) => a.endedAt === null)
    .map((a) => ({ action: labelAction(a.body), sentAt: a.sentAt }))
  await input.press('Enter')
  await page.waitForFunction(
    () => window.__quickLogProbe.confirmed || window.__quickLogProbe.error,
    null,
    {
      timeout: 200_000,
      polling: 50,
    }
  )
  const p = await page.evaluate(() => ({ ...window.__quickLogProbe }))
  await sleep(500) // let the request-finished event land

  const action = actions.find(
    (a) => a.sentAt >= submittedAtNode - 50 && a.body.includes(JSON.stringify(TEXT).slice(1, -1))
  )
  let requestId = null
  try {
    requestId = JSON.parse(action?.body ?? '[]')[1] ?? null
  } catch {
    requestId = null
  }
  const server = serverTiming(requestId)
  const done = p.confirmed ?? p.error
  const settledInTime = server?.nutritionMs?.length ?? 0
  const foods = server?.nutritionSources?.length ?? 0
  const late =
    server && foods > settledInTime ? await lateQwen(requestId, foods - settledInTime, 75_000) : []
  return {
    outcome: p.confirmed ? 'confirmed' : 'error',
    message: p.message,
    submitToFeedbackMs: p.feedback ? Math.round(p.feedback - p.submit) : null,
    submitToConfirmedMs: p.confirmed ? Math.round(p.confirmed - p.submit) : null,
    submitToErrorMs: p.error && !p.confirmed ? Math.round(p.error - p.submit) : null,
    submitToRequestSentMs: action ? Math.round(action.sentAt - p.submit) : null,
    actionsInFlightAtSubmit: inFlight,
    requestId,
    server: server && {
      model: server.model ?? null,
      outcome: server.outcome,
      marks: server.marks,
      nutritionMs: server.nutritionMs ?? [],
      nutritionSources: server.nutritionSources ?? null,
      lateQwen: late,
      submitToServerStartMs: Math.round(server.startedAt - p.submit),
      serverTotalMs: server.endedAt - server.startedAt,
      serverEndToFeedbackMs: Math.round(done - server.endedAt),
    },
  }
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    timezoneId: 'America/Chicago',
    storageState: STATE && fs.existsSync(STATE) ? STATE : undefined,
  })
  const results = []
  try {
    let home = null
    for (let run = 1; run <= RUNS; run++) {
      let typed = 0
      if (SCENARIO === 'cold-fresh' || !home) {
        if (home) await home.page.close()
        home = await openHome(context, { suppressWarmup: SCENARIO !== 'cold-fresh' })
        // Time to type the sentence after the page appears; also lets the
        // page-load server actions (settings prefetch, warmup) get going.
        await sleep(TYPING_MS)
        typed = TYPING_MS
      } else {
        await sleep(GAP_MS)
      }
      const result = {
        scenario: SCENARIO,
        run,
        at: new Date().toISOString(),
        idleNote: IDLE_NOTE,
        text: TEXT,
        pageReadyMs: home.pageReadyMs,
        typingMs: typed,
        ...(await measure(home.page, home.actions)),
      }
      results.push(result)
      console.log(JSON.stringify(result))
      if (OUT) fs.appendFileSync(OUT, JSON.stringify(result) + '\n')
    }
    if (STATE) await context.storageState({ path: STATE })
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
