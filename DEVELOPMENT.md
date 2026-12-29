# Development guide

Setup, settings, tests and deployment. **Not worked on this for a while?** Start with [Coming back after a break](#coming-back-after-a-break). For the code itself, see the [web app guide](./web/README.md) and the guides of the single areas, listed in [AGENTS.md](./AGENTS.md).

**Only `web/` runs in production.** `rag/` and `nutrition/` are for work on the knowledge base and for model research.

## Set up the app

You need Node.js 24 (the version in [`.nvmrc`](./.nvmrc); `nvm use` or `fnm use` picks it up), npm, a Supabase project and a Google AI Studio key. The tables of a new Supabase project need [some manual work](./docs/supabase-operations.md).

Windows PowerShell:

```powershell
cd web
if (-not (Test-Path .env.local)) { Copy-Item .env.local.example .env.local }
npm ci
# Fill in .env.local before starting the app.
npm run dev
```

macOS and Linux:

```sh
cd web
cp -n .env.local.example .env.local
npm ci
# Fill in .env.local before starting the app.
npm run dev
```

Open `http://localhost:3000`.

## Environment variables

[`web/.env.local.example`](./web/.env.local.example) is the template. Never commit a real `.env` or `.env.local`.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sign-in and the cookie session in the browser. The key is the publishable one (`sb_publishable_...`), which is public. |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key (`sb_secret_...`) for data access on the server. It bypasses row level security and must never reach the browser. |
| `GOOGLE_AI_STUDIO_API_KEY` | All AI features: logging, photos, plans, the coach and its research search. |
| `GUEST_AI_LIMIT`, `GUEST_AI_DAILY_LIMIT` | AI actions for one guest, and for all guests together in a rolling 24 hours. Defaults: 5 and 25. Production allows 100 for all guests since December 23, 2026. Signed-up users are not limited. |
| `AI_CHAT_MODEL`, `AI_FAST_MODEL`, `GEMINI_VISION_MODEL` | Optional: a model to try first. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | Optional: another OpenAI-compatible provider for text. |
| `RESEARCH_BACKEND`, `RAG_SERVICE_URL`, `RAG_API_KEY` | Leave them unset. The evaluations of the coach use them to answer its searches from stored passages. |

A research search is given up after 8 seconds (`RESEARCH_WAIT_MS` in the code; no setting changes it).

## How the parts connect

- **Data:** the browser uses Supabase for sign-in only. All reads and writes go through server actions.
- **Quick Log:** one Gemini request splits the sentence and estimates each food. It never calls Modal.
- **Meal photos:** `parseFoodFromPhoto` makes one Gemini vision call.
- **Coach:** streams from `/api/ai/chat`, reads the user's log, and searches [the index in `web/research-index/`](./docs/research-index.md). It cannot write.
- **Dates:** the app day is in `America/Chicago`. Use `web/lib/utils/date.ts`, never the clock of the machine.

## Model fallback

Google calls try these models in order: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`.

- **When it moves on:** the model is out of quota, unavailable or too slow. Any other error stops the call. A streamed answer never changes model once text is visible.
- **Time:** 30 seconds for one model and 75 in all; for a plan, 60 and 120. Two have shorter limits: Quick Log, with [8 seconds and 25 in all](./web/lib/ai/quick-log/quick-log-parser.ts), and [the coach](./web/lib/ai/coach-limits.ts). `gemini-3.1-flash-lite` gets only the time that leaves the next model a whole attempt, and is passed over when that is none.
- **Last resort:** Quick Log and new meal photos then ask `gemma-4-26b-a4b-it`, with one more try after a 503, inside the same total time. A photo it read is always checked by the user before it is saved.
- **No fallback:** another provider set with `OPENAI_BASE_URL`, and the embeddings for the research search.

The code is in [`model.ts`](./web/lib/ai/models/model.ts), [`chat-completion.ts`](./web/lib/ai/models/chat-completion.ts) and [`gemini-client.ts`](./web/lib/ai/models/gemini-client.ts). The scripts in `rag/` have the same order of Gemini models in [`llm_routing.py`](./rag/app/infra/llm_routing.py).

## Tests

From `web/`, as Web CI runs them:

```sh
npm run lint
npm run format:check    # npm run format fixes it
npm run typecheck
npx vitest run --exclude=lib/ai/eval/__tests__/quick-log-scoring.test.ts
npm run test:db    # a temporary PostgreSQL; needs no keys
npm run build
```

**Why one test is left out:** it reads the file with all Quick Log cases, also the frozen ones. Plain `npm test` and `npm run eval:quicklog -- --subset` read that file too, so avoid them while those cases must stay unseen.

Evaluations are separate and are started by hand. Those that ask a model spend Gemini quota. See the [evaluation guide](./docs/evaluation.md).

The checks for the other folders are in [`rag/README.md`](./rag/README.md#tests) and [`nutrition/README.md`](./nutrition/README.md#tests-and-lint).

## Deployment

Vercel builds the app, with `web` as the root directory. Set the variables from `web/.env.local.example` there.

Before you change the database, read [Supabase operations](./docs/supabase-operations.md). The migration files cannot build the database from zero, and some old ones delete data. Do not run a blanket `db push`, and do not replay old migrations.

## The knowledge base in `rag/`

Python scripts that collect and ingest the works, evaluate the search and train a reranker. The live app calls none of them: its search runs over the index in `web/research-index/`, which is [built from this knowledge base](./docs/research-index.md). Setup, settings and tests are in [`rag/README.md`](./rag/README.md).

**The old Python service** that the coach asked before December 23, 2026, with its deployment files, is no longer on `main`. The last commit that has it is tagged [`python-service-last`](https://github.com/G1lollipop/fitcore/tree/python-service-last).

### Reproduce the RAG CI environment

On Linux x86-64 with Python 3.11.18, in a new virtual environment, from `rag/`:

```sh
python -m pip install pip==26.3.1
python -m pip install -r requirements.txt -c constraints.txt
python -m pip check
python -m pytest -q
```

How to refresh the lock is in [Dependency updates](./docs/dependency-updates.md#rag-dependency-lock).

## Coming back after a break

Work paused on December 29, 2026, with everything merged into `main`. What was built, and what each part showed, is in the [project overview](./docs/project-overview.md).

### What can stop while nobody works on it

| Part | What happens by itself | What to do |
| --- | --- | --- |
| Supabase | A project on the Free plan is [paused after about a week with little database activity](https://supabase.com/docs/guides/platform/free-project-pausing). Sign-in, the demo and all data are then unavailable. Supabase sends a warning mail first. | Resume it in the Supabase dashboard; the page linked here says that this works for up to a year. A few visits a day to the app keep it active. |
| Gemini | Google [retires models](https://ai.google.dev/gemini-api/docs/deprecations). A retired model is an error that [does not move on](#model-fallback) to the next one. Earliest dates when last checked: May 7, 2027 for `gemini-3.1-flash-lite`, and May 14, 2028 for `gemini-embedding-001`, which the coach's search needs. Google announces the exact date before it. | Take the model out of the lists named below. For the embedding model, all passages have to be [embedded and built again](./docs/research-index.md#changing-the-knowledge-base). |
| Dependabot | It keeps up to six pull requests open, and [pauses itself](https://docs.github.com/en/code-security/reference/supply-chain-security/troubleshoot-dependabot/dependabot-updates-stopped) when they stay untouched for 90 days. | Decide on them as in [Dependency updates](./docs/dependency-updates.md). |
| Vercel | Deploys `main`. Without a new commit the app stays as it is. | Nothing |

**The model names are in several places.** `GEMINI_GENERATION_MODELS` decides, in [`model.ts`](./web/lib/ai/models/model.ts) for the app and in [`llm_routing.py`](./rag/app/infra/llm_routing.py) for the scripts. Their tests, this guide, [`web/lib/ai/AGENTS.md`](./web/lib/ai/AGENTS.md) and the two example environment files repeat them.

### First steps

1. Open the [live app](https://fitcore-web-eight.vercel.app/), choose the demo, log one sentence and ask the coach one question. That tries Supabase, Gemini and the search at once.
2. Set the app up again [from the top of this guide](#set-up-the-app): Node.js from `.nvmrc`, `npm ci`, `.env.local`.
3. Run `npm audit` and [the tests](#tests).
4. Look at open pull requests and security alerts on GitHub, and at the [ignored version ranges](./docs/dependency-updates.md#ignored-version-ranges), which are due for review by June 30, 2027.
5. Before a change, read [AGENTS.md](./AGENTS.md) and the guide of the area. Before a database change, read [Supabase operations](./docs/supabase-operations.md).

### Where to go on

Open questions that the reports left:

- **The coach and questions that need two sources.** Its first step mostly picks one. [What was tried, and one way that was not](./docs/evaluation.md#the-third-run-december-26-2026).
- **Smaller chunks under Gemini's vectors.** They won under an open model; [whether they help the app is open](./docs/rag-results.md#what-the-live-app-took-over).
- **Meal photos.** There is no test of their estimates.
- **Real users.** The [usability test](./docs/mobile-usability-test.md) is written and was never run.

## Problems

| What you see | What to check |
| --- | --- |
| Sign-in returns to onboarding again and again | The callback URLs in Supabase Auth, and that the account has a `user_settings` row |
| Quick Log or a meal photo fails | The Gemini key and its quota. Quick Log saves nothing when a food has no usable estimate. |
| The search in `rag/` finds nothing | Ingestion has finished, and the vector size matches `EMBEDDING_DIM` |
