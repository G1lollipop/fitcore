# AGENTS.md

Agent guide for the FitCore monorepo. For the full development docs, see [`DEVELOPMENT.md`](./DEVELOPMENT.md).

## Product positioning & principles (read first)

FitCore is a **mobile-first, AI-logging-first fitness app**. Every product/UX/architecture decision should serve this north star. When a change conflicts with the principles below, prefer the principle (or flag the tension) instead of silently diverging.

### 1. Primary: AI-powered logging replaces manual entry (the protagonist)

The product's core job is to make tracking food/workouts/water effortless by **letting AI turn a photo or a single natural-language sentence into structured logs** — manual, field-by-field entry is the fallback, never the default.

- The fastest path from "I want to log this" to "it's logged" must always win. Target: a meal/workout captured in **a few seconds, without leaving the home screen**.
- Logging entry points are first-class and prominent: the home Quick Log bar (`components/dashboard/home-log-bar.tsx`), one-sentence quick log (`actions/quickLog.ts`), and meal photo (`actions/parseFoodFromPhoto.ts`). The coach is read-only and does not write logs.
- AI parsing should be optimistic and forgiving: show instant feedback, patch the dashboard cache immediately (`lib/queries/dashboard.ts`), let users correct results afterwards rather than blocking on a perfect parse.
- When adding features, ask "does this reduce logging friction?" first. Don't bury logging behind menus, modals, or extra taps.

### 2. Secondary: the AI coach (RAG-grounded Q&A)

The AI coach is the **supporting** surface, not the protagonist. It answers questions and can use the user's personal stats as context:

- **Evidence-grounded Q&A**: complex fitness questions retrieve relevant chunks from the RAG knowledge base (`web/lib/ai/research/rag-client.ts` → the index in `web/research-index/`); answers cite sources. There is intentionally **no standalone Knowledge tab** — that capability is folded into the coach.
- Training plan creation and editing remain available from the Home plan section. The conversational coach does not create or edit plans.
- Keep the coach discoverable but secondary: it opens from the Coach tab (a side panel on wide screens) + the "Ask the coach" links beside Today on wide screens, and must never crowd out the logging surfaces.

### 3. Mobile-first UX: single-screen pages, expand for detail

This is a phone app. **Every main page must fit entirely inside one phone viewport without vertical scrolling.** Detailed or secondary content lives behind taps, not in the initial scroll.

- **Record is the one exception**: a day can hold many entries, so on phones Record scrolls as one page, with no list that scrolls inside it (the owner found that too small to use). The week, the day and its arrows (which stay in sight), the headline, one line of calories and the ways to add come first, then the entries, then the chart and the macros. On an earlier day the log bar is one button until it is needed.
- **Keep pages short.** The home tab in particular should read as a single screen — avoid layouts that force the user to scroll down to reach important content. Put primary actions in the thumb zone.
- Prefer compact, glanceable cards over long stacked lists. Desktop-only secondary content (e.g. weekly trend) is gated with `hidden md:block`; don't add long content to the mobile flow.
- **Card content rule:** a card on a main page shows only the highest-priority summary. If a card naturally contains a long list (e.g. a training day's exercises, a meal timeline, a chart), the card itself can be **internally scrollable** (`max-h-* overflow-y-auto`), or — preferably — the card is tappable and opens a **full-screen sheet/detail** with the full content. Don't push long card bodies into the main page scroll.
- **Navigation stays compact:** keep the bottom tab bar to the essential tabs (Today / Record / Coach; Coach opens the coach panel over the current view). Don't add routes/tabs casually — new capability usually belongs inside an existing tab, a card, the coach, or a full-screen detail sheet, not a new top-level destination.
- Before adding a new section/card to a screen, check it won't push the screen past one viewport on mobile; if it would, make it collapsible, scrollable inside the card, desktop-only, or move it into a detail sheet.

## Repo structure

- `web/` — Frontend: Next.js 16 (App Router) + React 19 + TypeScript (package manager: npm)
- `rag/` — Python 3.11 + LangChain scripts: corpus, ingestion, retrieval evaluation and reranker training. The app does not call them.
- `nutrition/` — Nutrition v2, USDA data, evaluation, Modal training and vLLM serving. See `nutrition/README.md` and `nutrition/serve/README.md`. Not used at runtime: Quick Log runs on Gemini, with an untuned Gemma 4 on Google's API as the last resort. The fine-tuned v1 model is public on Hugging Face under the Qwen Research License (research and evaluation only); see `nutrition/MODEL_CARD.md`.

The subprojects are independent; commands must be run inside the corresponding subdirectory.

## Rules of each area (read before you change it)

Each area has its own guide, with what trips people up there. Read the one of every folder you change, and `web/AGENTS.md` for anything in the app.

| Guide | About |
| --- | --- |
| [`web/AGENTS.md`](./web/AGENTS.md) | The whole app: commands, sign-in and guests, data access, days and times, colors, dialogs, deleting, targets, units |
| [`web/components/dashboard/AGENTS.md`](./web/components/dashboard/AGENTS.md) | Today: its parts, the first step, frequent foods, a failed Quick Log |
| [`web/components/meal/AGENTS.md`](./web/components/meal/AGENTS.md) | Meal photos, the meal page, correcting a wrong guess |
| [`web/components/training/AGENTS.md`](./web/components/training/AGENTS.md) | Workouts: unfinished, finished, corrected, "last time" |
| [`web/components/history/AGENTS.md`](./web/components/history/AGENTS.md) | Record: earlier days, an entry's day and time, trends |
| [`web/components/ai-chat/AGENTS.md`](./web/components/ai-chat/AGENTS.md) | The coach's window and the links of its sources |
| [`web/lib/ai/AGENTS.md`](./web/lib/ai/AGENTS.md) | The coach's answers and safety, the order of the models and their free requests a day, Quick Log's parser |
| [`web/lib/plans/AGENTS.md`](./web/lib/plans/AGENTS.md) | Changing a plan in words, storing a change, today's workout |
| [`rag/AGENTS.md`](./rag/AGENTS.md) | Commands and settings of the knowledge base scripts |
| [`nutrition/README.md`](./nutrition/README.md) | The finished model research |

A new rule for an area goes into its guide, not here.

## Conventions

- After changing the frontend, run `npm run format` and `npm run typecheck`; after changing `rag/`, run `pytest` + `ruff check .`.
- Never commit any `.env` / `.env.local` (secrets).

## Local development setup

Copy the example environment file, add the required Supabase and Gemini credentials, and start the app on port 3000. The coach searches the index in `web/`, so nothing else has to run:

```bash
cp -n web/.env.local.example web/.env.local
cd web && npm run dev
```

For work on `rag/`, copy `rag/.env.example` to `rag/.env` and ingest the seed knowledge base once (see [`rag/AGENTS.md`](./rag/AGENTS.md)). On Windows, the executables of `rag/.venv` are in `Scripts`.

Common verification commands:

| Subproject | Command |
|--------|------|
| `rag/` tests and lint | `cd rag && ./.venv/bin/python -m pytest` and `./.venv/bin/ruff check .` |
| Frontend lint, format and types | `cd web && npm run lint && npm run format:check && npm run typecheck` |
| Quick Log save integrity | `cd web && npm run test:db` |
| Quick Log replay evaluation | `cd web && npm run eval:quicklog -- --subset` |
| Frontend build | `cd web && npm run build` |

See [`DEVELOPMENT.md`](./DEVELOPMENT.md) for platform-specific setup and troubleshooting.
