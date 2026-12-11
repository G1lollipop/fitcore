"""The retrieval catalog: every FDC food a user might log, with its household portions.

Unlike ``data/foods.py`` (which picks one food per phrase name for training), the catalog keeps
SR Legacy's generic foods too: they hold the most household portions, and most eval references
point at them. Retrieval has to rank duplicates well instead of avoiding them.

    python -m pipeline.catalog     # build data/build/catalog.jsonl and print counts
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from functools import lru_cache
from pathlib import Path

from data.foods import BUILD_DIR, EXCLUDE_FOOD, Portion, parse_portion, surface_name

CATALOG_VERSION = "r3"  # bump when portions or filters change; the file is rebuilt on first use
CATALOG_PATH = BUILD_DIR / f"catalog-{CATALOG_VERSION}.jsonl"

# SR Legacy entries no one logs from a phone: lab and processing forms.
EXCLUDE_CATALOG = re.compile(
    r"\b(?:dehydrated|freeze-dried|industrial|for food service|commercial use|leavening|"
    r"pre-mix|stabilizer|lecithin|shortening|lard|tallow|by-product|separable fat|imitation)\b",
    re.IGNORECASE,
)
# Portions no one means when they log (R2b): "1 slice, snack-size" took the place of the regular slice.
ODD_PORTION = re.compile(r"snack-size|crust not eaten|\bnlea serving\b", re.IGNORECASE)


_SERVING_MEASURE = re.compile(r"^1 serving ([\d/.]+ (?:cup|tbsp|tsp|fl oz))\s*$", re.IGNORECASE)
_SIZED_ITEM = re.compile(
    r"^1 (container|bar|can|item|bottle|pouch|slice|piece) ([\d.]+) ?(fl oz|oz|ml|g)\s*$", re.IGNORECASE
)


def label_portions(label: str, grams: float) -> list[Portion]:
    """``parse_portion``, plus labels that carry their size inline, which it rejects (R2b):
    "1 serving 1/2 cup" is a half-cup measure; "1 can 8.4 fl oz" is a can, and also 8.4 fl oz,
    which gives the food a density; "1 item 4 oz" is an item."""
    if m := _SERVING_MEASURE.match(label):
        p = parse_portion(m.group(1), grams)
        return [p] if p else []
    if m := _SIZED_ITEM.match(label):
        unit, size, size_unit = m.group(1).lower(), m.group(2), m.group(3).lower()
        out = [Portion(label=label, grams=round(grams, 2), unit=unit, kind="piece")]
        if size_unit == "fl oz" and float(size) > 0:
            per_fl_oz = round(grams / float(size), 2)
            out.append(Portion(label="1 fl oz", grams=per_fl_oz, unit="fl oz", kind="measure"))
        return out
    p = parse_portion(label, grams)
    return [p] if p else []


def catalog_portions(ps: list[Portion]) -> list[Portion]:
    """Usable portions in USDA's order, without odd ones. Unlike ``data.foods._dedupe`` this keeps
    size variants of one unit ("1 bottle (12 fl oz)", "1 bottle (20 fl oz)"), dropping exact repeats."""
    seen, out = set(), []
    for p in ps:
        if ODD_PORTION.search(p.label) or (p.unit, p.grams) in seen:
            continue
        seen.add((p.unit, p.grams))
        out.append(p)
    return out


@dataclass
class Entry:
    fdc_id: int
    source: str
    description: str
    name: str  # surface name, e.g. "mashed potato"
    kcal: float  # per 100 g
    protein: float
    carbs: float
    fat: float
    portions: list[Portion] = field(default_factory=list)
    category: int | None = None  # SR Legacy / Foundation food group, or FNDDS WWEIA category


def build() -> list[Entry]:
    from common.lookup import foods, portions

    df = foods()
    sane = (df[["kcal", "protein", "carbs", "fat"]] >= 0).all(axis=1)
    unwanted = df["description"].map(lambda d: bool(EXCLUDE_FOOD.search(d) or EXCLUDE_CATALOG.search(d)))
    keep = sane & ~unwanted
    by_food: dict[int, list[Portion]] = {}
    for row in portions().itertuples(index=False):
        for p in label_portions(row.portion, float(row.gram_weight)):
            by_food.setdefault(int(row.fdc_id), []).append(p)
    out = []
    for row in df[keep].itertuples(index=False):
        out.append(
            Entry(
                fdc_id=int(row.fdc_id),
                source=row.source,
                description=row.description,
                name=surface_name(row.description),
                kcal=float(row.kcal),
                category=None if row.food_category_id != row.food_category_id else int(row.food_category_id),
                protein=float(row.protein),
                carbs=float(row.carbs),
                fat=float(row.fat),
                portions=catalog_portions(by_food.get(int(row.fdc_id), [])),
            )
        )
    return sorted(out, key=lambda e: e.fdc_id)


def write(entries: list[Entry], path: Path = CATALOG_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for e in entries:
            f.write(json.dumps(asdict(e), ensure_ascii=False) + "\n")


@lru_cache(maxsize=1)
def load(path: Path = CATALOG_PATH) -> tuple[Entry, ...]:
    """The catalog, built on first use."""
    if not path.exists():
        write(build(), path)
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        d = json.loads(line)
        d["portions"] = [Portion(**p) for p in d["portions"]]
        out.append(Entry(**d))
    return tuple(out)


@lru_cache(maxsize=1)
def catalog_words() -> frozenset[str]:
    """Every lowercase word in the catalog's descriptions and names (for ``canonical_mention``)."""
    text = " ".join(f"{e.description} {e.name}" for e in load()).lower()
    return frozenset(re.findall(r"[a-z0-9%]+", text))


def main() -> None:
    entries = build()
    write(entries)
    from collections import Counter

    print(f"{len(entries)} foods -> {CATALOG_PATH}")
    print(dict(Counter(e.source for e in entries)))
    print(f"with portions: {sum(bool(e.portions) for e in entries)}")


if __name__ == "__main__":
    main()
