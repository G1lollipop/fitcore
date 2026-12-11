"""Run the retrieve-select-compute pipeline (plan step R2) over an eval set.

    python -m eval.pipeline_run --arm rules --set dev
    python -m eval.pipeline_run --arm gemini --set dev                # gemini-3.5-flash-lite
    python -m eval.pipeline_run --arm vllm:gemma-4-e2b --set dev      # untuned, on Modal

Arms:
  rules   no model: rule parse (pipeline/quantity.py), retriever's top candidate, rule portion.
  gemini  Gemini parses and selects, with the r2-p1 few-shot prompts (pipeline/prompts.py).
  vllm:X  an untuned open model (serve/bakeoff_modal.py MODELS) parses and selects, same prompts.
          vllm:run:<name> serves a fine-tuned run from the nutrition-runs Volume.

Options for a fine-tuned selector (R4):
  --parse-arm ARM  take the parse step from another arm (its cached replies), so only selection
                   changes: --arm vllm:run:gemma4-e2b-sel-pilot-1 --parse-arm vllm:gemma-4-e2b
  --zero-shot      select with the system prompt and one question, as the LoRA was trained

Every arm shares the retriever (top 8) and step 4, where code computes grams and macros.

Since R6.0 (PIPELINE_VERSION "r6.0"), retrieval and selection see the canonical mention ("egg" for
"eggs") and quantity 1, and candidates code can't weigh for the unit are dropped. The R5 numbers
came from the earlier pipeline (commit 5f1f977) and reproduce from their committed predictions.

--tag NAME prefixes every output (pipeline-NAME__...); R6 runs use --tag r6.

Writes, under eval/results/predictions/ (shown without a tag):
  pipeline__<arm>__<set>.jsonl           scoreable by eval.score; "none" or no weight = no estimate
  pipeline__<arm>__<set>__fallback.jsonl the same, but a phrase with any unresolved food takes
                                         Gemini's own estimate, as Quick Log does in production
  pipeline__<arm>__<set>.trace.jsonl     every step per phrase, for eval.pipeline_score
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from eval.score import load_items
from pipeline.catalog import CATALOG_VERSION, catalog_words
from pipeline.compute import canonical_mention, grams_for, household_grams, macros, rule_portion, weighable
from pipeline.prompts import (
    MAX_CANDIDATES,
    PROMPT_VERSION,
    parse_messages,
    read_parse,
    read_select,
    select_messages,
    shown_portions,
)
from pipeline.quantity import parse as rule_parse
from pipeline.retrieve import Retriever

EVAL_DIR = Path(__file__).resolve().parent
OUT_DIR = EVAL_DIR / "results" / "predictions"
PIPELINE_VERSION = "r6.4"  # r6.0 + standard drink servings for counts and glasses (pipeline/compute.py)
GEMINI_DIRECT = OUT_DIR / "gemini__gemini-3.5-flash-lite__{set}.jsonl"

# The rule arm's only way to say "unknown": every word is a meal or goal word. Hand-written.
MEAL_WORDS = {
    "breakfast", "lunch", "dinner", "brunch", "supper", "snack", "meal", "dessert", "food", "post",
    "pre", "workout", "daily", "intake", "calorie", "calories", "goal", "a", "my",
}  # fmt: skip


def make_llm(arm: str):
    from pipeline.llm import VLLM, Gemini

    if arm.startswith("vllm:"):
        return VLLM(arm[5:])
    if arm.startswith("gemini"):
        from eval.run import read_env_key

        key = read_env_key("GOOGLE_AI_STUDIO_API_KEY") or read_env_key("GEMINI_API_KEY")
        if not key:
            raise SystemExit("set GOOGLE_AI_STUDIO_API_KEY (env or web/.env.local)")
        return Gemini(arm.split(":", 1)[1] if ":" in arm else "gemini-3.5-flash-lite", key)
    raise SystemExit(f"unknown arm {arm}")


def parse_step(arm: str, llm, phrases: list[str]) -> list[dict | None]:
    if arm == "rules":
        out = []
        for p in phrases:
            parsed = rule_parse(p)
            words = set(parsed.mention.split()) | ({str(int(parsed.qty))} if parsed.qty > 1 else set())
            if words <= MEAL_WORDS or (parsed.qty > 100 and parsed.unit is None):
                out.append({"status": "unknown", "items": []})
            else:
                out.append({"status": "ok", "items": [vars(parsed)]})
        return out
    replies = llm.batch([parse_messages(p) for p in phrases])
    return [read_parse(t) if t is not None else None for t in replies]


def candidates_for(mention: str, unit: str | None, retriever, vocab: frozenset[str] | None = None):
    """(canonical mention, top candidates) for one parsed food. Both depend only on the food and
    the unit, never on the count, so "an egg" and "two eggs" get the same choice (R6.0). Candidates
    code can't weigh for the unit are dropped, unless that would leave none."""
    key = canonical_mention(mention, catalog_words() if vocab is None else vocab)
    deep = [h.entry for h in retriever.search(key, 3 * MAX_CANDIDATES)]
    cands = [c for c in deep if weighable(c, unit)][:MAX_CANDIDATES] or deep[:MAX_CANDIDATES]
    return key, cands


def select_step(arm: str, llm, queue: list[dict], few_shot: bool = True) -> None:
    """Fill each queued item's pick, portion and grams."""
    if arm == "rules":
        for it in queue:
            top = it["_cands"][0] if it["_cands"] else None
            it["_sel"] = {"pick": 0 if top else None, "portion": None, "grams": None}
            if top is not None:
                p = rule_portion(it["unit"], it["_key"], top)
                it["_sel"]["portion"] = top.portions.index(p) if p is not None else None
        return
    convs = [
        # Quantity 1: the choice of food and portion must not depend on the count (R6.0).
        select_messages(it["_key"], 1, it["unit"], it["_cands"], few_shot=few_shot)
        for it in queue
    ]
    replies = llm.batch(convs)
    for it, text in zip(queue, replies, strict=True):
        it["_sel"] = read_select(text, len(it["_cands"])) if text is not None else None
        it["_raw_select"] = text


def run(
    arm: str, split: str, limit: int | None = None, parse_arm: str | None = None, few_shot: bool = True
) -> tuple[list[dict], dict]:
    if split.startswith("quantity"):  # criterion 3: unlabelled, scored by eval.quantity_set
        from eval.quantity_set import load as load_quantity

        items = load_quantity("quantity-v1" if split == "quantity" else split)[:limit]
    else:
        items = load_items(split, candidates=False)[:limit]
    llm = None if arm == "rules" else make_llm(arm)
    retriever = Retriever()
    parse_arm = parse_arm or arm
    parse_llm = llm if parse_arm == arm else (None if parse_arm == "rules" else make_llm(parse_arm))
    parses = parse_step(parse_arm, parse_llm, [i["phrase"] for i in items])

    traces, queue = [], []
    for item, parsed in zip(items, parses, strict=True):
        t = {"id": item["id"], "phrase": item["phrase"], "parse_ok": parsed is not None}
        t["status"] = parsed["status"] if parsed else None
        t["items"] = []
        for p in parsed["items"] if parsed else []:
            key, cands = candidates_for(p["mention"], p["unit"], retriever)
            it = {**p, "candidates": [c.fdc_id for c in cands], "_cands": cands, "_key": key}
            t["items"].append(it)
            queue.append(it)
        traces.append(t)
    select_step(arm, llm, queue, few_shot)

    for it in queue:
        sel, cands, key = it.pop("_sel"), it.pop("_cands"), it.pop("_key")
        it["select_ok"] = sel is not None
        it["pick"] = it["portion"] = it["grams"] = None
        if sel is None or sel["pick"] is None:
            it["outcome"] = "unreadable" if sel is None else "none"
            continue
        entry = cands[sel["pick"]]
        pidx = sel["portion"]
        if arm == "rules":
            portion = entry.portions[pidx] if pidx is not None else None
        else:
            shown = shown_portions(entry, key, it["unit"])
            portion = shown[pidx] if pidx is not None and pidx < len(shown) else None
        portion_by = "model" if portion else None
        grams = grams_for(it["qty"], it["unit"], entry, portion, sel["grams"])
        hh = household_grams(it["unit"], entry)
        if hh is not None:
            # A standard drink or bottle size, whatever portion was chosen (pipeline/compute.py).
            portion, portion_by, grams = None, "household", it["qty"] * hh
        if grams is None:
            # The selector named the food but no portion or weight ("2 bananas" -> portion null):
            # code takes the listed portion that names the unit, or a medium one, as the rule arm does.
            portion = rule_portion(it["unit"], key, entry)
            portion_by = "rule" if portion else None
            grams = grams_for(it["qty"], it["unit"], entry, portion, sel["grams"])
        it.update(
            pick=entry.fdc_id,
            pick_rank=sel["pick"] + 1,
            pick_description=entry.description,
            portion=portion.label if portion else None,
            portion_by=portion_by,
            per_unit_g=sel["grams"],
        )
        if grams is None or grams <= 0:
            it["outcome"] = "no_weight"
            continue
        it.update(grams=round(grams, 1), outcome="ok", **macros(entry, grams))

    preds = []
    for t in traces:
        row = {"id": t["id"]}
        if not t["parse_ok"]:
            row.update(valid=False, error="unreadable parse")
        elif t["status"] == "unknown":
            row.update(valid=True, status="unknown")
        elif all(i["outcome"] == "ok" for i in t["items"]):
            row.update(valid=True, status="ok")
            for m in ("kcal", "protein", "carbs", "fat"):
                row[m] = round(sum(i[m] for i in t["items"]), 1)
        else:
            row.update(valid=True, status="ok", resolved=False)  # no estimate: scored as a miss
        preds.append(row)

    meta = {
        "arm": arm,
        "pipeline": PIPELINE_VERSION,
        "set": split,
        "prompt_version": PROMPT_VERSION if llm else "rules",
        "parse_arm": parse_arm,
        "select_shots": "few" if few_shot else "zero",
        "catalog": CATALOG_VERSION,
        "n": len(items),
    }
    if llm:
        meta.update(llm.stats, batches=llm.batch_info)
    return traces, preds, meta


def with_fallback(preds: list[dict], split: str) -> list[dict]:
    direct = {}
    path = Path(str(GEMINI_DIRECT).format(set=split))
    if not path.exists():
        return [{**p, "fallback_missing": True} if not p.get("valid") or p.get("resolved") is False else p
                for p in preds]  # fmt: skip
    for line in path.read_text(encoding="utf-8").splitlines():
        d = json.loads(line)
        direct[d["id"]] = d
    out = []
    for p in preds:
        unresolved = not p.get("valid") or p.get("resolved") is False
        if unresolved and p["id"] in direct:
            out.append({**direct[p["id"]], "id": p["id"], "fallback": True})
        else:
            out.append(p)
    return out


def write_jsonl(path: Path, rows: list[dict]) -> None:
    with path.open("w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--arm", required=True)
    ap.add_argument("--set", default="dev", choices=["dev", "test", "quantity", "v2-test", "quantity-v2"])
    ap.add_argument("--limit", type=int)
    ap.add_argument("--parse-arm", help="take the parse step from this arm's (cached) replies")
    ap.add_argument("--zero-shot", action="store_true", help="select without the few-shot examples")
    ap.add_argument(
        "--tag",
        help="output name prefix (r6 -> pipeline-r6__...), so a new round never overwrites a committed one",
    )
    args = ap.parse_args()
    traces, preds, meta = run(args.arm, args.set, args.limit, args.parse_arm, not args.zero_shot)
    meta["tag"] = args.tag
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    variant = "__zs" if args.zero_shot else ""  # keeps zero-shot runs beside the few-shot ones
    prefix = f"pipeline-{args.tag}" if args.tag else "pipeline"
    stem = f"{prefix}__{args.arm.replace(':', '-')}{variant}__{args.set}"
    write_jsonl(OUT_DIR / f"{stem}.trace.jsonl", traces)
    write_jsonl(OUT_DIR / f"{stem}.jsonl", preds)
    write_jsonl(OUT_DIR / f"{stem}__fallback.jsonl", with_fallback(preds, args.set))
    (OUT_DIR / f"{stem}.meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in meta.items() if k != "batches"}))
    failed = meta.get("failed", 0)
    if failed:
        print(
            f"{failed} model calls failed; re-run to retry them (cached replies are reused).", file=sys.stderr
        )
    print(f"wrote {stem}.jsonl, __fallback.jsonl, .trace.jsonl")
    return 0


if __name__ == "__main__":
    sys.exit(main())
