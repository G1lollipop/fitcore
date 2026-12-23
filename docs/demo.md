# A minute with FitCore

[Run the demo](https://fitcore-web-eight.vercel.app/quick-log-demo.html) · [Download the offline walkthrough](https://github.com/G1lollipop/fitcore/raw/refs/heads/main/web/public/quick-log-demo.html) · [Read the source](../web/public/quick-log-demo.html)

## Try the walkthrough

The walkthrough uses fixed examples from the earlier Qwen service and shows the design from before the December 2026 redesign. The [README](../README.md) has a picture of the current app. The [hosted app](https://fitcore-web-eight.vercel.app/) now uses Gemini alone for text-based food logging, so the Qwen budget and fallback below are historical.

Open `web/public/quick-log-demo.html` directly in a browser. No install, API key or account is required. The sample dashboard and trace run entirely in memory. Refreshing the page starts over.

![Sample Quick Log dashboard and processing trace](./quick-log-demo.png)

| Try this | Watch for | Where the app implements it |
| --- | --- | --- |
| Select **Meal + workout** and press **Log sample** | The salmon bowl and walk take the timeline from 3 to 5 entries. Intake rises from 1,260 to 1,770 kcal. Calories burned rise from 310 to 442. | [Parse and convert segments](../web/lib/ai/quick-log-parser.ts) |
| Press **Retry same request** | The original result returns. The timeline stays at 5 entries and the totals stay unchanged. | [Request lookup](../web/app/actions/quickLog.ts) and [atomic database write](../web/supabase/migrations/20261015140111_quick_log_atomic_idempotency.sql) |
| Press **Reset**, then log **Nutrition timeout fallback** | Qwen misses its eight-second budget. The sandwich keeps Gemini’s validated 495 kcal estimate. The simulation shows this immediately. | Historical. The app now [validates Gemini's estimate](../web/lib/ai/quick-log-parser.ts) with no second model. |
| Choose **Nothing to log** and run the example | The reminder leaves all totals unchanged. No food, workout or request record is saved. | [No-op and retry tests](../web/supabase/tests/quick-log/quick-log-integrity.db.test.ts) |

The walkthrough uses fixed examples to make failure paths repeatable. The [database tests](../web/vitest.db.config.ts) exercise real PostgreSQL transactions with model calls stubbed. For measured results, see the [evaluation guide](./evaluation.md).

## Try your own sentence

1. Open the [live app](https://fitcore-web-eight.vercel.app/) in a signed-out browser and choose **Try the demo**. FitCore creates a temporary guest account with three weeks of [sample data](../web/lib/demo/guest-demo-data.ts).
2. On **Today**, enter “I ate two eggs and ran for 20 minutes.” The new entries appear on the same screen, marked until you check them. **Record** shows them too. Live model estimates can vary.
3. Try “Remind me to run tomorrow.” The intended result is **Nothing to log**. Check that the totals stay the same.

Live actions can write to the guest account and consume its allowance of five AI actions. Guest accounts expire after three days. Use fictional inputs. All guests also share a daily limit. If it is used up, the offline walkthrough remains available.

## What runs where

The app uses Gemini for typed food and workout entries and does not call Modal. [Meal photos](../web/app/actions/parseFoodFromPhoto.ts) use a separate vision path. The [coach](../web/app/api/ai/chat/route.ts) can retrieve evidence and answer questions without writing logs. The [offline benchmarks](../nutrition/README.md) run separately from both demos.
