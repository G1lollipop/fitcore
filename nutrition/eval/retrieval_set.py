"""Build the retrieval set: each scored dev mention with the catalog foods that are acceptable for it.

Acceptable = the reference FDC foods, plus catalog foods that say every word the mention shares with
the reference description and whose kcal per 100 g is within 10% (or 5 kcal) of the reference's.
"Two scrambled eggs" accepts any scrambled egg entry of the same energy, not just the one the
reference happened to cite. Rows without a reference food (brands) are labelled by hand below; an
empty list means no catalog food fits, and the right answer is the selector's "none".

    python -m eval.retrieval_set --set dev          # writes eval/sets/retrieval-dev.jsonl
    python -m eval.retrieval_set --set dev --show   # print each mention's acceptable foods
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from pipeline.catalog import load
from pipeline.quantity import parse

SETS = Path(__file__).resolve().parent / "sets"
VERSION = "retrieval-v1"
KCAL_TOLERANCE = 0.10
KCAL_FLOOR = 5.0  # kcal per 100 g: water, black coffee and diet drinks differ by a few kcal

STOP = {
    "a", "an", "and", "or", "of", "with", "without", "in", "on", "the", "for", "to", "from", "as",
    "raw", "cooked", "fresh", "plain", "regular", "nfs", "ns", "type", "includes", "usda", "food",
    "distribution", "program", "commodity", "made", "added", "salt", "fat",
}  # fmt: skip

# Multi-food dish rows: one mention per reference item, in reference order (Quick Log's own split
# would give these segments).
SPLIT_MENTIONS = {
    "dish_oatmeal_blueberries": ["oatmeal", "blueberries"],
    "dish_toast_avocado": ["toast", "avocado"],
    "dish_yogurt_granola": ["greek yogurt", "granola"],
}

# Rows whose reference is a brand label, not an FDC food: the catalog entries for the same item,
# chosen by hand (the brand's own SR Legacy entry, and the FNDDS entry for that item or its plain
# equivalent). This judges the food only; whether its portion lands the label in range is scored
# end to end. An empty list would mean nothing in the catalog fits.
HAND_ACCEPTABLE: dict[str, list[int]] = {
    "g_whey_30": [173167, 173177, 173180, 2710731, 2710742],  # whey protein powders, not dried whey
    "dish_nuggets_10_mcd": [173297, 2706093],  # McDONALD'S McNUGGETS; nuggets from fast food
    "brand_bigmac": [170720, 2706916],
    "brand_egg_mcmuffin": [173307, 2707318],  # Egg McMUFFIN; egg sandwich on English muffin with ham
    "brand_coke_20": [174852, 175093, 2710541],  # regular cola
    "brand_redbull": [173210, 2710752],
    "brand_gatorade_20": [173660, 2710769, 2710771],
    "brand_chobani_cup": [171312, 170894, 330137],  # plain nonfat Greek yogurt
    "brand_taco_bell_taco": [170332, 2708515],  # Original (crunchy) Taco; corn tortilla beef taco
}

# Referenced rows where the rule misses equivalent entries that FDC names differently.
HAND_EXTRA: dict[str, list[int]] = {
    "piece_scrambled_3": [2707203, 2707205],  # FNDDS scrambled egg, cooking spray / no added fat
    "zero_americano": [171890, 2710373, 2710374],  # espresso and water: brewed coffee's energy
    "drink_sports_bottle": [173660, 2710769],  # Gatorade's own entries
    "dish_oatmeal_blueberries": [171675, 2708378, 2708380, 2708381, 2708387],  # oatmeal with water, ±10%
    "drink_cola_large": [175093, 2710541],  # fast-food and FNDDS cola
}


def words(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z]+", text.lower()):
        if len(w) > 3 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 4 and w.endswith("oes"):
            w = w[:-2]
        elif len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        if w not in STOP:
            out.add(w)
    return out


# First segments that name a group, not the food ("Fish, salmon", "Beverages, carbonated, cola").
WRAPPERS = {
    "fish", "crustacean", "mollusk", "beverage", "alcoholic beverage", "cereal", "nut", "seed",
    "candie", "candy", "snack", "restaurant", "fast food", "spice", "one of:", "soup",
}  # fmt: skip


def head(description: str) -> set[str]:
    """Words of the segment that names the food: 'Noodles, egg' -> {'noodle'}, 'Fish, salmon' ->
    {'salmon'}."""
    segs = [s.strip() for s in re.sub(r"^one of:\s*", "", description, flags=re.I).split(",") if s.strip()]
    for seg in segs:
        if seg.lower().rstrip("s") not in WRAPPERS and seg.lower() not in WRAPPERS:
            return words(seg)
    return words(segs[0]) if segs else set()


def acceptable(mention: str, ref: dict) -> list[int]:
    catalog = load()
    by_id = {e.fdc_id: e for e in catalog}
    ref_id = int(ref["fdc_id"])
    ref_entry = by_id.get(ref_id)
    ref_kcal = ref_entry.kcal if ref_entry else None
    if ref_kcal is None:  # reference outside the catalog: its own row from the full FDC table
        from common.lookup import food

        ref_kcal = float(food(ref_id)["kcal"])
    shared = words(mention) & words(ref["description"])
    ref_head = head(ref["description"])
    out = {ref_id} if ref_entry else set()
    if shared:
        tol = max(KCAL_TOLERANCE * ref_kcal, KCAL_FLOOR)
        for e in catalog:
            if (
                abs(e.kcal - ref_kcal) <= tol
                and shared <= words(e.description)
                # Same kind of food: its naming segment says nothing the reference or the mention
                # doesn't ("Orange juice" is not an orange, "Noodles, egg" not an egg).
                and head(e.description) <= ref_head | words(mention)
            ):
                out.add(e.fdc_id)
    return sorted(out)


def build(split: str) -> list[dict]:
    rows = [json.loads(line) for line in (SETS / f"phrases-{split}.jsonl").open(encoding="utf-8")]
    out = []
    for r in rows:
        refs = r.get("reference_items") or []
        if not refs and r["id"] not in HAND_ACCEPTABLE:
            continue  # vague and unknown rows name no particular food
        if r["id"] in SPLIT_MENTIONS:
            mentions = SPLIT_MENTIONS[r["id"]]
            assert len(mentions) == len(refs), r["id"]
        else:
            mentions = [parse(r["phrase"]).mention] * max(len(refs), 1)
            assert len(refs) <= 1, f"{r['id']}: multi-food row needs SPLIT_MENTIONS"
        for i, mention in enumerate(mentions):
            if refs:
                ids, how = acceptable(mention, refs[i]), "rule"
                if r["id"] in HAND_EXTRA and i == 0:  # split rows: extras are for the first item
                    ids, how = sorted(set(ids) | set(HAND_EXTRA[r["id"]])), "rule+hand"
                ref_ids = [int(refs[i]["fdc_id"])]
            elif r["id"] in HAND_ACCEPTABLE:
                ids, how, ref_ids = HAND_ACCEPTABLE[r["id"]], "hand", []
            else:
                raise KeyError(f"{r['id']}: no reference food; add it to HAND_ACCEPTABLE")
            out.append(
                {
                    "id": f"{r['id']}#{i}" if len(mentions) > 1 else r["id"],
                    "phrase": r["phrase"],
                    "mention": mention,
                    "category": r["category"],
                    "scored": bool(r.get("kcal_range")),
                    "reference_ids": ref_ids,
                    "acceptable": ids,
                    "labelled_by": how,
                    "set_version": VERSION,
                    "source_set": r["set_version"],
                }
            )
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--set", default="dev", choices=["dev", "test"])
    parser.add_argument("--show", action="store_true")
    args = parser.parse_args()
    rows = build(args.set)
    path = SETS / f"retrieval-{args.set}.jsonl"
    with path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    empty = sum(not r["acceptable"] for r in rows)
    print(f"{len(rows)} mentions -> {path}; with no acceptable food: {empty}")
    if args.show:
        by_id = {e.fdc_id: e for e in load()}
        for r in rows:
            print(f"\n{r['id']} | {r['mention']} | {len(r['acceptable'])} acceptable")
            for i in r["acceptable"][:12]:
                e = by_id[i]
                print(f"    {i:>8} {e.source[:6]:6} {e.kcal:6.0f}  {e.description[:90]}")


if __name__ == "__main__":
    main()
