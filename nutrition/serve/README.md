# Nutrition v2 serving

Quick Log uses v1 by default. The v2 candidate serves the [R6.5 P6 pipeline](../eval/results/r6-5-test.md) on a separate Modal app. The benchmark apps under this directory run offline batches and do not serve Quick Log requests.

## Request path

1. The web server sends a single food description as `{"meal":"100 g raw apple"}`. It keeps the validated estimate from the original Gemini split available for fallback.
2. Gemma 4 E4B parses the description. Hybrid retrieval finds candidate USDA entries. A second model call selects a food and portion. Python computes nutrients from the selected entry and its weight.
3. A successful response has `status: "ok"` plus numeric `calories`, `protein`, `carbs` and `fat`. An unresolved phrase returns `{"status":"unknown"}`. If a valid Gemini estimate is available the web server can use it. An unresolved food must never become a fabricated zero-calorie entry.
4. The web action owns the request ID and the single database write. The model service receives no account identifier and has no database credentials.

## Before deployment

Run from `nutrition/` with the nutrition virtual environment. Confirm that the local catalog and vectors match the P6 image inputs. They are generated locally and excluded from Git.

| Local input | SHA-256 |
| --- | --- |
| `data/build/catalog-r3.jsonl` | `96e3b53dbb8d1e828ef772e45252e52cd97efa4b478f5c6e918dbb46b0cb57f4` |
| `data/build/catalog-emb-32a1b79133c3.npy` | `3cd32a8611085770cb61717ad26f1af117e9dcfe410b522e80a4987ea8234cec` |

Check the target Modal workspace and environment. The model uses the existing `nutrition-hf-cache` volume. Keep the existing v1 app and its URL unchanged. Deploying or invoking the candidate can incur charges.

## Validate in isolation

Deploy only the v2 app from the nutrition environment with `modal deploy -m serve.p6_modal`. Module mode preserves the package name inside the image. Use the endpoint printed by Modal. The service requires [Modal proxy authentication](https://modal.com/docs/guide/webhook-proxy-auth). Keep the proxy credentials in server-side secret storage and out of command history, source files, browser bundles and request logs.

- Verify that an unauthenticated request is rejected. Use synthetic phrases for authenticated checks. Check all four returned fields, an unresolved phrase, a doubled quantity and two foods in parallel.
- Measure a cold request separately from warm requests. Record the fraction of responses available within Quick Log’s default eight-second budget, the fallback fraction, queueing under concurrent load and billed time. A fast fallback can hide a slow model. Dashboard loads skip GPU warmup when v2 is configured.
- [R8 engine loads](../eval/results/r8-cache-study.md) took roughly two minutes. R8 measured repeated selector prompts. It did not measure the end-to-end service. A scaled-down container may miss the budget on its first request.

## Cutover and rollback

First set `NUTRITION_V2_URL`, `NUTRITION_V2_MODAL_KEY` and `NUTRITION_V2_MODAL_SECRET` for a preview deployment only. Verify a successful v2 estimate, Gemini fallback, an unchanged retry and the no-write path for an empty split. Check recorded sources (`gemma-v2`, `gemini` or `qwen` for v1). The existing Quick Log live evaluator assumes v1 and refuses to run when v2 is configured. Promote the same settings to production only after validating the cost and latency of the live candidate.

To roll back, remove the three v2 settings from the affected environment and redeploy the web app. Confirm that food estimates again use the existing v1 endpoint. After traffic has drained, stop only the v2 app if it is no longer needed. Do not retire v1 during the trial.
