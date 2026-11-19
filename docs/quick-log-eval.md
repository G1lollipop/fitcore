# Quick Log evaluation

Baseline of the home Quick Log path ("I ate two eggs and a bowl of rice, then ran three miles.") on November 19, 2026, against the code on `main` at `8c73ea1` (the parser was moved into `web/lib/ai/quick-log-parser.ts` without changing its prompt, model order or normalization). It answers three questions: did FitCore understand the entry, did it save the result correctly, and how long did the user wait.

Every number below says where it came from: **live** (real Gemini and Modal calls), **replay** (recorded live responses fed back through the same parser and failover code), or **stub** (deterministic test doubles).

## How to rerun

From `web/`:

| What | Command | API calls |
| --- | --- | --- |
| Understanding, from recordings | `npm run eval:quicklog -- --subset` | none (replay) |
| Understanding, live | `npm run eval:quicklog -- --live --subset` (cap with `--max-gemini-calls`) | Gemini + Modal |
| Save correctness | `npm run test:db` | none (stubs, throwaway PostgreSQL 17) |
| Latency | `QUICK_LOG_TIMING=1 npx next start -p 3100`, then `node scripts/quick-log-latency.mjs --scenario warm\|cold-open\|cold-fresh --server-log <log>` | Gemini + Modal + Supabase |

- Labeled inputs: `web/lib/ai/eval/quick-log-cases.json` (29 dev cases, 14 of them in the live subset; 11 frozen holdout cases). Scoring rules are in the file and in `quick-log-scoring.ts`.
- Recordings: `web/lib/ai/eval/fixtures/quick-log-recordings.json` (every Gemini attempt, including 429/503/timeouts, and every Qwen response).
- The holdout has not been run. Run it only when checking a fix, baseline and fix side by side: `--split holdout --allow-holdout`.

## Method

### 1. Understanding

Each input runs through the production parser; the scorer looks at what `quickLog` would save. An entry is **understood** when every intended item is present with the right kind, every stated quantity is kept (portion text in the food name; exact workout duration or sets; a pace range for distance-only runs), nothing extra is saved, and corrected-away items ("no fries") are absent. Inputs that should save nothing are understood only when nothing would be saved.

Nutrition is scored separately and only where the input pins a defensible range: USDA FoodData Central SR Legacy values (±20%, or ±10% around the small–large span when only a count is given) and published US brand labels (±10%). Vague portions ("a bowl", "a handful") and workout calories (they depend on body weight, which neither the input nor the parser has) are not scored.

### 2. Save correctness

`web/supabase/tests/quick-log/quick-log-integrity.db.test.ts` runs the real `quickLog` server action against a real PostgreSQL 17.11 (embedded-postgres) with the production functions from `20261015140111_quick_log_atomic_idempotency.sql` applied verbatim. Stubbed: sign-in, the Gemini split and the Modal nutrition model (deterministic outputs), `revalidatePath`, and the PostgREST hop (`supabase.rpc` is replaced by an adapter that makes the same named-argument call in one transaction as `service_role`). Rows and daily totals are read directly from the tables, with an earlier entry already logged that day.

### 3. Latency

A local production build (`next start`) on this machine, using the production Supabase project, Gemini and the Modal endpoint, with a signed-in test account in headless Chrome at 390×844. In-page timestamps record submit → visible feedback ("Logging…") and submit → confirmed save ("Logged · …", shown only after the server action returns success). The server logs per-stage timings for the same request (`QUICK_LOG_TIMING=1`). The browser and server share one clock.

A **confirmed cold start** is a run whose Qwen call took ≥ 20 s (warm calls took 5.9–7.4 s today) after the nutrition model had been idle; idle time is reported per run. This machine is not Vercel: absolute Supabase round trips (about 0.2–0.3 s each here) will differ in production.

## Results

### 1. Did FitCore understand the entry? (live, replayable)

14 of the 29 dev cases ran live (the Gemini free tier allows 20 requests per model per day). Seven were answered by `gemini-4-hydrogen` and seven by `gemini-3.6-flash` after the failover order moved past 503s, timeouts and, later, hydrogen's exhausted daily quota. Replaying the recordings reproduces every outcome.

| Category | Understood | Notes |
| --- | --- | --- |
| Food | 4/4 | |
| Workout | 2/2 | |
| Mixed food + workout | 3/3 | one "with" item saved as one row ("bagel with cream cheese"), accepted by the rules |
| Corrections | 2/2 | "three eggs" kept; "no fries" respected |
| Should save nothing | **0/3** | every one saved an item |
| **All** | **11/14** | |

- Intended items present: 19/19. Quantity checks passed: 13/13. Extra items: 3 (all from the no-log inputs).
- Availability: of 15 live attempts for these 14 cases, 1 saved nothing because all three models returned 503 (`mixed_5k_bagel`, first try).
- Not run live yet: 15 dev cases and all 11 holdout cases.

Representative failures (all `gemini-3.6-flash`):

| Input | Saved |
| --- | --- |
| "I skipped breakfast today" | food "skipped breakfast", 139 kcal |
| "I'm going to go for a run later tonight" | workout "Running", 30 min, 330 kcal |
| "how many calories are in a banana?" | food "a banana", 112 kcal |

The prompt tells the parser to "never return empty" (rule 4 in `quick-log-parser.ts`).

**Nutrition, scored separately: 3/8 items in range; median error against the reference 12%.**

| Item (as saved) | kcal | Range (reference) | |
| --- | --- | --- | --- |
| two large eggs | 135 | 115–172 (143) | in |
| a tablespoon of peanut butter | 95 | 77–115 (96) | in |
| medium fries from McDonald's | 313 | 288–352 (320) | in |
| 12 oz can of Coke | 156 | 126–154 (140) | out, +11% |
| a Big Mac | 521 | 531–649 (590) | out, −12% |
| two slices of whole wheat toast | 128 | 130–194 (162) | out, −21% |
| two eggs (in the mixed sentence) | 72 | 113–176 (143) | **out, −50%** |
| three eggs (after a correction) | 72 | 170–264 (215) | **out, −67%** |

Calling the Qwen endpoint directly (live, Modal only) shows the egg count is ignored unless a size is given: "one egg", "two eggs", "2 eggs" and "three eggs" all return 71.5 kcal; "3 eggs" 87; "4 eggs" 132; "two large eggs" 135. Bananas ("two bananas" 179) and toast (one slice 76, two 128) do scale.

### 2. Did FitCore save the result correctly? (stub AI, real PostgreSQL 17.11)

All 6 tests pass.

| Case | Result |
| --- | --- |
| Committed response lost, retry with the same request id (AI services down by then) | original items returned without calling either model; rows, daily totals and the single request record unchanged |
| Two concurrent submissions, same id, overlap forced (both observed blocked in the database: one on the advisory lock inside the first transaction, one on its uncommitted request row) | one copy of each item, totals counted once, both callers get the same items; both requests paid for parsing (2 Gemini + 4 Qwen calls) |
| 25 unforced rounds of 3 simultaneous submissions, same id | 25/25 rounds saved one copy with correct totals |
| One food's nutrition call fails in a mixed entry (503, and separately a timeout) | `AI_UNAVAILABLE`; nothing saved (not the eggs, not the run), totals unchanged, no request record; the same-id retry after recovery saves all three items once |
| Same text under a new request id | a second copy is saved: outside the guarantee, by design |

Mutation check: removing the stored-result check from `commit_quick_log` makes both concurrency tests fail (3 copies saved), so the suite detects duplicates.

**Scope of "saved once":** for submissions that carry the same request id — a retry after a lost response, or copies arriving at the same time — the `quickLog` action and the production SQL functions store each item once and keep the day's totals right, on PostgreSQL 17 with the production function definitions. Not covered: the PostgREST/supabase-js transport (replaced by an adapter), the production base tables (reproduced, not dumped), the browser's request-id reuse in `home-log-bar.tsx`, and submissions that get a new id — a double-tapped quick-add chip, a retry after editing the text, or the ⌘K bar, which never reuses ids.

### 3. How long did the user wait? (live)

| # | Scenario | First model | Qwen | Request sent after | Server split / Qwen / commit | Submit → confirmed |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | warm | hydrogen | warm | 0 s | 2.9 / 6.4 / 0.9 s | **11.0 s** |
| 3 | warm | hydrogen | warm | 0 s | 4.6 / 6.4 / 0.3 s | **12.1 s** |
| 4 | warm | hydrogen | warm | 0 s | 7.8 / 6.3 / 0.6 s | **15.2 s** |
| 8 | warm | 3.6-flash (override) | warm | 0 s | 13.0 / 6.2 / 0.6 s | **20.9 s** |
| 7 | warm | 3.6-flash (override) | warm | 0 s | 16.2 / 6.2 / 0.9 s | **23.9 s** |
| 1 | cold, page open, submitted at page load | hydrogen | **cold 28.8 / 30.4 s** | 6.45 s (settings prefetch) | 3.1 / 30.4 / 0.8 s | **41.5 s** |
| 9 | cold, page open 110 s | 3.6-flash (override) | **cold 20.3 / 27.5 s** | 0 s | 24.9 / 27.5 / 0.9 s | **54.8 s** |
| 6 | cold, fresh load + warmup ping, 8 s typing | 3.6-flash (override) | **no answer in 60 s** | 12.6 s (warmup action) | 28.9 / timeout | **103.4 s, then "AI is busy right now — nothing was saved"** |
| 5 | fresh load + warmup ping, 8 s typing; hydrogen out of quota | 3.6-flash after 429 + 30 s timeout on 3.8 | warm by then: 6.5 / 12.7 s | 13.3 s (warmup action) | 53.0 / 12.7 / 0.8 s | **80.4 s** |

- Visible feedback ("Logging…") appeared 3–6 ms after submit in all 9 runs. The confirmation appeared 15–48 ms after the server finished, so `revalidatePath` does not delay it.
- Too few runs for percentiles: warm n = 5 (3 with the production order), confirmed cold n = 3.
- Qwen: 35 warm calls today (eval, browser runs and direct probes) took 5.9–7.4 s each; cold calls took 20.3–30.4 s (8 calls), 50.9–55.7 s (2 calls), and once more than 60 s. With one warm container, the second food in an entry waits for the first (6.5 then 12.7 s).
- Gemini split: hydrogen 2.6–7.8 s; 3.6-flash 9–44 s today; 3.8-flash answered 0 of 10 attempts (8 × 30 s timeouts, 2 × 503). Hydrogen returned `429 RESOURCE_EXHAUSTED` (quota `GenerateRequestsPerDayPerProjectPerModel-FreeTier`, limit 20, per model) after about 20 requests; from then on every log waited 30 s on 3.8-flash before 3.6-flash answered.
- Next.js sends a page's server actions one at a time: the Quick Log request waited 12.6 and 13.3 s behind the page-load warmup action, and 6.45 s behind the settings prefetch.

## Where the biggest problem is

1. **Waiting for the save.** Every log takes at least 11 s to confirm (warm, healthy first model), against the "a few seconds" goal. The Qwen step is the largest single stage on the healthy path: about 6.3 of 11–15 s warm, 27.5 of 54.8 s and 30.4 of 41.5 s cold, and it caused the one failed save (103 s, nothing saved). The endpoint idled out within a minute or two of each burst today, so a user's first log after a pause is likely to meet it cold, and the page-load warmup ping did not prevent the 60 s timeout in run 6.
2. **Wrong data under a success message.** All three no-log inputs were saved (0/3 understood), and the nutrition model saved one egg's calories for "two eggs" and "three eggs".
3. **Gemini capacity.** With hydrogen's 20-request daily quota spent, each log waited 30 s on 3.8-flash, which never answered today. This is mostly free-tier capacity rather than code.

Understanding of real entries (11/11) and save correctness (6/6, mutation-checked) are not where the problem is.

## Recommended next change

Test the **Gemini nutrition fallback**: ask the split call to return its own calorie and macro estimate for each food (same request, no extra call), give each Qwen call a time budget of 8 s (above every warm call measured today, 7.4 s at most), and save Gemini's numbers for any food whose Qwen call misses the budget or fails. Keep all-or-nothing saving and request-id handling unchanged; record which source each saved number came from.

It targets the largest measured wait and the only observed failed save. Because both estimates are available whenever Qwen answers, every entry also yields a paired Gemini-vs-Qwen comparison on the same item, which shows whether Gemini also avoids the egg-count error.

Judge it against this baseline, decided before running:

- Confirmed-cold submit → confirmed save no longer includes the Qwen cold start (expected: split time + at most 8 s + commit), and no save fails on a Qwen timeout.
- Warm runs unchanged (Qwen answers within the budget).
- Understanding of real entries no lower than baseline on the dev subset and on the holdout (run baseline and change side by side).
- Report the in-range rate of Gemini's estimates next to Qwen's on the same scored items, with the counts.

Runners-up, each a separate change: let the parser return nothing for questions, plans and "skipped" statements (0/3 today); move the warmup ping off the server-action queue (12.6–13.3 s observed); stop waiting 30 s on a model that keeps timing out.
