# R1: retrieval (2026-12-04)

Step R1 of the [December 4 revision](../../../docs/archive/nutrition-model-v2-plan.md#revision-december-4-the-model-picks-code-computes).
Gate: for at least 90% of dev mentions, an acceptable food is among the top 8 candidates. **Passed.**
The hybrid retriever scores 97 of 99 (98.0%, Wilson CI 92.9–99.4%). Without the alias list it scores 94 of 99.

```bash
python -m pipeline.catalog                       # data/build/catalog.jsonl: 12,701 foods
python -m eval.retrieval_set --set dev           # eval/sets/retrieval-dev.jsonl: 99 mentions
python -m eval.retrieval --set dev --no-aliases  # the table below
```

## What was built

- **Catalog** (`pipeline/catalog.py`): every FDC food in the three releases, minus infant, supplement,
  lab and processing forms. That leaves 12,701 foods, 11,824 of them with household portions.
  - Unlike the training table (`data/foods.py`), it keeps SR Legacy's generic foods. Most eval
    references point at them, so retrieval has to rank near-duplicates rather than avoid them.
- **Quantity parser** (`pipeline/quantity.py`): rules that turn "half a cup of dry rolled oats" into
  0.5, `cup`, "dry rolled oats". It is the non-LLM parse baseline for R2.
- **Retriever** (`pipeline/retrieve.py`): two retrievers, combined by reciprocal-rank fusion (k = 60)
  over each retriever's top 50.
  - BM25 over the cleaned descriptions.
  - `BAAI/bge-small-en-v1.5` embeddings (ONNX on CPU, via fastembed) over the same text.
  - An alias list adds FDC's words to everyday names ("coke" gets "cola" added).
  - Latency on this laptop's CPU, after a 2 s load: 6.7 ms median per query, 14 ms p95.
  - No GPU and no API.
- **Retrieval set** (`eval/retrieval_set.py`, `eval/sets/retrieval-dev.jsonl`): one row per food
  mention in `phrases-dev`. Unknown and vague rows are left out, and so are the three multi-food dish
  rows' combined phrases.
  - The three dish rows are split into one mention per food, as Quick Log's own split would give them.
  - **Acceptable foods** are the reference FDC food, plus catalog foods that meet three conditions:
    1. They contain every word the mention shares with the reference.
    2. Their naming segment says nothing that the reference's naming segment or the mention doesn't
       also say. So "Orange juice" isn't an orange, and "Noodles, egg" isn't an egg.
    3. Their kcal per 100 g is within 10% (or 5 kcal) of the reference.
  - Nine brand rows have no FDC reference. Their acceptable foods were chosen by hand, and the
    comments in the code say why.
  - Five rows got a few hand additions where FDC names the same food differently. For example, for
    "an americano", brewed coffee is acceptable.
  - Labelling: 85 rows by the rule, 9 by hand, 5 by the rule plus hand additions.

## Results on `retrieval-dev` (99 mentions)

The query is the parsed mention ("cherry tomatoes", not "10 cherry tomatoes").

| Retriever | Aliases | Top 1 | Top 3 | Top 8 [95% CI] | Top 20 | MRR |
| --- | --- | --- | --- | --- | --- | --- |
| BM25 | no | 59 | 76 | 87 [80.0, 92.9] | 93 | 0.699 |
| Embeddings | no | 58 | 79 | 88 [81.2, 93.7] | 95 | 0.709 |
| Hybrid | no | 61 | 81 | 94 [88.7, 97.8] | 95 | 0.734 |
| BM25 | yes | 63 | 83 | 94 [88.7, 97.8] | 97 | 0.752 |
| Embeddings | yes | 65 | 83 | 90 [83.6, 95.1] | 97 | 0.758 |
| **Hybrid** | **yes** | **67** | **90** | **97 [92.9, 99.4]** | **98** | **0.795** |

- **Query on the raw phrase instead of the mention** (hybrid): 93 / 99 with aliases, 91 without.
  Parsing the mention first is worth a few points, and the pipeline does it anyway.
- **On the 89 mentions from scored rows**, hybrid with aliases gets 88.
- **For comparison, the plan's first probe** (plain BM25 over every FDC description, raw phrase)
  found the exact reference food in the top 10 for 42 of 78 phrases. That's a stricter target: one
  exact food, not any acceptable one.

### Caveat: the alias list saw dev

Some aliases were written while reading dev phrases ("americano", "black coffee", "deli turkey",
"gatorade"). So the with-alias rows are optimistic. The no-alias hybrid row (94 / 99) is the clean
number, and it clears the gate by itself. `phrases-test` gets its retrieval set and its one look at R5.

### The two misses (hybrid, with aliases)

| Mention | Top candidates | Why it's a miss |
| --- | --- | --- |
| "toast" (from "avocado toast") | Bread, NS as to major flour, toasted; Bread, whole wheat, toasted | The reference is untoasted whole wheat bread. Toasted bread has about 20% more kcal per gram, which is outside the 10% band. Per slice it's about the same. Left as a miss rather than widening the gold set. |
| "greek yogurt" (from "greek yogurt with 1/4 cup granola") | Yogurt, Greek, NS as to type of milk… | The reference is nonfat. The phrase doesn't give the fat level, and the generic entry has more kcal per gram. |

Both are ambiguous mentions, not retrieval failures. Where the phrase is ambiguous, the selector's
choice and the end-to-end range score are what count.

## Input for R2: portions

For 89 of the 97 mentions with an acceptable food in the top 8, that food lists a household portion
matching the parsed unit (or the unit is a weight).

The other 8 need one of two things: the selector's portion choice, or a small unit normalisation.
- "pieces" vs "piece".
- "large drink" vs "large".
- "glass" vs "cup".
- "slice" for pizzas that list only whole-pizza sizes.
- The large-egg foods that came up have only "egg" and "cup" portions.

So R2's portion step needs a unit synonym map before any model sees the candidates.

Cost: $0 (all local, on CPU).
