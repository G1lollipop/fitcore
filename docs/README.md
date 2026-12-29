# Documentation

**Two kinds of documents.** A *guide* describes FitCore as it is today. A *report* says what was measured on the days it names; it is a record and is not brought up to date.

## Where to begin

| You want to | Read |
| --- | --- |
| See what FitCore is, in two minutes | [README](../README.md), then the [demo](./demo.md) |
| Know everything that was built, tried and measured | [Project overview](./project-overview.md): 61 short entries with status and evidence |
| See the main experiment | [RAG experiments on one page](./rag-results.md) |
| Run or change the app | [Development guide](../DEVELOPMENT.md), then [AGENTS.md](../AGENTS.md): the product rules, and the guide to each area of the code |
| Go on after a long break | [Coming back after a break](../DEVELOPMENT.md#coming-back-after-a-break) |

## Guides

| Guide | What it covers |
| --- | --- |
| [Development](../DEVELOPMENT.md) | Setup, environment variables, model fallback, tests, deployment, problems |
| [Web app](../web/README.md) | How a request travels through the app, and what each folder holds |
| [AI modules](../web/lib/ai/README.md) | The files behind Quick Log, meal photos and the coach |
| [Research index](./research-index.md) | How the coach searches inside the app, and how to change what it searches |
| [Knowledge base](../rag/README.md) | The Python scripts in `rag/` that collect, store and test the works |
| [Supabase operations](./supabase-operations.md) | Access, migrations, checks. **Read it before any database change.** |
| [Dependency updates](./dependency-updates.md) | Dependabot, security advisories, Python locks |
| [Logging events](./ai-logging-metrics.md) | The events the app sends, and what they cannot show |
| [Demo](./demo.md) | What to try in the live app in one minute |

## Reports

Start with the [evaluation guide](./evaluation.md): every result with its limits, what runs in CI, and which script measures what.

**Quick Log and the coach**

| Report | Question |
| --- | --- |
| [Quick Log](./quick-log-eval.md) | Does it understand an entry, save it once, and how long does it take? |
| [Coach: results](./coach-eval-results.md) | Did more of the user's own data make the answers better? |
| [Coach: the suite and its rules](./coach-eval-suite.md) | How are two versions of the coach compared? |
| [Coach with and without research](./coach-research-eval.md) | Does research help, and are its sources credited rightly? |

**Research search**

| Report | Question |
| --- | --- |
| [Results on one page](./rag-results.md) | What does each part of a retrieval system give, and cost? **Read this one first.** |
| [First series, the full record](./rag-improvement.md) | How was it measured, and what was tried in which order? |
| [Second series](./rag-experiments-2.md) | Can 36 settings lift a small embedding model to a large one? |
| [A larger knowledge base](./kb-expansion.md) | Which works are missing, and what would they cost? Not shipped. |
| [Evaluation of the search in `rag/`](../rag/eval/README.md) | How do the older scripts test the search, and what did a fine-tuned reranker give? |

**Nutrition models**

| Report | Question |
| --- | --- |
| [Overview and results](../nutrition/README.md) | Is a USDA pipeline better than a fine-tuned model? With all reports in order |
| [Model card](../nutrition/MODEL_CARD.md) · [training data](../nutrition/DATASHEET.md) | What is the published model, and what was it trained on? |
| [Serving](../nutrition/serve/README.md) · [inference case study](../nutrition/eval/results/r8-systems-review.md) | How fast does it run on a GPU of its own? |

## Checks by hand

- [Coach safety](./coach-safety-checks.md): questions to ask after a change to the safety rules, with what a good answer says.
- [Usability test on phones](./mobile-usability-test.md): a script for five participants. Never run, so there are no results.

## Licences and archive

- [Sources and licences](../web/research-index/SOURCES.md) of the works that ship with the app.
- [Archive](./archive/README.md): finished plans and runbooks. Do not follow their steps.
