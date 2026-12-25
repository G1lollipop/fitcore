# FitCore web

The app: Next.js 16, React 19 and TypeScript. Today is for logging and training, Record holds the history, and the coach answers questions. [Live app](https://fitcore-web-eight.vercel.app/) · [What to try](../docs/demo.md)

## How a request travels

```mermaid
flowchart LR
    Browser["Next.js app"] -->|"sign-in"| Auth[("Supabase Auth")]
    Browser -->|"all data"| Actions["Server actions"]
    Browser -->|"question, streamed answer"| Chat["/api/ai/chat"]
    Actions --> Data[("Supabase Postgres")]
    Actions --> QuickLog["Quick Log: one Gemini request"]
    Actions --> Photo["Meal photo: one Gemini vision call"]
    Chat --> Context["The user's own data, read only"]
    Chat --> Agent["Coach agent"]
    Agent --> Retrieve["Search in research-index/"]
```

- **Data** goes through server actions, which find the signed-in user on the server. Components never read the database.
- **Quick Log** takes one sentence. Gemini splits it and estimates each food; the server checks every number before it saves.
- **Meal photos** have an action of their own. An unsure result is checked by the user before it is saved.
- **The coach** reads the user's data and searches [the research index](../docs/research-index.md). It cannot write logs or plans.

When Gemini cannot answer, the calls follow the [model fallback](../DEVELOPMENT.md#model-fallback).

## Where things are

| Folder                       | What it holds                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------- |
| `app/`                       | Pages, `actions/` (server actions) and the coach's API route                      |
| `components/`, `hooks/`      | The interface                                                                     |
| `lib/ai/`                    | Models, parser, coach and safety rules ([guide](./lib/ai/README.md))              |
| `lib/plans/`, `lib/metrics/` | Plan changes, targets and other rules in plain code                               |
| `research-index/`            | The index the coach searches, built by `scripts/build-research-index.mjs`         |
| `supabase/`                  | Migrations and database tests ([read this first](../docs/supabase-operations.md)) |

## Run and test

See [Set up the app](../DEVELOPMENT.md#set-up-the-app), [environment variables](../DEVELOPMENT.md#environment-variables) and [tests](../DEVELOPMENT.md#tests). For evaluations, see the [evaluation guide](../docs/evaluation.md).

[`public/quick-log-demo.html`](./public/quick-log-demo.html) is an older offline page with fixed examples. It shows the design and the Qwen step from before December 2026, not the app of today.
