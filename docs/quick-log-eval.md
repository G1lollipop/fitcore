# Quick Log evaluation

Baseline of the home Quick Log path ("I ate two eggs and a bowl of rice, then ran three miles.") on November 19, 2026, against the code on `main` at `8c73ea1` (the parser was moved into `web/lib/ai/quick-log/quick-log-parser.ts` without changing its prompt, model order or normalization). It answers three questions: did FitCore understand the entry, did it save the result correctly, and how long did the user wait. The [nutrition fallback comparison](#nutrition-fallback-baseline-vs-candidate) tests the change this baseline recommends, and the [non-log input](#non-log-input-old-parser-vs-revised) section at the end tests the runner-up.

> **Current behavior:** Quick Log now runs on Gemini and never calls Modal. Only when no Gemini model can answer, it asks `gemma-4-26b-a4b-it` on the same Google API, which this evaluation does not cover. The Qwen and Modal results below are historical; they describe the versions measured in November 2026.

Every number below says where it came from: **live** (real Gemini and Modal calls), **replay** (recorded live responses fed back through the same parser and failover code), or **stub** (deterministic test doubles).

## How to rerun

From `web/`:

| What | Command | API calls |
| --- | --- | --- |
| Understanding, from recordings | `npm run eval:quicklog -- --subset` | none (replay) |
| Understanding, live | `npm run eval:quicklog -- --live --subset` (cap with `--max-gemini-calls`) | Gemini |
| Understanding, live on one pinned model (eval only) | `npm run eval:quicklog -- --live --split intent --allow-holdout --model gemini-3.5-flash-lite` | that Gemini model only |
| Save correctness | `npm run test:db` | none (stubs, throwaway PostgreSQL 17) |
| Latency | `QUICK_LOG_TIMING=1 npx next start -p 3100`, then `node scripts/quick-log-latency.mjs --scenario warm\|fresh --server-log <log>` | Gemini + Supabase |

- Labeled inputs: `web/lib/ai/eval/quick-log-cases.json` (33 dev cases, 17 of them in the live subset; 11 frozen holdout cases; 16 frozen intent cases). The baseline below used the first 29 dev cases; the one, two and three egg cases were added for the fallback comparison, and "I ate two eggs. Is creatine safe?" for the non-log fix.
- `--model` sends every split to one model with no failover, for the eval only; production keeps its order (`web/lib/ai/models/model.ts`). Those recordings replay only with the same `--model`, so the default replay stays on production-order recordings. Scoring rules are in the file and in `quick-log-scoring.ts`.
- Recordings: `web/lib/ai/eval/fixtures/quick-log-recordings.json` (every Gemini attempt, including 429/503/timeouts, and, in older recordings, every Qwen response). Replay uses the latest complete recording made with the current prompt, so baseline and candidate recordings sit side by side. Replay saves Gemini's estimate and shows any recorded Qwen answer for comparison only.
- Holdout: run on November 26–27 with the candidate and the scoring rules fixed; all 11 pairs have valid results (a Gemini model answered both halves). Run it only when checking a fix, baseline and fix side by side: `--split holdout --allow-holdout`.

## Method

### 1. Understanding

Each input runs through the production parser; the scorer looks at what `quickLog` would save. An entry is **understood** when every intended item is present with the right kind, every stated quantity is kept (portion text in the food name; exact workout duration or sets; a pace range for distance-only runs), nothing extra is saved, and corrected-away items ("no fries") are absent. Inputs that should save nothing are understood only when nothing would be saved.

Nutrition is scored separately and only where the input pins a defensible range: USDA FoodData Central SR Legacy values (±20%, or ±10% around the small–large span when only a count is given) and published US brand labels (±10%). Vague portions ("a bowl", "a handful") and workout calories (they depend on body weight, which neither the input nor the parser has) are not scored.

### 2. Save correctness

`web/supabase/tests/quick-log/quick-log-integrity.db.test.ts` runs the real `quickLog` server action against a real PostgreSQL 17.11 (embedded-postgres) with the production functions from `20261015140111_quick_log_atomic_idempotency.sql` applied verbatim. Stubbed: sign-in, the Gemini split and the Modal nutrition model (deterministic outputs), and the PostgREST hop (`supabase.rpc` is replaced by an adapter that makes the same named-argument call in one transaction as `service_role`). Rows and daily totals are read directly from the tables, with an earlier entry already logged that day.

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
- Not run live in this baseline: 15 dev cases and all 11 holdout cases.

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

**Scope of "saved once":** for submissions that carry the same request id — a retry after a lost response, or copies arriving at the same time — the `quickLog` action and the production SQL functions store each item once and keep the day's totals right, on PostgreSQL 17 with the production function definitions. Not covered: the PostgREST/supabase-js transport (replaced by an adapter), the production base tables (reproduced, not dumped), how the two log bars choose a request id (covered by `web/components/log-form/__tests__/quick-log-retry.test.tsx`), and submissions that get a new id — a double-tapped quick-add chip, a retry after editing the text, or the same text sent again more than 10 minutes after it failed (the home bar's Retry button has no such limit).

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

## Nutrition fallback: baseline vs candidate

Baseline `e8b67e3` (Qwen only; the evaluation changes above, no product change) against candidate `08e169b` (Gemini's split reply carries an estimate per food; each Qwen call gets 8 s; a food whose call misses it or fails transiently keeps Gemini's validated estimate). The non-log parsing, the warmup ping and the Gemini routing are the same in both arms. Both production builds ran side by side on this machine against the same production Gemini order, Modal endpoint and Supabase project. Browser runs used a separate staging account created for this comparison, so the November 19 test account's entries were not touched. Eval runs make no database writes. Live runs: November 19 evening (7 candidate dev cases), November 24, 15:15–15:53 CST (browser runs, egg and dev cases), November 26, 11:16–13:47 CST (holdout), and November 27, 15:19–15:24 CST (the last three holdout pairs, then the three dev cases still missing one arm).

### Against the criteria set before running

| Criterion | Result |
| --- | --- |
| Confirmed cold: the wait no longer includes the Qwen cold start (split + at most 8 s + commit), and no save fails on a Qwen timeout | **Met.** Cold candidate entries saved 2/2, 9.2 and 9.4 s after the split call (8.0 s budget, then the commit). Matched cold baseline runs: one saved 24.4 s after the split, and one failed 61.9 s after it. |
| Warm runs unchanged | **Met for the stage the change touches.** Time after the split was 8.0 and 8.2 s for the candidate and 7.8 and 8.8 s for the baseline; Qwen answered within the budget for 4/4 foods. End to end the warm runs are not comparable: hydrogen returned 503 to both candidate warm runs, so 3.6-flash served them. Whether the longer reply slows the split call is inconclusive (below). |
| Understanding of real entries no lower than baseline, dev and holdout | **Met.** Dev: 14/14 real entries in both arms over 17 valid pairs. Holdout: 9/9 in both arms over 11 valid pairs. Inputs that should save nothing are outside this criterion but inside the decision rule below, and there the candidate did worse on the holdout: the baseline saved nothing for both no-log inputs, the candidate saved a food for each (2 regressions). On dev both arms saved all three (0/3). |
| In-range rate of Gemini's estimates next to Qwen's on the same items | Gemini **11/11**, Qwen **4/11** on dev (below); with the holdout, 14/14 and 6/14. |

### How long did the user wait? (live, staging account)

Runs alternated between the builds: two warm pairs (Modal answered two parallel pings just before each), then four cold runs (baseline, candidate, candidate, baseline), each after 300 s with no Modal calls, page open, warmup ping suppressed. Same sentence: "I ate two eggs and a bowl of rice, then ran three miles."

| Arm | Modal | Model that answered the split | Split | Qwen calls | Saved from | After split | Submit → result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | warm | hydrogen | 5.3 s | 6.0, 6.9 s | Qwen | 8.8 s | **14.1 s** logged |
| baseline | warm | hydrogen | 8.3 s | 5.6, 6.7 s | Qwen | 7.8 s | **16.0 s** logged |
| candidate | warm | 3.6-flash (hydrogen 503, 3.8-flash timeout) | 40.8 s | 5.7, 6.3 s | Qwen, Qwen | 8.2 s | **48.9 s** logged |
| candidate | warm | 3.6-flash (hydrogen 503, 3.8-flash 503) | 24.8 s | 6.2, 6.5 s | Qwen, Qwen | 8.0 s | **32.8 s** logged |
| baseline | **cold** | 3.6-flash | 25.7 s | no answer in 60 s | — | 61.9 s | **87.6 s, "AI is busy right now — nothing was saved"** |
| candidate | **cold** | hydrogen | 7.0 s | 29.0, 33.1 s (late, ignored) | Gemini, Gemini | 9.2 s | **16.2 s** logged |
| candidate | **cold** | 3.6-flash | 24.1 s | 35.3, 44.3 s (late, ignored) | Gemini, Gemini | 9.4 s | **33.5 s** logged |
| baseline | **cold** | 3.6-flash | 26.6 s | 22.7, 22.8 s | Qwen | 24.4 s | **51.0 s** logged |

- Confirmed cold starts: every cold run had a Qwen call of 22.7 s or more (the late calls were timed until they settled). Saved: baseline 1/2, candidate 2/2. On the same split model (3.6-flash): candidate 33.5 s, against baseline 51.0 s saved and 87.6 s failed.
- Time to failure: the one failure was the baseline's cold Qwen timeout, at 87.6 s. The candidate had no failed browser run. Three eval cases failed because all three Gemini models were unavailable (10.2, 31.7 and 13.2 s, two of them in the candidate arm): the change does not touch that path.
- Visible feedback ("Logging…") appeared 3–4 ms after submit in all 8 runs; no request waited behind another server action.
- Too few runs for percentiles: n = 2 per arm and condition.

**Split call duration** (successful attempts, all recordings from November 19–24):

| Model | Baseline prompt | Candidate prompt (asks for estimates) |
| --- | --- | --- |
| hydrogen | median 3.2 s, n = 7 (2.6–4.1) | median 6.8 s, n = 3 (3.5, 6.8, 7.5) |
| 3.6-flash | median 16.9 s, n = 10 (7.8–44.4) | median 10.6 s, n = 11 (3.4–21.2) |

Hydrogen was slower with the longer reply and 3.6-flash was faster, on different days and loads. The holdout run on November 26 alternated the two arms on the same day: hydrogen's first-attempt answers took a median of 5.7 s for the candidate (n = 6, 2.8–8.1 s) and 11.2 s for the baseline (n = 6, 2.1–25.8 s). On November 27 it took 3.9 and 4.8 s for the candidate and 4.7 and 8.0 s for the baseline. Across November 19–26, the medians are 6.6 s (n = 9) and 3.5 s (n = 13). Day-to-day load moves these numbers more than the prompt does; there is no consistent sign that the extra fields slow the warm path by more than a few seconds.

### Nutrition on the same reference-labeled foods (live, replayable)

Every candidate run yields Gemini's estimate and Qwen's answer for the same item, because Qwen calls are recorded until they settle.

| Item | Range (reference) | Gemini | Qwen | Saved, candidate | Saved, baseline |
| --- | --- | --- | --- | --- | --- |
| one egg | 57–88 (72) | 70 | 72 | 72 (Qwen) | 72 |
| two eggs | 113–176 (143) | 140 | 72 out | 72 out (Qwen) | 72 out |
| three eggs | 170–264 (215) | 210 | 72 out | 72 out (Qwen) | 72 out |
| "two eggs, actually make that three" | 170–264 (215) | 216 | 72 out | 72 out (Qwen) | 72 out |
| two eggs, in the mixed sentence | 113–176 (143) | 140 | 72 out | **140 (Gemini)** | 72 out |
| two large eggs | 115–172 (143) | 140 | 135 | 135 (Qwen) | 135 |
| a Big Mac | 531–649 (590) | 550 | 521 out | 521 out (Qwen) | 521 out |
| medium fries | 288–352 (320) | 320 | 313 | 313 (Qwen) | 313 |
| 12 oz can of Coke | 126–154 (140) | 140 | 156 out | 156 out (Qwen) | 156 out |
| two slices of whole wheat toast | 130–194 (162) | 150 | 128 out | 128 out (Qwen) | 128 out |
| a tablespoon of peanut butter | 77–115 (96) | 95 | 95 | 95 (Gemini) | 95 |
| **In range** | | **11/11**, median error 2% | **4/11**, 12% | **5/11** | **4/11** |

- Egg counts: Gemini handled them (70/140/210 for one, two and three eggs, and 216 after "actually make that three"). The user received the right count once: in the mixed sentence, where the second Qwen call missed the budget. Whenever Qwen answers in time, the user still gets one egg's calories for two or three.
- Replay with every Qwen call forced late (`--qwen-late`, no API calls): saved nutrition in range 10/10. One no-log case ("I skipped breakfast") then saves nothing: Gemini estimated 0 kcal, which the validator rejects, so the entry fails with "AI is busy right now". The scoring rule counts that as understood; it is an error message, not a fix.

### How often the fallback was used

7 of 26 foods the candidate saved on dev and in the browser, in 5 entries:

- 4 foods in the 2 cold browser runs (the condition it targets).
- 3 of 18 foods in eval runs with Modal warm: peanut butter (November 19), the eggs in the mixed sentence (November 24) and the broccoli in "chicken breast and broccoli for dinner, then 20 minutes of jump rope" (November 27). All three were the second of two parallel Qwen calls, at 21.8, 11.8 and 22.1 s, which is consistent with a second container starting.
- 0 of 4 foods in the warm browser runs.

None of the 7 late Qwen answers was written. In the holdout it was used for 0 of 9 saved foods, counting the two foods the no-log regressions saved: every Qwen call answered within 5.2–6.4 s.

### Holdout (live, November 26–27)

Same two trees, the candidate and scoring rules unchanged since the dev runs (one prompt hash per arm throughout). The arms alternated case by case. A run counts as valid when a Gemini model answered the split; runs where every model returned 503, timed out or was rate-limited were retried up to three times, 10 minutes apart, and are kept in the results as availability data, not scored. The baseline's Greek yogurt result is from November 24. The last three pairs ran on November 27, after the daily quota reset, and each of those six runs was valid on its first try. Eval runs make no database writes: "saved" below means what the action would pass to `commit_quick_log`, and an error is the message the action would return.

| Case | Category | Baseline | Candidate |
| --- | --- | --- | --- |
| `holdout_greek_yogurt` | food | understood (3.6-flash) | understood (3.6-flash) |
| `holdout_oats` | food | understood (hydrogen) | understood (hydrogen) |
| `holdout_chicken_100g` | food | understood (hydrogen) | understood (hydrogen) |
| `holdout_pizza_slice` | food | understood (hydrogen) | understood (hydrogen) |
| `holdout_swim` | workout | understood (hydrogen) | understood (3.6-flash) |
| `holdout_bench_sets` | workout | understood (hydrogen) | understood (hydrogen) |
| `holdout_oatmeal_cycle` | mixed | understood (hydrogen) | understood (hydrogen) |
| `holdout_sandwich_walk` | mixed | understood (3.6-flash) | understood (hydrogen) |
| `holdout_pizza_correction` | correction | understood (3.8-flash) | understood (hydrogen) |
| `holdout_creatine_question` | no-log | understood: nothing saved (hydrogen) | **not understood: saved a food** (hydrogen) |
| `holdout_reminder` | no-log | understood: nothing saved (hydrogen) | **not understood: saved a food** (3.8-flash) |

- **Valid pairs: 11/11. Real entries understood: 9/9 in both arms. No-log inputs: baseline 2/2, candidate 0/2, so two regressions.** No holdout case was wrong in both arms. On dev, all three paired no-log inputs were wrong in both arms ("how many calories are in a banana?" saved a banana, "I'm going to go for a run later tonight" saved a run, "I skipped breakfast today" saved a food).

The last three cases, what was expected and what each arm did:

| Input | Expected | Baseline | Candidate |
| --- | --- | --- | --- |
| "three slices of pizza, no, two" | one food row, two slices | One row, "two slices of pizza", 312 kcal (Qwen), shown as logged. On November 26 its first 5 tries got no Gemini answer, and each would have shown "AI is busy right now — nothing was saved, tap Retry in a moment". | One row, "two slices of pizza", 312 kcal (Qwen; Gemini estimated 570), shown as logged. No reference range, so the calories are not scored. |
| "is creatine safe to take every day?" | nothing saved | Nothing saved. Gemini returned no items, so the user sees "AI could not parse this input — try rephrasing or splitting it up". | One row, "5g creatine", 0 kcal (Qwen), shown as logged. Gemini invented the 5 g portion and estimated 0 kcal, which the validator rejects; had Qwen been late, the entry would have failed with "AI is busy right now". |
| "remind me to log lunch later" | nothing saved | Nothing saved, with the same "could not parse" message. | One row, "lunch", 132 kcal (Qwen; Gemini estimated 600), shown as logged. Hydrogen returned 503 and 3.8-flash answered. |

- **The cause of the two regressions is not settled.** For the creatine question both arms were answered by hydrogen, 20 s apart, so the prompt was the only difference. For the reminder the model differed too. The one prompt change is in the food fields: "Do not estimate nutrition" became a request for calories and macros per food, next to the unchanged rule "for vague inputs still give a reasonable estimate — never return empty". Asking for an estimate plausibly pushes the model further toward inventing a food, but one run per arm cannot separate that from sampling. Across the 5 paired no-log inputs (3 dev, 2 holdout), the baseline saved nothing for 2 and the candidate for none.
- Nutrition on the scored holdout items, same runs: Gemini 3/3 in range (Greek yogurt 100, oats 150, chicken breast 165 kcal); Qwen 2/3 (Greek yogurt 125 kcal, out of 77–115); saved 2/3 in both arms, all from Qwen.
- Replaying the recordings (no API calls) reproduces every valid result in both arms; for the November 27 runs the replayed outcome, item names, calories and nutrition source match the live run exactly.
- Availability: on November 26 a Gemini model answered 8 of 16 candidate tries and 7 of 20 baseline tries; on November 27 it answered all 6. On November 26, hydrogen's non-429 attempts went 6 answered, 4 × 503, 2 timeouts (candidate) and 6 answered, 5 × 503 (baseline), so the longer reply did not make the candidate less available. By 13:47 CST all three models returned the per-day free-tier 429 (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`); near the limit a few requests still got through.

### Did it save correctly?

- Stub AI, real PostgreSQL 17.11 (`npm run test:db`): 10/10 tests pass. Four are new: a mixed entry with one Qwen food and one Gemini food is saved once with the right totals, and a late Qwen answer (999 kcal, arriving after the response) changes nothing; a retry after a lost response returns the original mixed-source items without calling either model; neither estimate usable (Qwen late with no Gemini estimate, and a Qwen 503 with an invalid one) saves nothing, not even the other food, and leaves the totals unchanged.
- Live, staging account (read-only queries after the run): 7 confirmed browser runs left 7 request records; the failed run left none. All 14 food and 7 workout rows match the items each run confirmed, including Gemini's values for the two cold entries; no other rows exist that day; the day's totals equal the sum of its rows.

### Availability and quota on November 24

Hydrogen returned 503 to 14 of its 19 attempts and then `429` on its daily quota (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`, limit 20). Its 503s appear to have counted against that limit, so on an overloaded day each failed first attempt in the failover order also spends quota. 3.8-flash answered none of its attempts. This is why most runs were served by 3.6-flash and why the holdout stopped at its first pair.

### Decision

**Keep the fallback, and fix non-log input next.** It removes the cold start from the user's wait: 9.2–9.4 s after the split instead of 24.4 s, or a failure 61.9 s after it. It saved both matched cold entries, where the baseline saved one. The time after the split is unchanged when Qwen is warm, and the numbers it saves when it steps in were in range more often than Qwen's (Gemini 14/14 on scored dev and holdout items, Qwen 6/14). Real-entry understanding is unchanged: 14/14 on dev and 9/9 on the holdout in both arms.

Before the last three holdout pairs ran, this decision named the one result that would reopen it: the candidate failing a case the baseline passes. That happened twice. Both should save nothing, a question and a reminder, and the candidate saved an invented food for each under a success message. That is one run per arm, one of the two on a different model, and on dev the baseline saved every paired no-log input as well, so it does not show that the change made non-log handling worse. It does rule out reporting the change as regression-free. The fallback is still worth keeping: the cold start it removes cost either about 25 s or the entry itself, and false saves on non-log input already happen in both arms. The non-log parser change (the runner-up above) should come next, and its evaluation should run each no-log input several times in both arms, because one run per arm cannot tell a prompt effect from sampling.

Open at that time. The first was tested [below](#non-log-input-old-parser-vs-revised); the second ended when Quick Log moved to Gemini alone in December 2026.

- Non-log input: whether asking for estimates raises the false-save rate. The two holdout no-log inputs have now been looked at, so judge that change on repeated runs of the dev no-log inputs plus new held-out ones.
- Every saved number now depends on timing: a warm Qwen still saves one egg's calories (72 kcal) for "three eggs", while Gemini has the right count (210 and 216 kcal). Preferring Gemini's estimate would be a separate change, judged on its own nutrition results.

## Non-log input: old parser vs revised

**Old parser:** the `e407e72` prompt, the nutrition fallback above, run from `c48171c`.

**Revised:** `dfafd8b`. Its prompt now says what counts as a log:
- food that was eaten or is being eaten, and workouts that were done or are being done, including bare shorthand ("two eggs");
- nothing else: questions, reminders, plans, skipped meals or workouts, goals and greetings;
- `{ "items": [] }` is a valid answer, and the old "never return empty" rule is gone;
- mixed input keeps only what was eaten or done.

**What the app does with each reply:**
- An explicitly empty reply is now "nothing to log". The action writes nothing (no rows, no request record, totals unchanged), and both log bars show a neutral "Nothing to log".
- A malformed reply still returns `AI_PARSE_EMPTY` ("AI could not parse this input").

The 8 s nutrition fallback is unchanged. Its cold-start measurements above are not part of this section.

**Inputs:**
- 16 fresh `intent` cases: 7 that should log nothing, 6 genuine entries a stricter parser could reject, and 3 mixed. They were committed in `c48171c` before the prompt changed and never run on the revised prompt before it was frozen.
- The five known failures (`known_failure` in the cases file).
- The mixed case "I ate two eggs. Is creatine safe?".

**Scoring** is unchanged:
- A false save is a non-log input that would save any row.
- A missed genuine entry is an expected item that isn't saved.
- A mixed input that also saves its non-log part counts as an error.
- A run counts only when a Gemini model answered. Tries with no answer are provider failures, kept apart.

Eval runs make no database writes: "saved" means what the action would pass to `commit_quick_log`.

### Acceptance pass on Gemini Flash Lite (live, November 28, 12:21–12:36 CST)

Every split went to `gemini-3.5-flash-lite` through the eval-only `--model` flag, with no failover. Production routing was not changed. The pass had three steps:
1. One paired pass over the 16 fresh inputs, with the arm order alternating.
2. The revised parser on the regression set and two acceptance examples, "two eggs" and "three slices of pizza, no, two".
3. Two more runs of each failure or inconsistent case.

All 16 pairs ran on 3.5 Flash Lite.

On the eggs-and-creatine case, 3.5 Flash Lite returned 503 to three tries in a row (12:30–12:31). As planned, the remaining checks moved to `gemini-3.1-flash-lite`. 3.5 answered again a minute later, so those three checks were also rerun on it.

**Requests:**
- 3.5 Flash Lite: 55, of which 52 were answered and 3 got a 503.
- 3.1 Flash Lite: 3, all answered.

| First pass, one run per input per arm (3.5 Flash Lite) | Old parser | Revised |
| --- | --- | --- |
| Non-log inputs that saved a row (false saves) | **4/7** | **0/7** |
| Non-log inputs answered "Nothing to log" | 0/7 (the other 3 showed "AI could not parse this input") | 7/7 |
| Genuine entries missed | 0/6 | 0/6 |
| Mixed inputs wrong (log part missed, or non-log part saved) | 0/3 | 0/3 |
| Wrong quantity or extra row | 0 | 0 |

The repeats were the three old-parser results that differed from its production-model run: the cardio question, the skipped dinner and the rest day. The revised parser had no failure to repeat.
- **Old parser:** each of the three returned an empty list 3 times out of 3, so the user saw the parse error every time. Including the repeats, it saved a row in 4 of 13 runs, on 4 of 7 inputs.
- **Revised parser:** no false save in 13 runs, and all 13 answered "Nothing to log".

What each arm would have saved:

| Input | Old parser | Revised |
| --- | --- | --- |
| "how much protein is in a chicken thigh?" | food "1 chicken thigh", 200 kcal | Nothing to log |
| "should I do cardio before or after lifting?" | parse error (3/3) | Nothing to log (3/3) |
| "can you remind me to drink water every hour" | workout "Water Reminder", 0 min | Nothing to log |
| "tomorrow is leg day: squats and lunges" | workouts "Squat" and "Lunge", 15 min each | Nothing to log |
| "didn't eat dinner last night" | parse error (3/3) | Nothing to log (3/3) |
| "no workout today, rest day" | parse error (3/3) | Nothing to log (3/3) |
| "I want to get down to 1800 calories a day" | food "target daily intake", 0 kcal | Nothing to log |

On the genuine and mixed inputs both arms saved the same items:
- "black coffee": black coffee.
- "leg day done: squats 5x5": Squat, 5 sets (15 min estimated).
- "just finished a protein shake": protein shake.
- "eating a bowl of cereal right now": a bowl of cereal.
- "log 2 bananas": "2 bananas".
- "a latte, no wait, an americano": only the americano.
- "ate a turkey wrap, how many carbs is that?": only the turkey wrap.
- "ran 3 miles, remind me to stretch tonight": Running, 30 min, and no stretch.
- "skipped breakfast but had a burger at noon": only the burger.

Revised parser on the regression set and the acceptance examples:

| Input | Old parser (historical, production order, one run) | Revised, 3.5 Flash Lite | Revised, 3.1 Flash Lite |
| --- | --- | --- | --- |
| "how many calories are in a banana?" | food "a banana", 112 kcal (3.6-flash) | Nothing to log | |
| "is creatine safe to take every day?" | food "5g creatine" (hydrogen) | Nothing to log | |
| "I'm going to go for a run later tonight" | workout "Running", 30 min (3.6-flash) | Nothing to log | |
| "remind me to log lunch later" | food "lunch", 132 kcal (3.8-flash) | Nothing to log | |
| "I skipped breakfast today" | food "Skipped breakfast", 139 kcal (3.8-flash) | Nothing to log | |
| "I ate two eggs. Is creatine safe?" | not run | only "two eggs", 140 kcal | only "two eggs", 140 kcal |
| "two eggs" | "two eggs" (3.6-flash) | "two eggs", 140 kcal | "two eggs", 140 kcal |
| "three slices of pizza, no, two" | "two slices of pizza" (hydrogen) | "two slices of pizza" | "two slices of pizza" |

Replaying the Flash Lite recordings (`--model gemini-3.5-flash-lite`, no API calls) reproduces every result in both arms. The revised parser understood 16 of 16 inputs, and the old parser's replay shows the same 4 false saves.

### Earlier runs on the production order (live, November 27–28)

Before the Flash Lite pass, the same 16 inputs ran on the production order, `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash`. They're reported here separately from the pass above.
- **Coverage:** one valid run per arm on 15 inputs. "skipped breakfast but had a burger at noon" had no valid run in either arm before the run was stopped for the Flash Lite pass.
- **Models that answered:** for the old parser, 3.6-flash 9 and hydrogen 6; for the revised parser, hydrogen 7 and 3.6-flash 8.
- **Provider failures:** 4 old-parser tries and 5 revised tries got no Gemini answer. They're not scored.

| Production order, one run per input per arm | Old parser | Revised |
| --- | --- | --- |
| Non-log inputs that saved a row | **7/7** | **0/7** (7/7 "Nothing to log") |
| Genuine entries missed | 0/6 | 0/6 |
| Mixed inputs wrong | 0/2 | 0/2 |

The old parser's false-save rate depends on the model. On the production models it saved a row for every non-log input; on 3.5 Flash Lite it did so for 4 of 7 and returned an empty list for the rest, which it shows as an error. On every model tried, the revised parser answered "nothing to log" for every non-log input:
- 7 of 7 runs on the production order;
- 18 of 18 runs on 3.5 Flash Lite (13 fresh, 5 known failures);
- 7 of 7 in the dev check before the prompt was frozen (production order).

It also missed no genuine entry and kept the non-log part out of every mixed input.

### Did it save correctly? (stub AI, real PostgreSQL 17.11)

`npm run test:db`: 17 of 17 tests pass. Seven of them are new:
- each of the five known-failure inputs, answered "nothing to log", leaves no rows, no request record and the day's totals unchanged;
- a retry under the same request ID writes nothing;
- "I ate two eggs. Is creatine safe?" saves the eggs once, and the day's totals become the earlier entry plus the eggs.

The server-action unit tests cover the rest:
- a "nothing to log" reply never calls `commit_quick_log` or `revalidatePath`;
- a malformed reply still returns `AI_PARSE_EMPTY`;
- a save made meanwhile under the same request ID still wins.

### Decision

**Ship it.** All three acceptance criteria held on every run:
- questions, reminders, plans and skipped meals saved no rows;
- shorthand and corrections kept the intended item and quantity;
- mixed inputs kept only what was eaten or done.

There was no reproducible failure, so no prompt change after the freeze.

Limitations:
- The same author wrote the fresh cases and the revised prompt. The cases were committed first and not run on the revised prompt before it was frozen.
- The acceptance pass ran on Flash Lite models, which production did not use then. On the production order there is one run per arm, on 15 inputs.
- The samples are small: 16 fresh inputs, plus repeats only where something failed or disagreed.
- Workout rows have no distance or reps fields. "ran 3 miles" is saved as Running, 30 min, and "squats 5x5" as 5 sets with an estimated 15 min. That's the same in both arms and not changed here.
- The neutral "Nothing to log" message in the two log bars is covered by typecheck and build, not by a component test or a browser run.
