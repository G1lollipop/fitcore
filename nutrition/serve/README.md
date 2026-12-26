# Nutrition v2 serving

> **Not in the Quick Log path.** Quick Log runs on Google's API and never calls Modal, so no Modal app or `NUTRITION_*` setting is needed for it. The fine-tuned v1 model is public on Hugging Face under the Qwen Research License (research and evaluation only); see the [model card](../MODEL_CARD.md). This guide is kept to redeploy the service for research; statements about the web app below describe the December 2026 rollout.

The service runs the [R6.5 P6 pipeline](../eval/results/r6-5-test.md) on a dedicated Modal app. The Vercel production deployment of [f406bdd](https://github.com/G1lollipop/fitcore/commit/f406bdd) was verified on December 13, 2026 with all three v2 settings scoped to Production. The production domain served the login page and demo. The endpoint check below used synthetic inputs. A signed-in save through the deployed web app remains unverified.

## Components in this directory

| Component | Status | Role |
| --- | --- | --- |
| `p6_modal.py`, `p6_embed.py` | **Former production (v2)** | Authenticated Modal vLLM + BGE embedding worker (`modal deploy -m serve.p6_modal`). |
| v1 Qwen2.5-3B endpoint *(external to this directory)* | **Former production (v1)** | Fine-tuned model. The web app no longer calls it. |
| `bakeoff_modal.py` | Historical / offline research | Ephemeral batch-generation runner (`LLM.chat`) for model bake-offs; `nutrition/pipeline/llm.py` imports `function_name` from it. |
| `r8_bench_core.py`, `r8_bench_modal.py` | Historical / offline research | Ephemeral R8 A/B pilot (`modal run --detach --execute` only; never deployed as a service). |
| `r8_cache_core.py`, `r8_cache_modal.py` | Historical / offline research | Ephemeral R8 prefix-caching study (`modal run --detach --execute` only; never deployed as a service). |

## Request path

1. The web server sends a single food description as `{"meal":"100 g raw apple"}`. It keeps the validated estimate from the original Gemini split available for fallback.
2. Gemma 4 E4B parses the description. Hybrid retrieval finds candidate USDA entries. A second model call selects a food and portion. Python computes nutrients from the selected entry and its weight.
3. A successful response has `status: "ok"` plus numeric `calories`, `protein`, `carbs` and `fat`. An unresolved phrase returns `{"status":"unknown"}`. If a valid Gemini estimate is available the web server can use it. An unresolved food must never become a fabricated zero-calorie entry.
4. The web action owns the request ID and the single database write. The model service receives no account identifier and has no database credentials.

## Before deployment

The image installs vLLM 0.34.0 and FastEmbed 0.9.1 in separate Python environments because their Hugging Face Hub requirements conflict. A local [embedding worker](p6_embed.py) loads the cached BGE model offline and returns 384-dimensional query vectors to the existing hybrid retriever. The worker stays alive across queries in the same container.

Run from `nutrition/` with the nutrition virtual environment. Confirm that the local catalog and vectors match the P6 image inputs. They are generated locally and excluded from Git.

| Local input | SHA-256 |
| --- | --- |
| `data/build/catalog-r3.jsonl` | `96e3b53dbb8d1e828ef772e45252e52cd97efa4b478f5c6e918dbb46b0cb57f4` |
| `data/build/catalog-emb-32a1b79133c3.npy` | `3cd32a8611085770cb61717ad26f1af117e9dcfe410b522e80a4987ea8234cec` |

Check the target Modal workspace and environment. The model uses the existing `nutrition-hf-cache` volume. Keep the existing v1 app and its URL unchanged. Deploying or invoking the candidate can incur charges.

## Validate in isolation

Deploy only the v2 app from the nutrition environment with `modal deploy -m serve.p6_modal`. Module mode preserves the package name inside the image. Use the endpoint printed by Modal. The service requires [Modal proxy authentication](https://modal.com/docs/guide/webhook-proxy-auth). Keep the proxy credentials in server-side secret storage and out of command history, source files, browser bundles and request logs.

Check whether the new proxy token is scoped. For a scoped token, grant access to the environment that hosts the v2 app before testing. A newly created token without that grant returned HTTP 401 in the isolated deployment. Delete temporary test tokens after the run.

- Verify that an unauthenticated request is rejected. Use synthetic phrases for authenticated checks. Check all four returned fields, an unresolved phrase, a doubled quantity and two foods in parallel.
- Measure a cold request separately from warm requests. Record the fraction of responses available within Quick Log’s default eight-second budget, the fallback fraction, queueing under concurrent load and billed time. A fast fallback can hide a slow model. Dashboard loads skip GPU warmup when v2 is configured.
- [R8 engine loads](../eval/results/r8-cache-study.md) took roughly two minutes. R8 measured repeated selector prompts. It did not measure the end-to-end service. A scaled-down container may miss the budget on its first request.

## Isolated L40S check, December 13, 2026

One scaled-down container received seven synthetic POSTs through the authenticated HTTPS endpoint. Times include the client round trip. The client rejected redirects and waited longer than the web app so the cold response could be measured. An unauthenticated probe returned 401. A new scoped token also returned 401 shortly after the environment grant and succeeded on retry after 60 seconds. The table excludes those authentication attempts.

| Request | Seconds | Result | kcal | Protein (g) | Carbs (g) | Fat (g) |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| 100 g raw apple, cold | 133.995 | ok | 61 | 0.2 | 14.8 | 0.1 |
| 100 g raw apple, warm | 0.967 | ok | 61 | 0.2 | 14.8 | 0.1 |
| 200 g raw apple | 0.903 | ok | 122 | 0.3 | 29.6 | 0.3 |
| 1 banana | 0.954 | ok | 105 | 1.3 | 27.0 | 0.4 |
| Unrecognizable phrase | 0.394 | unknown | — | — | — | — |
| 1 apple, concurrent | 1.488 | ok | 122 | 0.3 | 29.6 | 0.3 |
| 1 banana, concurrent | 0.826 | ok | 105 | 1.3 | 27.0 | 0.4 |

All seven requests returned HTTP 200. Six responses arrived within eight seconds, including the abstention. Five supplied usable estimates within budget. With valid Gemini estimates, the web parser would fall back for the cold request and the abstention. This sample measures the model endpoint only. It does not establish a production fallback rate, p95 latency or accuracy. The test bypassed the web app, Gemini and database writes.

The first deployment attempts exposed conflicting Hub dependencies, a cache mount collision and a second retriever created while building few-shot examples. The final image uses separate cache paths and reuses the serving retriever for examples. A CPU build check exercises the prediction path with scripted model replies and real retrieval before GPU startup.

After the isolated test, the app was stopped and the temporary credentials removed. The production rollout redeployed the service with a dedicated token. The cold-start delay remains an open issue for infrequent requests.

## Cutover and rollback (historical)

The web app no longer reads these settings. Restoring this path means restoring its client from Git history.

First set `NUTRITION_V2_URL`, `NUTRITION_V2_MODAL_KEY` and `NUTRITION_V2_MODAL_SECRET` for a preview deployment only. Verify a successful v2 estimate, Gemini fallback, an unchanged retry and the no-write path for an empty split. Check recorded sources (`gemma-v2`, `gemini` or `qwen` for v1). The existing Quick Log live evaluator assumes v1 and refuses to run when v2 is configured. Promote the same settings to production only after validating the cost and latency of the live candidate.

To roll back, remove the three v2 settings from the affected environment and redeploy the web app. Confirm that food estimates again use the existing v1 endpoint. After traffic has drained, stop only the v2 app if it is no longer needed. Do not retire v1 during the trial.
