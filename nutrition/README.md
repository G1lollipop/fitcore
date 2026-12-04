# nutrition/: FitCore nutrition model v2

Data, evaluation, training and serving for the model that turns one food phrase
("3 eggs") into items with grams and macros. Plan and success criteria:
[`docs/nutrition-model-v2-plan.md`](../docs/nutrition-model-v2-plan.md). Every reported
number must reproduce from a command in this file and a committed config.

Status: **Phase 1** done (`phrases-v1` frozen 2026-12-03: 112 dev, 166 test); **Phase 2** baselines done
([`eval/results/phase2-baselines.md`](eval/results/phase2-baselines.md)); **Phase 3**
(template training data v0.1, see [`DATASHEET.md`](DATASHEET.md)). Nothing is trained or served yet.

## Evaluation

```bash
python -m eval.build_sets draft     # specs → drafts + review sheet (eval/drafts/README.md)
python -m eval.build_sets freeze    # after review → eval/sets/phrases-{dev,test}.jsonl + MANIFEST
python -m eval.run --backend v1 --set dev                      # production Modal endpoint
python -m eval.run --backend gemini --set dev                  # gemini-3.5-flash-lite (--model to change)
python -m eval.score --set dev --pred A.jsonl --pred B.jsonl   # B vs A, paired
```

- Harness: [`eval/run.py`](eval/run.py). Raw replies are cached in `eval/cache/` (gitignored) by backend,
  model, prompt version and phrase, so re-runs are free and interrupted runs resume. Provider failures
  (429/503/timeouts) are retried and never written as predictions. Predictions and a `.meta.json` with
  counts go to `eval/results/predictions/`. The Gemini key is read from `GOOGLE_AI_STUDIO_API_KEY`
  (environment or `web/.env.local`); Gemini's free daily quota is shared with production.
- The prompt for prompted baselines is [`common/prompt.py`](common/prompt.py) (version `p1`).

- Phrase specs: [`eval/specs/phrases.py`](eval/specs/phrases.py). References are FDC ids plus a household
  portion or weight; kcal ranges are computed, never typed in.
- Scorer: [`eval/score.py`](eval/score.py). In-range rate with Wilson 95% CIs (also per category), kcal
  MAE with a bootstrap CI, `unknown` precision and recall, the false-`unknown` rate, and for each pair
  of backends the paired difference with a bootstrap CI plus an exact McNemar test.
- `phrases-test` is run only at milestones (plan, Phase 1).

## Setup

Python 3.11+ (developed on 3.14). No GPU or CUDA locally: torch, vLLM and Unsloth live only
inside pinned Modal images.

```bash
cd nutrition
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt        # Windows
# .venv/bin/pip install -r requirements.txt          # macOS/Linux
.venv/Scripts/modal setup                             # one-time Modal login (browser)
```

## Data

USDA FoodData Central (public domain, CC0) is the only source of labels.

```bash
python data/fetch_fdc.py           # download + extract into data/raw/ (gitignored)
python data/fetch_fdc.py --verify  # check files against the pinned SHA-256s, no network
```

[`data/fdc_sources.json`](data/fdc_sources.json) pins the release, size and SHA-256 of each file:

| Key | Release | Foods with all four macros |
| --- | --- | --- |
| `foundation` | Foundation Foods, 2026-10-29 | 429 |
| `sr_legacy` | SR Legacy, 2018-04 | 7,793 |
| `survey_fndds` | FNDDS (survey foods), 2024-10-31 | 5,431 |

[`common/fdc.py`](common/fdc.py) loads them into one foods table (macros per 100 g) and one
portions table ("1 large" = 50 g); its docstring lists the per-release quirks it handles.
Labels are only ever computed as grams × per-gram values (`label_for`).

Training data (details and counts in [`DATASHEET.md`](DATASHEET.md)):

```bash
python -m data.foods          # food table -> data/build/foods.jsonl
python -m data.make_examples  # template examples with computed labels -> data/build/
```

**NutriBench** (evaluation only) is CC BY-NC-SA 4.0. It is not redistributed here: the eval
set stores the sampled example ids and a hash, and a script downloads the rows.

## Tests and lint

```bash
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m ruff check . && .venv/Scripts/python -m ruff format --check .
```

On the Windows dev machine, add `-p no:cacheprovider --basetemp=<a new temp path>` to pytest.

## Layout

| Path | Contents |
| --- | --- |
| `common/schema.py` | Output contract (`Prediction`, `Item`), schema and prompt versions, JSON schema for constrained decoding |
| `common/fdc.py` | FDC loaders and label computation |
| `data/` | Download, food table (`foods.py`) and example generator (`make_examples.py`); `raw/` and `build/` are gitignored |
| `eval/` | Frozen test sets, harness and scorer (Phase 1) |
| `train/`, `serve/` | Modal training and vLLM serving (Phases 4–5) |
| `tests/` | Unit tests with tiny FDC fixtures |
