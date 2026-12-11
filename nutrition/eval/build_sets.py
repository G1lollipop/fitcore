"""Build the phrase eval sets from eval/specs/phrases.py, then freeze them after review.

    python -m eval.build_sets draft    # resolve references, split, write eval/drafts/
    python -m eval.build_sets freeze   # after review: write eval/sets/ + MANIFEST
    python -m eval.build_sets draft --version phrases-v2   # R6 test set (eval/specs/phrases_v2.py)

``draft`` computes every reference from the pinned FDC releases and writes
``eval/drafts/phrases-candidates.jsonl`` and a review sheet,
``eval/drafts/phrases-review.csv`` (opens in Excel). Fill the ``decision`` column with
``ok``, ``drop`` or ``fix`` (with a ``comment``); re-running ``draft`` keeps decisions
whose reference didn't change and clears the rest.

``freeze`` refuses while any row is blank or ``fix``. It writes
``eval/sets/phrases-dev.jsonl`` and ``eval/sets/phrases-test.jsonl`` and records their
SHA-256s in ``eval/sets/MANIFEST``. A frozen set is never edited again: a correction
becomes a new set version.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from pathlib import Path

from common import lookup
from common.fdc import MACROS, label_for
from eval.specs.phrases import PHRASES

EVAL_DIR = Path(__file__).resolve().parent
DRAFTS = EVAL_DIR / "drafts"
SETS = EVAL_DIR / "sets"
CANDIDATES = DRAFTS / "phrases-candidates.jsonl"
REVIEW = DRAFTS / "phrases-review.csv"
MANIFEST = EVAL_DIR / "sets" / "MANIFEST"

SET_VERSION = "phrases-v1"
DEV_SHARE = 0.4  # per category; the rest is test

# phrases-v2 (R6.1): all test, drafted and frozen in their own folders so v1's files never change.
VERSIONS = {
    "phrases-v1": {"drafts": EVAL_DIR / "drafts", "sets": EVAL_DIR / "sets", "dev_share": 0.4},
    "phrases-v2": {"drafts": EVAL_DIR / "drafts" / "v2", "sets": EVAL_DIR / "sets" / "v2", "dev_share": 0.0},
}


def configure(version: str) -> None:
    """Point the module at one set version's specs, drafts and output folder."""
    global PHRASES, DRAFTS, SETS, CANDIDATES, REVIEW, SET_VERSION, DEV_SHARE
    cfg = VERSIONS[version]
    if version == "phrases-v2":
        from eval.specs.phrases_v2 import PHRASES_V2 as PHRASES
    else:
        from eval.specs.phrases import PHRASES
    DRAFTS, SETS, DEV_SHARE, SET_VERSION = cfg["drafts"], cfg["sets"], cfg["dev_share"], version
    CANDIDATES, REVIEW = DRAFTS / "phrases-candidates.jsonl", DRAFTS / "phrases-review.csv"


REVIEW_FIELDS = [
    "id",
    "split",
    "category",
    "rule",
    "phrase",
    "reference",
    "kcal_ref",
    "kcal_range",
    "note",
    "check_label",
    "decision",
    "comment",
    "ref_hash",
]


class SpecError(ValueError):
    pass


def _portion_grams(fdc_id: int, portion: str) -> float:
    rows = lookup.portions_of(fdc_id)
    hit = rows[rows["portion"] == portion]
    if hit.empty:
        options = "; ".join(rows["portion"].tolist())
        raise SpecError(f"fdc {fdc_id}: no portion {portion!r}. Options: {options}")
    return float(hit.iloc[0]["gram_weight"])


def _resolve_item(item: dict) -> dict:
    """Return the item with grams, its description and its computed label (or span labels)."""
    if "alts" in item:
        # One sized item whose smallest and largest readings are different references
        # ("a slice of pizza": thin-crust cheese to thick-crust pepperoni).
        resolved = [_resolve_item(a) for a in item["alts"]]
        per_alt = [
            {
                "fdc_id": r["fdc_id"],
                "description": r["description"],
                "portion": f"{r['qty']:g} × {r['portion']}" if "portion" in r else f"{r['grams']:g} g",
                **{k: r[k] for k in ("grams", *MACROS)},
            }
            for r in resolved
        ]
        first = resolved[0]
        return {
            "fdc_id": first["fdc_id"],
            "source": first["source"],
            "description": "one of: " + " | ".join(r["description"] for r in resolved),
            "qty": 1,
            "span": per_alt,
        }
    food = lookup.food(item["fdc_id"])
    out = {"fdc_id": int(item["fdc_id"]), "source": food["source"], "description": food["description"]}
    if "sizes" in item:
        per_size = []
        for size in item["sizes"]:
            grams = item["qty"] * _portion_grams(item["fdc_id"], size)
            per_size.append({"portion": size, "grams": round(grams, 1), **label_for(food, grams)})
        out.update(qty=item["qty"], span=per_size)
        return out
    if "portion" in item:
        grams = item["qty"] * _portion_grams(item["fdc_id"], item["portion"])
        out.update(qty=item["qty"], portion=item["portion"])
    else:
        grams = item["grams"]
        if item.get("note"):
            out["weight_note"] = item["note"]
    out["grams"] = round(grams, 1)
    out.update(label_for(food, grams))
    return out


def _round_range(lo: float, hi: float) -> list[float]:
    return [round(lo), round(hi)]


def resolve(spec: dict) -> dict:
    """Compute the reference, range and expected status for one phrase spec."""
    items = [_resolve_item(i) for i in spec["items"]]
    rule = spec["rule"]
    record = {
        "id": spec["id"],
        "phrase": spec["phrase"],
        "category": spec["category"],
        "rule": rule,
        "tags": spec["tags"],
        "origin": spec["origin"],
        "note": spec["note"],
        "expect_status": "unknown" if rule == "unknown" else "ok",
        "reference_items": items,
        "label": spec["label"],
        "kcal_ref": None,
        "kcal_range": None,
        "macros_ref": None,
    }
    fixed = [i for i in items if "span" not in i]
    fixed_totals = {m: sum(i[m] for i in fixed) for m in MACROS}

    if rule == "fdc20":
        if not items or any("span" in i for i in items):
            raise SpecError(f"{spec['id']}: fdc20 needs fixed-portion items")
        kcal = fixed_totals["kcal"]
        record.update(
            kcal_ref=round(kcal),
            kcal_range=_round_range(0.8 * kcal, 1.2 * kcal),
            macros_ref={m: round(v, 1) for m, v in fixed_totals.items()},
        )
    elif rule == "span10":
        spans = [i for i in items if "span" in i]
        if len(spans) != 1:
            raise SpecError(f"{spec['id']}: span10 needs exactly one sized item")
        kcals = [s["kcal"] for s in spans[0]["span"]]
        lo, hi = min(kcals) + fixed_totals["kcal"], max(kcals) + fixed_totals["kcal"]
        mid = [sum(s[m] for s in spans[0]["span"]) / len(kcals) for m in MACROS]
        record.update(
            kcal_ref=round((lo + hi) / 2),
            kcal_range=_round_range(0.9 * lo, 1.1 * hi),
            macros_ref={m: round(v + fixed_totals[m], 1) for m, v in zip(MACROS, mid, strict=True)},
        )
    elif rule == "label10":
        label = spec["label"]
        if not label:
            raise SpecError(f"{spec['id']}: label10 needs a label")
        record.update(
            kcal_ref=label["kcal"], kcal_range=_round_range(0.9 * label["kcal"], 1.1 * label["kcal"])
        )
    elif rule == "near_zero":
        record.update(kcal_ref=round(fixed_totals["kcal"]) if items else 0, kcal_range=[0, 10])
    elif rule in ("unscored", "unknown"):
        pass
    else:
        raise SpecError(f"{spec['id']}: unknown rule {rule!r}")
    return record


def _split(records: list[dict]) -> None:
    """Deterministic stratified split: per category, order by SHA-256 of the id, first 40% → dev."""
    by_cat: dict[str, list[dict]] = {}
    for r in records:
        by_cat.setdefault(r["category"], []).append(r)
    for rows in by_cat.values():
        rows.sort(key=lambda r: hashlib.sha256(r["id"].encode()).hexdigest())
        n_dev = round(DEV_SHARE * len(rows))
        for i, r in enumerate(rows):
            r["split"] = "dev" if i < n_dev else "test"


def _describe(r: dict) -> str:
    if r["label"] and r["rule"] in ("label10", "near_zero") and not r["reference_items"]:
        return r["label"]["cite"]
    parts = []
    for i in r["reference_items"]:
        if "span" in i and "description" in i["span"][0]:
            alts = " to ".join(
                f"{a['portion']} = {a['grams']:g} g of {a['description']} [FDC {a['fdc_id']}]"
                for a in i["span"]
            )
            parts.append(f"[{alts}]")
        elif "span" in i:
            sizes = " to ".join(f"{s['portion']} ({s['grams']:g} g)" for s in i["span"])
            parts.append(f"{i['qty']:g} × [{sizes}] of {i['description']} [FDC {i['fdc_id']}]")
        elif "portion" in i:
            parts.append(
                f"{i['qty']:g} × {i['portion']} = {i['grams']:g} g of {i['description']} [FDC {i['fdc_id']}]"
            )
        else:
            parts.append(f"{i['grams']:g} g of {i['description']} [FDC {i['fdc_id']}]")
    if r["label"]:
        parts.append(r["label"]["cite"])
    return " + ".join(parts)


def _ref_hash(r: dict) -> str:
    keep = {k: r[k] for k in ("phrase", "rule", "reference_items", "label", "kcal_range", "expect_status")}
    return hashlib.sha256(json.dumps(keep, sort_keys=True).encode()).hexdigest()[:12]


def _read_review() -> dict[str, dict]:
    if not REVIEW.exists():
        return {}
    with REVIEW.open(encoding="utf-8-sig", newline="") as fh:
        return {row["id"]: row for row in csv.DictReader(fh)}


def draft() -> int:
    ids, phrases, errors, records = set(), set(), [], []
    for spec in PHRASES:
        if spec["id"] in ids:
            errors.append(f"duplicate id {spec['id']}")
        if spec["phrase"].lower() in phrases:
            errors.append(f"duplicate phrase {spec['phrase']!r}")
        ids.add(spec["id"])
        phrases.add(spec["phrase"].lower())
        try:
            records.append(resolve(spec))
        except (SpecError, KeyError) as exc:
            errors.append(str(exc))
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1

    _split(records)
    for r in records:
        r["set_version"] = SET_VERSION
        r["ref_hash"] = _ref_hash(r)
    DRAFTS.mkdir(exist_ok=True)
    with CANDIDATES.open("w", encoding="utf-8", newline="\n") as fh:
        for r in records:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")

    previous = _read_review()
    kept = 0
    with REVIEW.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=REVIEW_FIELDS)
        writer.writeheader()
        for r in sorted(records, key=lambda r: (r["category"], r["id"])):
            old = previous.get(r["id"], {})
            same = old.get("ref_hash") == r["ref_hash"]
            kept += bool(same and old.get("decision"))
            writer.writerow(
                {
                    "id": r["id"],
                    "split": r["split"],
                    "category": r["category"],
                    "rule": r["rule"],
                    "phrase": r["phrase"],
                    "reference": _describe(r),
                    "kcal_ref": r["kcal_ref"] or "",
                    "kcal_range": "–".join(map(str, r["kcal_range"])) if r["kcal_range"] else "",
                    "note": r["note"] or "",
                    "check_label": "yes" if (r["label"] or {}).get("verify") else "",
                    "decision": old.get("decision", "") if same else "",
                    "comment": old.get("comment", "") if same else "",
                    "ref_hash": r["ref_hash"],
                }
            )

    counts: dict[tuple[str, str], int] = {}
    for r in records:
        counts[(r["category"], r["split"])] = counts.get((r["category"], r["split"]), 0) + 1
    cats = sorted({c for c, _ in counts})
    print(
        f"{len(records)} phrases ({sum(r['split'] == 'dev' for r in records)} dev, "
        f"{sum(r['split'] == 'test' for r in records)} test); review decisions kept: {kept}"
    )
    for c in cats:
        print(f"  {c:11} dev {counts.get((c, 'dev'), 0):3}  test {counts.get((c, 'test'), 0):3}")
    print(f"wrote {CANDIDATES.relative_to(EVAL_DIR.parent)} and {REVIEW.relative_to(EVAL_DIR.parent)}")
    return 0


def freeze() -> int:
    review = _read_review()
    records = [json.loads(line) for line in CANDIDATES.read_text(encoding="utf-8").splitlines()]
    problems = []
    for r in records:
        row = review.get(r["id"])
        if row is None or row["ref_hash"] != r["ref_hash"]:
            problems.append(f"{r['id']}: not reviewed in its current form")
        elif row["decision"] not in ("ok", "drop"):
            problems.append(f"{r['id']}: decision is {row['decision']!r}")
    if problems:
        print(f"cannot freeze, {len(problems)} rows open:\n  " + "\n  ".join(problems[:30]), file=sys.stderr)
        return 1
    SETS.mkdir(parents=True, exist_ok=True)
    lines = []
    for split in ("dev", "test"):
        keep = [r for r in records if r["split"] == split and review[r["id"]]["decision"] == "ok"]
        if not keep and DEV_SHARE == 0 and split == "dev":
            continue  # an all-test version writes no dev file
        path = SETS / f"phrases-{split}.jsonl"
        if path.exists():
            print(f"refusing to overwrite frozen {path.name}; bump SET_VERSION instead", file=sys.stderr)
            return 1
        body = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in keep)
        path.write_text(body, encoding="utf-8", newline="\n")
        lines.append(
            f"{hashlib.sha256(body.encode()).hexdigest()}  {path.relative_to(MANIFEST.parent).as_posix()}  "
            f"{SET_VERSION}  n={len(keep)}"
        )
    with MANIFEST.open("a", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["draft", "freeze"])
    parser.add_argument("--version", choices=list(VERSIONS), default="phrases-v1")
    args = parser.parse_args()
    configure(args.version)
    return draft() if args.command == "draft" else freeze()


if __name__ == "__main__":
    sys.exit(main())
