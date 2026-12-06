"""Selector training data (plan step R3): the select step's question with a code-made answer.

    python -m data.make_selector        # writes data/build/selector-v1/{train,val}.jsonl + stats.json

Each example is the zero-shot select prompt (``pipeline.prompts.SELECT_SYSTEM`` + one question with
the real retriever's top 8 candidates) and the reply the selector should give. Three kinds:

  specific  From a single-food train-v0.2 spec. The phrase names the food the way the template
            wrote it ("3 slices of sandwich steak beef"), so the gold food and portion are the
            spec's own. If the retriever misses the gold food, it replaces a random candidate.
            Most of these have the gold food at rank 1, so only ``rank1_keep`` of those are kept.
  generic   The same spec's food said plainly: the naming segment of its description, sometimes
            with its cooking word ("salmon", "baked salmon"). The answer is
            ``pipeline.preference.preferred`` over the retrieved candidates: plainest entry, no
            "NFS" or added fat, cooked for meat, fish, legumes and grains. This teaches the choice
            the untuned selectors got wrong in R2b.
  none      A specific or generic example with every candidate named like the mention removed
            and refilled from deeper retriever ranks; the answer is {"pick": "none"}.

Portions: weights and volumes get "portion": null (code converts them). A count or a household
unit gets the letter of the gold portion among those shown (``prompts.shown_portions``); an example
whose gold portion isn't shown is dropped rather than guessed.

Leakage: specs come from train-v0.2's train and val splits, so held-out foods are never a gold
food, and generic answers that land on a held-out food are dropped. Every question is checked
against all eval phrases with the same near-duplicate test as ``data.make_examples``.
"""

from __future__ import annotations

import hashlib
import json
import random
import re
from collections import Counter

from data.foods import BUILD_DIR
from data.foods import read as read_foods
from data.make_examples import CONFIG as SPEC_CONFIG
from data.make_examples import eval_phrases, heldout_ids, near_duplicate, normalize
from pipeline.catalog import CATALOG_VERSION, Entry, load
from pipeline.compute import VOLUME_ML, WEIGHT_G, _portion_key, norm_unit, rule_portion
from pipeline.preference import content_words, head_words, preferred
from pipeline.prompts import LETTERS, MAX_CANDIDATES, SELECT_SYSTEM, select_question, shown_portions
from pipeline.quantity import parse as rule_parse
from pipeline.retrieve import Retriever

CONFIG = {
    "version": "selector-v1",
    "seed": 20261204,
    "specs": "train-v0.2",
    "rank1_keep": 0.4,  # share of specific examples kept when the gold food is already rank 1
    "generic_per_mention": 4,  # cap on examples per generic mention (unit and qty vary)
    "cook_word_share": 0.4,  # generic mentions that keep the description's cooking word
    "none_share": 0.10,
    "near_dup_jaccard": 0.8,
    "backfill_depth": 100,
}
OUT_DIR = BUILD_DIR / CONFIG["version"]
COOK_WORDS = ("grilled", "baked", "roasted", "boiled", "fried", "steamed", "scrambled", "broiled", "poached")
WEIGHT_KINDS = {"grams", "ounces"}
# A naming segment made only of these ("Fish, white, ...") is not a food name.
DESCRIPTORS = {
    "white", "red", "green", "black", "yellow", "brown", "pink", "dark", "light", "sweet", "dry",
    "regular", "plain", "mixed", "whole", "fresh", "small", "large", "medium", "baby", "wild",
}  # fmt: skip


def _hash01(text: str) -> float:
    return int(hashlib.sha256(text.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


def generic_mention(e: Entry, rng: random.Random) -> str | None:
    """The plain name of ``e``: its naming segment, sometimes with its cooking word."""
    segs = [s.strip() for s in e.description.split(",") if s.strip()]
    name = next(
        (s for s in segs if head_words(s) and s.lower().rstrip("s") not in ("fish", "beverage")), None
    )
    if not name or re.search(r"[A-Z]{3,}|\d|\(", name) or content_words(name) <= DESCRIPTORS:
        return None  # brands, sizes and asides aren't plain names
    name = name.lower()
    cook = next((w for w in COOK_WORDS if re.search(rf"\b{w}\b", e.description.lower())), None)
    if cook and cook not in name and rng.random() < CONFIG["cook_word_share"]:
        name = f"{cook} {name}"
    return name


def portion_label(entry: Entry, mention: str, unit: str | None, gold_unit: str | None, gold_g: float | None):
    """The portion letter for the answer, None for a weight or volume, or False if it can't be labelled."""
    u = norm_unit(unit)
    if u in WEIGHT_G or u in VOLUME_ML:
        return None
    shown = shown_portions(entry, mention, unit)
    if gold_unit is not None and gold_g is not None:  # specific: the spec's own portion
        gu = norm_unit(gold_unit)
        for j, p in enumerate(shown):
            if norm_unit(p.unit) == gu and abs(p.grams - gold_g) <= 0.01 * gold_g:
                return LETTERS[j]
        return False
    if u:  # generic with a unit: only a listed portion that names it
        raw = unit.lower().strip()
        for j, p in enumerate(shown):
            if _portion_key(p, raw, u, set()) <= 2:
                return LETTERS[j]
        return False
    p = rule_portion(None, mention, entry)
    return LETTERS[shown.index(p)] if p in shown else False


def question(mention: str, qty: float, unit: str | None, cands: list[Entry], answer: dict) -> dict:
    return {
        "prompt": [
            {"role": "system", "content": SELECT_SYSTEM},
            {"role": "user", "content": select_question(mention, qty, unit, cands)},
        ],
        "completion": [{"role": "assistant", "content": json.dumps(answer)}],
    }


def make_none(ex: dict, retriever: Retriever) -> dict | None:
    """The same question with every candidate named like the mention gone."""
    said = content_words(ex["mention"])
    gold = ex["gold_fdc_id"]

    def named(e: Entry) -> bool:
        return e.fdc_id == gold or bool(head_words(e.description) & said)

    deep = [h.entry for h in retriever.search(ex["mention"], CONFIG["backfill_depth"])]
    cands = [e for e in deep if not named(e)][:MAX_CANDIDATES]
    if len(cands) < MAX_CANDIDATES:
        return None
    return {
        **{k: ex[k] for k in ("spec_id", "mention", "qty", "unit")},
        "kind": "none",
        "candidates": [c.fdc_id for c in cands],
        "gold_fdc_id": None,
        **question(ex["mention"], ex["qty"], ex["unit"], cands, {"pick": "none"}),
    }


def build(
    split: str, retriever: Retriever, held: set[int], evals: list[list[str]], stats: Counter
) -> list[dict]:
    rng = random.Random(f"{CONFIG['seed']}:{split}")
    by_id = {e.fdc_id: e for e in load()}
    specs = [
        json.loads(line) for line in (BUILD_DIR / f"{split}.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    out, generic_seen = [], Counter()
    for spec in specs:
        items = spec["target"].get("items") or []
        if spec["kind"] in ("multi", "unknown") or len(items) != 1 or len(spec["fdc_ids"]) != 1:
            stats["skip_not_single"] += 1
            continue
        gold = by_id.get(spec["fdc_ids"][0])
        if gold is None:
            stats["skip_gold_not_in_catalog"] += 1
            continue
        parsed, target = rule_parse(spec["phrase"]), items[0]
        if abs(parsed.qty - target["qty"]) > 0.01 * target["qty"]:
            stats["skip_parse_mismatch"] += 1
            continue
        qty, unit = parsed.qty, parsed.unit
        weight = spec["kind"] in WEIGHT_KINDS

        # specific
        cands = [h.entry for h in retriever.search(parsed.mention, MAX_CANDIDATES)]
        ids = [c.fdc_id for c in cands]
        if gold.fdc_id in ids:
            rank = ids.index(gold.fdc_id)
        else:
            rank = rng.randrange(MAX_CANDIDATES)
            cands[rank] = gold
            stats["specific_gold_inserted"] += 1
        per_unit = None if weight else target["grams"] / target["qty"]
        letter = portion_label(gold, parsed.mention, unit, None if weight else target["unit"], per_unit)
        if letter is False:
            stats["skip_specific_portion_not_shown"] += 1
        elif rank == 0 and rng.random() >= CONFIG["rank1_keep"]:
            stats["skip_specific_rank1_sampled_out"] += 1
        else:
            out.append(
                {
                    "spec_id": spec["id"],
                    "kind": "specific",
                    "mention": parsed.mention,
                    "qty": qty,
                    "unit": unit,
                    "candidates": [c.fdc_id for c in cands],
                    "gold_fdc_id": gold.fdc_id,
                    "gold_rank": rank + 1,
                    **question(parsed.mention, qty, unit, cands, {"pick": rank + 1, "portion": letter}),
                }
            )

        # generic
        mention = generic_mention(gold, rng)
        if mention is None:
            stats["skip_generic_no_plain_name"] += 1
            continue
        key = mention
        if generic_seen[key] >= CONFIG["generic_per_mention"]:
            stats["skip_generic_cap"] += 1
            continue
        g_cands = [h.entry for h in retriever.search(mention, MAX_CANDIDATES)]
        idx = preferred(mention, g_cands)
        if idx is None:
            stats["skip_generic_no_preferred"] += 1
            continue
        pick = g_cands[idx]
        if pick.fdc_id in held:
            stats["skip_generic_heldout_pick"] += 1
            continue
        letter = portion_label(pick, mention, unit, None, None)
        if letter is False:
            stats["skip_generic_portion_unknown"] += 1
            continue
        generic_seen[key] += 1
        out.append(
            {
                "spec_id": spec["id"],
                "kind": "generic",
                "mention": mention,
                "qty": qty,
                "unit": unit,
                "candidates": [c.fdc_id for c in g_cands],
                "gold_fdc_id": pick.fdc_id,
                "gold_rank": idx + 1,
                **question(mention, qty, unit, g_cands, {"pick": idx + 1, "portion": letter}),
            }
        )

    nones = []
    for ex in out:
        if rng.random() < CONFIG["none_share"]:
            n = make_none(ex, retriever)
            if n is None:
                stats["skip_none_too_few"] += 1
            else:
                nones.append(n)
    out += nones

    kept = []
    for ex in out:
        text = " ".join(str(x) for x in (f"{ex['qty']:g}", ex["unit"] or "", ex["mention"]))
        norm = normalize(text)
        if any(near_duplicate(norm, ev, CONFIG["near_dup_jaccard"]) for ev in evals):
            stats["dropped_near_eval"] += 1
            continue
        ex["id"] = f"{CONFIG['version']}-{split}-{len(kept):06d}"
        kept.append(ex)
    return kept


def main() -> None:
    foods = read_foods()
    eval_rows = eval_phrases()
    held = heldout_ids(foods, eval_rows, SPEC_CONFIG["heldout_food_share"])
    evals = [normalize(r["phrase"]) for r in eval_rows]
    retriever = Retriever()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    report: dict = {"config": CONFIG, "catalog": CATALOG_VERSION, "eval_phrases_checked": len(evals)}
    for split in ("train", "val"):
        stats: Counter = Counter()
        rows = build(split, retriever, held, evals, stats)
        path = OUT_DIR / f"{split}.jsonl"
        with path.open("w", encoding="utf-8", newline="\n") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
        kinds = Counter(r["kind"] for r in rows)
        ranks = Counter(r.get("gold_rank") for r in rows if r["kind"] != "none")
        portions = Counter(
            "null" if json.loads(r["completion"][0]["content"]).get("portion") is None else "letter"
            for r in rows
            if r["kind"] != "none"
        )
        report[split] = {
            "n": len(rows),
            "kinds": dict(kinds),
            "gold_rank": dict(sorted(ranks.items())),
            "portion": dict(portions),
            "distinct_gold_foods": len({r["gold_fdc_id"] for r in rows if r["gold_fdc_id"]}),
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "skips": dict(sorted(stats.items())),
        }
        print(split, json.dumps({k: v for k, v in report[split].items() if k != "skips"}))
        print("  skips", dict(sorted(stats.items())))
    (OUT_DIR / "stats.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
