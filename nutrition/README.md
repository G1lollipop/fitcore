# nutrition/: FitCore nutrition model v2

Data, evaluation, training and serving for the model that turns one food phrase
("3 eggs") into items with grams and macros. Plan and success criteria:
[`docs/nutrition-model-v2-plan.md`](../docs/nutrition-model-v2-plan.md). Every reported
number must reproduce from a command in this file and a committed config.

Status: **Phase 0** (skeleton, data download). Nothing is trained or served yet.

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
| `data/` | Download and dataset-building scripts; `raw/` is gitignored |
| `eval/` | Frozen test sets, harness and scorer (Phase 1) |
| `train/`, `serve/` | Modal training and vLLM serving (Phases 4–5) |
| `tests/` | Unit tests with tiny FDC fixtures |
