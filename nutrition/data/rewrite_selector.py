"""Selector data with realistic mentions (plan step R6.3): selector-v2 rewritten into selector-v4.

    python -m data.rewrite_selector            # rewrites on Modal (Qwen3.5-9B, cached), then builds
    python -m data.rewrite_selector --dry-run  # first 40 mentions only, nothing written to data/build

R5 found the LoRA selector drops to 55% alone on mentions phrased unlike its training data: R3's
mentions are FDC's own words ("sprouted wheat toasted bread", "chickpeas from dried"). Here a model
rewrites each distinct mention the way people type it ("toasted sprouted wheat bread", "chickpeas
cooked from dry"). Labels are kept: no model chooses a food or a portion.

Each example is then rebuilt the way the R6.0 pipeline asks (eval/pipeline_run.py):
- a rewrite that fails ``faithful`` (drops or adds a word that changes the food, or shares no word
  with the original) is not used: the example keeps its original mention;
- the mention is the rewrite's canonical form (``canonical_mention``), and the quantity shown is 1;
- candidates are retrieved again for it (``candidates_for``). If the gold food is missing, it
  replaces the last candidate, as R3 did for specific examples, unless the rewrite shares no word
  with the original (then the rewrite may name another food, and the example is dropped);
- the gold portion keeps its identity: the letter is re-found among the new prompt's portions, and
  the example is dropped if it isn't shown;
- "none" examples are rebuilt with v3's strict rule (``data.rebalance_selector.strict_none``).

Consistency rule (R6.3): one entry per food. Examples that share a canonical mention but name
different gold foods keep the most common one; the rest are dropped.

Leakage: a rewrite close to the mention of any eval phrase (phrases-v1 dev and test, phrases-v2) is
dropped, by ``data.make_examples.near_duplicate`` on normalized words.

selector-v5 (R6.4, ``--version selector-v5``): v4 with one label fix. A generic example whose gold
food leaves out a usual part of the dish the mention didn't ask to leave out ("pot pie" -> "Pot pie,
no meat"; ``pipeline.preference.removed``) is relabelled with the corrected policy over its new
candidates, and its portion is chosen as R3 chose it (``data.make_selector.portion_label``).

Writes data/build/selector-v4/{train,val}.jsonl + stats.json, data/rewrites-r6.3.jsonl (every
rewrite, committed), and a 50-row spot-check sheet, eval/drafts/r6-3-rewrites-review.csv.
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import re
from collections import Counter, defaultdict
from pathlib import Path

from data.foods import BUILD_DIR
from data.make_examples import near_duplicate, normalize
from data.make_selector import portion_label, question
from data.rebalance_selector import strict_none
from pipeline.catalog import catalog_words, load
from pipeline.preference import content_words
from pipeline.prompts import LETTERS, select_question, shown_portions
from pipeline.quantity import parse as rule_parse
from pipeline.retrieve import Retriever

EVAL_DIR = Path(__file__).resolve().parents[1] / "eval"
# The model's rewrites, committed so selector-v4 rebuilds without Modal. Only mentions missing here
# are sent to the rewriter.
REWRITES = Path(__file__).resolve().parent / "rewrites-r6.3.jsonl"
CONFIG = {
    "version": "selector-v4",
    "source": "selector-v2",
    "rewriter": "qwen3.5-9b",
    "seed": 20261210,
    "near_dup_jaccard": 0.8,
    "backfill_depth": 300,
    "spot_check": 50,
}

REWRITE_SYSTEM = """You rewrite a food name from a USDA database the way a person types it into a food-logging app.

Rules:
- Keep the same food and every detail that changes its nutrition: cooking method, fat level or lean
  percentage, flavor, sweetened or not, variety, brand, raw or cooked, with or without skin.
- Drop database bookkeeping: "commercially prepared", "ready-to-heat", "NFS", "NS as to", "prepared
  from recipe", inverted order ("bread, wheat" -> "wheat bread").
- Use everyday words and word order. Lowercase. Short forms people use are fine (w/, bbq, pb, oj).
- No quantity, size or unit: those are logged separately.
- If it already reads the way people type, return it unchanged.
Reply with the rewritten food name only, one line."""  # noqa: E501 (the prompt is cached by its exact text)

# Hand-written examples, in the style of R3's mentions; none is an eval phrase.
REWRITE_SHOTS = [
    ("sprouted wheat toasted bread", "toasted sprouted wheat bread"),
    ("commercially prepared whole-wheat bread", "whole wheat bread"),
    ("chocolate-coated cookie with peanut butter filling", "chocolate covered pb cookie"),
    ("chickpeas from dried", "chickpeas cooked from dry"),
    ("ground beef 85% lean meat / 15% fat", "85/15 ground beef"),
    ("yogurt greek plain nonfat", "plain nonfat greek yogurt"),
    ("roasted chicken breast meat only", "roasted chicken breast, no skin"),
    ("broccoli", "broccoli"),
]


def rewrite_messages(mention: str) -> list[dict]:
    msgs = [{"role": "system", "content": REWRITE_SYSTEM}]
    for src, dst in REWRITE_SHOTS:
        msgs += [{"role": "user", "content": src}, {"role": "assistant", "content": dst}]
    msgs.append({"role": "user", "content": mention})
    return msgs


def clean_rewrite(text: str | None, original: str) -> str | None:
    """The rewrite, or None if it is unusable: empty, several lines, a new number, or too long."""
    if not text:
        return None
    t = text.strip().splitlines()[0].strip().strip("\"'`").rstrip(".").strip().lower()
    t = re.sub(r"\s+", " ", t)
    if not t or len(t.split()) > 12 or len(t) > 90:
        return None
    if set(re.findall(r"\d+", t)) - set(re.findall(r"\d+", original)):
        return None  # a quantity or size crept in
    return t


# Words that change what the food is. A rewrite must keep each one the original has, and add none:
# "pre-sweetened iced tea" -> "unsweetened iced tea" or "meatless pasta" -> "pasta" flips the label.
# Each group is one meaning; the patterns match its spellings.
MEANING_WORDS = {
    "unsweetened": r"unsweetened|no sugar|sugar[- ]free|without sugar",
    "sweetened": r"(?<!un)sweetened|with sugar",
    "nonfat": r"non-?fat|fat[- ]free|skim",
    "lowfat": r"low[- ]?fat|reduced[- ]fat|light|lite|\d+% fat|part[- ]skim",
    "decaf": r"decaf",
    "diet": r"\bdiet\b|zero[- ]calorie|sugar[- ]free",
    "meatless": r"meatless|no meat|without meat|vegetarian|vegan|meat substitute",
    "lean": r"\blean\b",
    "whole grain": r"whole[- ]grain|whole[- ]wheat",
    "skin": r"\bskin\b|peel|with skin",
    "no skin": r"skinless|without skin|no skin|meat only",
    "raw": r"\braw\b",
    "fried": r"fried",
    "breaded": r"breaded|battered|coated",
    "salted": r"(?<!un)salted|with salt",
    "unsalted": r"unsalted|no salt|without salt",
    "drink": r"\bdrinks?\b|cocktail",  # "fruit juice drink" is not "fruit juice"
    # Size words name the portion the label kept (owner, R6.3 spot check: "miniature ... crackers").
    "size": r"miniature|\bmini\b|single[- ]serv|individual|snack[- ]size|fun[- ]size|jumbo|king[- ]size",
}


# Rewrites the spot check found unfaithful that no rule catches: they keep the original mention.
REVIEWED_UNFAITHFUL = {
    "bagels of thick crust cheese white pizza with vegetables",  # -> "... pizza bagels": another food
}


def faithful(original: str, rewrite: str) -> bool:
    """Whether a rewrite keeps the food: every meaning word kept, none added, and one word of the
    original kept whole (a plural or 5-letter stem counts; "chop" -> "chopped" does not)."""
    o, r = original.lower(), rewrite.lower()
    if o in REVIEWED_UNFAITHFUL and r != o:
        return False
    for pattern in MEANING_WORDS.values():
        if bool(re.search(pattern, o)) != bool(re.search(pattern, r)):
            return False

    def stem(w: str) -> str:
        return re.sub(r"(es|s)$", "", w) if len(w) > 3 else w

    said = {stem(w) for w in re.findall(r"[a-z]+", o) if len(w) > 2}
    kept = {stem(w) for w in re.findall(r"[a-z]+", r) if len(w) > 2}
    return bool(said & kept) or any(
        len(a) >= 5 and len(b) >= 5 and a[:5] == b[:5] for a in said for b in kept
    )


def eval_mentions() -> list[list[str]]:
    """Normalized mentions of every eval phrase: phrases-v1 dev and test, phrases-v2 test."""
    out = []
    for path in [EVAL_DIR / "sets" / "phrases-dev.jsonl", EVAL_DIR / "sets" / "phrases-test.jsonl",
                 EVAL_DIR / "sets" / "v2" / "phrases-test.jsonl"]:  # fmt: skip
        for line in path.read_text(encoding="utf-8").splitlines():
            phrase = json.loads(line)["phrase"]
            out.append(normalize(rule_parse(phrase).mention))
            out.append(normalize(phrase))
    return [m for m in out if m]


def old_portion(ex: dict, by_id: dict):
    """The Portion object the original answer's letter named, None for a weight, or False if the
    stored prompt can't be reproduced (then the letter can't be trusted)."""
    cands = [by_id[i] for i in ex["candidates"]]
    if select_question(ex["mention"], ex["qty"], ex["unit"], cands) != ex["prompt"][-1]["content"]:
        return False
    ans = json.loads(ex["completion"][0]["content"])
    if ans.get("portion") is None:
        return None
    entry = by_id[ex["gold_fdc_id"]]
    shown = shown_portions(entry, ex["mention"], ex["unit"])
    j = LETTERS.index(ans["portion"])
    return shown[j] if j < len(shown) else False


def rebuild(ex: dict, new: str, retriever, by_id: dict, vocab, stats: Counter) -> dict | None:
    from eval.pipeline_run import candidates_for

    key, cands = candidates_for(new, ex["unit"], retriever, vocab)
    base = {
        "spec_id": ex["spec_id"],
        "source_id": ex["id"],
        "kind": ex["kind"],
        "original_mention": ex["mention"],
        "rewrite": new,
        "mention": key,
        "qty": 1.0,
        "logged_qty": ex["qty"],
        "unit": ex["unit"],
    }
    if ex["kind"] == "none":
        n = strict_none({**ex, "mention": key, "qty": 1.0, "gold_fdc_id": None}, retriever,
                        CONFIG["backfill_depth"], by_id)  # fmt: skip
        if n is None:
            stats["drop_none_too_few"] += 1
            return None
        return {**base, **{k: n[k] for k in ("candidates", "gold_fdc_id", "prompt", "completion")}}

    portion = old_portion(ex, by_id)
    if portion is False:
        stats["drop_old_letter_unverifiable"] += 1
        return None
    gold = by_id[ex["gold_fdc_id"]]
    ids = [c.fdc_id for c in cands]
    if CONFIG.get("relabel_removed") and ex["kind"] == "generic":
        from pipeline.preference import preferred, removed

        if removed(gold, content_words(ex["mention"])):
            idx = preferred(ex["mention"], cands)
            if idx is None or removed(cands[idx], content_words(ex["mention"])):
                stats["drop_removed_label_no_alternative"] += 1
                return None
            letter = portion_label(cands[idx], key, ex["unit"], None, None)
            if letter is False:
                stats["drop_relabel_portion_unknown"] += 1
                return None
            stats["relabel_removed"] += 1
            answer = {"pick": idx + 1, "portion": letter}
            return {
                **base,
                "relabelled_from": gold.fdc_id,
                "candidates": ids,
                "gold_fdc_id": cands[idx].fdc_id,
                "gold_rank": idx + 1,
                **question(key, 1.0, ex["unit"], cands, answer),
            }
    if gold.fdc_id not in ids:
        if not content_words(new) & content_words(ex["mention"]):
            stats["drop_gold_lost_no_shared_word"] += 1
            return None
        cands = [*cands[:-1], gold] if len(cands) >= 8 else [*cands, gold]
        stats["gold_inserted"] += 1
    rank = [c.fdc_id for c in cands].index(gold.fdc_id)
    old = json.loads(ex["completion"][0]["content"])
    answer = {"pick": rank + 1, "portion": None}
    if portion is not None:
        shown = shown_portions(gold, key, ex["unit"])
        match = [j for j, p in enumerate(shown) if p.label == portion.label and p.grams == portion.grams]
        if not match:
            stats["drop_portion_not_shown"] += 1
            return None
        answer["portion"] = LETTERS[match[0]]
    if "grams" in old:
        answer["grams"] = old["grams"]
    return {
        **base,
        "candidates": [c.fdc_id for c in cands],
        "gold_fdc_id": gold.fdc_id,
        "gold_rank": rank + 1,
        **question(key, 1.0, ex["unit"], cands, answer),
    }


def one_entry_per_food(rows: list[dict], stats: Counter) -> list[dict]:
    """Keep, per canonical mention, only the examples naming its most common gold food."""
    golds: dict[str, Counter] = defaultdict(Counter)
    for r in rows:
        if r["kind"] != "none":
            golds[r["mention"]][r["gold_fdc_id"]] += 1
    keep_gold = {m: c.most_common(1)[0][0] for m, c in golds.items()}
    stats["mentions_with_conflicting_golds"] = sum(len(c) > 1 for c in golds.values())
    out = [r for r in rows if r["kind"] == "none" or r["gold_fdc_id"] == keep_gold[r["mention"]]]
    stats["drop_consistency"] = len(rows) - len(out)
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--version", default="selector-v4", choices=["selector-v4", "selector-v5"])
    args = ap.parse_args()
    CONFIG["version"] = args.version
    CONFIG["relabel_removed"] = args.version == "selector-v5"
    from pipeline.llm import VLLM

    src = BUILD_DIR / CONFIG["source"]
    splits = {s: [json.loads(x) for x in (src / f"{s}.jsonl").read_text(encoding="utf-8").splitlines()]
              for s in ("train", "val")}  # fmt: skip
    mentions = list(dict.fromkeys(r["mention"] for rows in splits.values() for r in rows))
    if args.dry_run:
        mentions = mentions[:40]
    saved = {}
    if REWRITES.exists():
        saved = {
            r["mention"]: r["raw"] for r in map(json.loads, REWRITES.read_text(encoding="utf-8").splitlines())
        }
    todo = [m for m in mentions if m not in saved]
    llm = VLLM(CONFIG["rewriter"])
    if todo:
        saved.update(zip(todo, llm.batch([rewrite_messages(m) for m in todo]), strict=True))
    rewrites = {m: clean_rewrite(saved[m], m) for m in mentions}
    if args.dry_run:
        for m in mentions:
            print(f"{m!r:60} -> {rewrites[m]!r}")
        return 0

    by_id = {e.fdc_id: e for e in load()}
    retriever, vocab = Retriever(), catalog_words()
    leaks = eval_mentions()
    out_dir = BUILD_DIR / CONFIG["version"]
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {"config": CONFIG, "rewriter_stats": llm.stats}
    for split, rows in splits.items():
        stats: Counter = Counter()
        built = []
        for ex in rows:
            new = rewrites[ex["mention"]]
            if new is None:
                stats["rewrite_unusable_kept_original"] += 1
                new = ex["mention"].lower()
            elif not faithful(ex["mention"], new):
                stats["rewrite_unfaithful_kept_original"] += 1
                new = ex["mention"].lower()
            stats["rewrite_unchanged"] += new == ex["mention"].lower()
            norm = normalize(new)
            if any(near_duplicate(norm, e, CONFIG["near_dup_jaccard"]) for e in leaks):
                stats["drop_near_eval_phrase"] += 1
                continue
            r = rebuild(ex, new, retriever, by_id, vocab, stats)
            if r is not None:
                r["id"] = f"{CONFIG['version']}-{split}-{len(built):06d}"
                built.append(r)
        built = one_entry_per_food(built, stats)
        random.Random(CONFIG["seed"]).shuffle(built)
        with (out_dir / f"{split}.jsonl").open("w", encoding="utf-8", newline="\n") as fh:
            for r in built:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
        report[split] = {
            "source": len(rows),
            "n": len(built),
            "kinds": dict(Counter(r["kind"] for r in built)),
            "gold_rank": dict(sorted(Counter(str(r.get("gold_rank", "none")) for r in built).items())),
            **dict(sorted(stats.items())),
        }
    with REWRITES.open("w", encoding="utf-8", newline="\n") as fh:
        for m, t in rewrites.items():
            row = {"mention": m, "raw": saved[m], "rewrite": t, "faithful": bool(t) and faithful(m, t)}
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    (out_dir / "stats.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    train = [json.loads(x) for x in (out_dir / "train.jsonl").read_text(encoding="utf-8").splitlines()]
    # Sampled by v2's stable ids, so a rebuild keeps (nearly) the same rows and their decisions.
    by_source = sorted(train, key=lambda r: r["source_id"])
    sample = random.Random(CONFIG["seed"]).sample(by_source, CONFIG["spot_check"])
    if CONFIG["relabel_removed"]:  # the rewrite spot check belongs to v4; list v5's relabels instead
        for r in train:
            if "relabelled_from" in r:
                print(f"relabel: {r['original_mention']!r}: {by_id[r['relabelled_from']].description!r}"
                      f" -> {by_id[r['gold_fdc_id']].description!r}")  # fmt: skip
        print(json.dumps({k: v for k, v in report.items() if k != "config"}, indent=2))
        return 0
    sheet = EVAL_DIR / "drafts" / "r6-3-rewrites-review.csv"
    decided = {}  # a rebuild keeps the decisions on rows whose wording didn't change
    if sheet.exists():
        with sheet.open(encoding="utf-8-sig", newline="") as fh:
            decided = {(r["source_id"], r["original_mention"], r["rewrite"]): r for r in csv.DictReader(fh)}
    with sheet.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(
            ["source_id", "kind", "original_mention", "rewrite", "unit", "gold_food", "decision", "comment"]
        )
        for r in sample:
            gold = by_id[r["gold_fdc_id"]].description if r["gold_fdc_id"] else "(none)"
            old = decided.get((r["source_id"], r["original_mention"], r["rewrite"]), {})
            w.writerow(
                [r["source_id"], r["kind"], r["original_mention"], r["rewrite"], r["unit"] or "", gold,
                 old.get("decision", ""), old.get("comment", "")]
            )  # fmt: skip
    print(json.dumps({k: v for k, v in report.items() if k != "config"}, indent=2))
    print(f"wrote {out_dir} and {sheet}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
