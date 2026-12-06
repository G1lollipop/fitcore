"""The training food table: which FDC foods the generator may use, their phrase names and portions.

    python -m data.foods            # writes data/build/foods.jsonl and prints counts

Sources (plan, Phase 3): every FNDDS survey food that people eat as such (no infant formula,
baby food, "as ingredient" entries or supplements), SR Legacy's Fast Foods and Restaurant
Foods categories, and Foundation Foods. Each food keeps its per-100 g macros and a cleaned
list of household portions; labels are always computed as grams x per-gram values.

The ``name`` here is only a template-level surface name ("mashed potato" for "Potato, mashed,
NFS"). The paraphrase pass rewrites phrases into casual language; the target's ``food`` field
stays the FDC description.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field, replace
from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).resolve().parent
BUILD_DIR = DATA_DIR / "build"

SR_CATEGORIES = {21: "Fast Foods", 25: "Restaurant Foods"}

EXCLUDE_FOOD = re.compile(
    r"infant formula|baby|toddler|as ingredient|\bnutritional supplement|meal replacement|"
    r"\bpowder, unprepared|\bdry mix\b|\bunprepared\b|\buncooked\b|quality control",
    re.IGNORECASE,
)
# Portion labels that no user would type, or that are not a single serving.
EXCLUDE_PORTION = re.compile(
    r"cubic inch|surface inch|yields|guideline|quantity not specified|refuse|\bnfs\b|"
    r"as ingredient|per fl oz of beverage|recipe|package \(|\bpackage$|servings",
    re.IGNORECASE,
)
# Name segments that carry no meaning for a user ("NFS", "NS as to fat eaten") or are long tails.
DROP_SEGMENT = re.compile(
    r"^(nfs|ns as to .*|without salt|with salt|fat added|no added fat|from fast food.*|"
    r"from restaurant|from school.*|made with .*|prepared.*|includes .*|year round average|"
    r"\(includes .*|enriched|unenriched|.*fortified|regular|all|plain|fresh|raw)$",
    re.IGNORECASE,
)
SIZE_WORDS = ("extra large", "extra-large", "jumbo", "large", "medium", "small", "regular", "mini")
MEASURE_UNITS = {
    "cup": "cup",
    "cups": "cup",
    "tablespoon": "tbsp",
    "tbsp": "tbsp",
    "teaspoon": "tsp",
    "tsp": "tsp",
    "fl oz": "fl oz",
    "oz": "oz",
}


@dataclass
class Portion:
    label: str  # FDC text, e.g. '1 small/regular fillet'
    grams: float  # weight of ONE unit (label's leading number divided out)
    unit: str  # what a user says: 'cup', 'tbsp', 'slice', 'large', 'fillet', ...
    kind: str  # 'measure' (cup/tbsp/fl oz/oz) | 'size' (large, medium) | 'piece' (slice, bar)


@dataclass
class Food:
    fdc_id: int
    source: str
    description: str
    name: str
    kcal: float  # per 100 g
    protein: float
    carbs: float
    fat: float
    portions: list[Portion] = field(default_factory=list)


# A later segment that names the actual food ("Pork, cured, bacon" is bacon).
SPECIFIC = re.compile(
    r"^(bacon|ham|sausage|steak|ground|chop|chops|loin|ribs|breast|thigh|wing|drumstick|fillet|"
    r"nuggets|tenders|fries|burger|cheeseburger|hamburger|sandwich|taco|burrito|pizza)$",
    re.IGNORECASE,
)


def surface_name(description: str) -> str:
    """A plain phrase name from an FDC description: 'Potato, mashed, NFS' -> 'mashed potato'."""
    text = re.sub(r"\s*\((?:includes|include|ns as to)[^)]*\)", "", description, flags=re.IGNORECASE)
    text = text.split(";")[0]  # "hamburger; single, large patty" -> "hamburger"
    segments = [s.strip() for s in text.split(",") if s.strip()]
    head, mods = segments[0], [s for s in segments[1:] if not DROP_SEGMENT.match(s)]
    # "Fast foods, hamburger" and brand entries ("CARRABBA'S ITALIAN GRILL, chicken parmesan")
    # are named by the item.
    if head.lower() == "restaurant" and len(mods) > 1:  # "Restaurant, Chinese, fried rice"
        return _clean(mods[1])
    if mods and (head.lower() in ("fast foods", "restaurant") or re.search(r"[A-Z]{3,}", head)):
        brand = re.search(r"[A-Z]{3,}", head)
        if brand and len(head.split()) > 2:  # "PAPA JOHN'S 14" Cheese Pizza, Original Crust"
            return _clean(head)
        return _clean(f"{head} {mods[0]}" if brand else mods[0])
    if mods and head.lower() in mods[0].lower():  # "Fish, catfish" -> "catfish"
        return _clean(mods[0])
    specific = next((m for m in mods if SPECIFIC.match(m)), None)
    if specific and len(head.split()) == 1:
        if specific.lower() == "ground":  # "Beef, ground" -> "ground beef"
            return _clean(f"ground {head}")
        alone = {
            "bacon", "ham", "steak", "chop", "chops", "loin", "ribs", "fries",
            "hamburger", "cheeseburger", "sandwich", "taco", "burrito", "pizza",
        }  # fmt: skip
        return _clean(specific if specific.lower() in alone else f"{head} {specific}")
    # One single-word modifier in front reads naturally ("mashed potato", "colby cheese").
    if mods and len(mods[0].split()) == 1 and len(head.split()) <= 2:
        return _clean(f"{mods[0]} {head}")
    return _clean(head)


# Segments that never tell two foods apart for a user; everything else must reach the phrase.
TRIVIAL_SEGMENT = re.compile(
    r"^(nfs|ns as to .*|raw|fresh|plain|regular|all|enriched|unenriched|year round average|"
    r"without salt|with salt|fat added|no added fat|other|\(includes .*|includes .*)$",
    re.IGNORECASE,
)
# Segments that read after the food name ("bagel with raisins", "egg white only").
AFTER_SEGMENT = re.compile(
    r"^(with|without|w/|and|in|on|or|no|from|made with|as|for)\b|\b(only|eaten)$", re.IGNORECASE
)
CONTEXT_HEADS = {"fast foods", "restaurant"}
MAX_NAME_WORDS = 9


def _words(text: str) -> set[str]:
    return {w[:-1] if len(w) > 3 and w.endswith("s") else w for w in re.findall(r"[a-z0-9]+", text.lower())}


def _segments(description: str) -> list[str]:
    text = re.sub(r"\s*\((?:includes|include)[^)]*\)", "", description, flags=re.IGNORECASE)
    return [s.strip() for s in text.replace(";", ",").split(",") if s.strip()]


def _extras(food: Food, ignore: re.Pattern) -> list[str]:
    """Description segments whose words the surface name does not already say."""
    said = _words(food.name)
    segs = _segments(food.description)
    out = []
    for i, seg in enumerate(segs):
        if ignore.match(seg) or _words(seg) <= said:
            continue
        if i == 0 and (seg.lower() in CONTEXT_HEADS or len(segs) > 1):
            continue  # a head the surface name replaced ("Pork, cured, bacon" -> "bacon")
        out.append(seg)
    return out


def specific_name(food: Food) -> str:
    """The surface name plus every segment that tells this food apart from its namesakes:
    'Bagel, whole wheat, with raisins' -> 'whole wheat bagel with raisins'."""
    extras = _extras(food, TRIVIAL_SEGMENT)
    brand = re.search(r"[A-Z]{3,}", food.description.split(",")[0])  # brand items read best as named
    before = [e for e in extras if not brand and not AFTER_SEGMENT.search(e)]
    after = [e for e in extras if e not in before]
    return _clean(" ".join([*before, food.name, *after]))


def assign_unique_names(foods: list[Food]) -> list[Food]:
    """Make every phrase name stand for one food, so a phrase never teaches details it does not say.

    Foods sharing a surface name keep it only for the plain entry (no meaningful extra segment;
    'NFS' first, then FNDDS, then the lowest FDC id). The rest get ``specific_name``. Foods whose
    name is still shared, or longer than ``MAX_NAME_WORDS``, are dropped.
    """

    def rank(f: Food) -> tuple:
        return ("nfs" not in f.description.lower(), f.source != "survey_fndds", f.fdc_id)

    groups: dict[str, list[Food]] = {}
    for f in foods:
        groups.setdefault(f.name, []).append(f)
    named: dict[str, list[Food]] = {}
    for name, group in groups.items():
        plain = sorted((f for f in group if not _extras(f, DROP_SEGMENT)), key=rank)
        for f in group:
            new = name if plain and f is plain[0] else specific_name(f)
            named.setdefault(new, []).append(replace(f, name=new))
    out = []
    for name, group in named.items():
        if len(name.split()) <= MAX_NAME_WORDS:
            out.append(min(group, key=rank))
    return sorted(out, key=lambda f: f.fdc_id)


def _clean(name: str) -> str:
    return re.sub(r"\s+", " ", name).strip().lower()


_LEADING_QTY = re.compile(r"^\s*(\d+(?:\.\d+)?|\d+/\d+)\s+(.*)$")


def parse_portion(label: str, gram_weight: float) -> Portion | None:
    """Turn an FDC portion label into a per-unit portion, or None if it isn't usable."""
    if gram_weight <= 0 or EXCLUDE_PORTION.search(label):
        return None
    m = _LEADING_QTY.match(label)
    if not m:
        return None
    raw_qty, rest = m.groups()
    qty = float(eval_fraction(raw_qty))
    if qty <= 0:
        return None
    rest = re.sub(r"\([^)]*\)", "", rest).split(",")[0].strip()
    rest = re.sub(r"(\w+)/[\w-]+", r"\1", rest)  # 'small/regular fillet' -> 'small fillet'
    rest = re.sub(r"\b(\w+) or [\w\"-]+", r"\1", rest)  # 'medium or regular slice' -> 'medium slice'
    rest = re.sub(r"\s+", " ", rest).strip().lower()
    if not rest or len(rest.split()) > 3 or re.search(r"\d|inch", rest):
        return None
    if rest in MEASURE_UNITS:
        unit, kind = MEASURE_UNITS[rest], "measure"
    elif rest in SIZE_WORDS or rest.replace("-", " ") in SIZE_WORDS:
        unit, kind = rest.replace("-", " "), "size"
    else:
        unit, kind = rest, "piece"
    return Portion(label=label, grams=round(gram_weight / qty, 2), unit=unit, kind=kind)


def eval_fraction(text: str) -> float:
    if "/" in text:
        num, den = text.split("/")
        return float(num) / float(den)
    return float(text)


def select(foods: pd.DataFrame, portions: pd.DataFrame) -> list[Food]:
    keep = (
        (foods["source"] == "survey_fndds")
        | (foods["source"] == "foundation")
        | ((foods["source"] == "sr_legacy") & foods["food_category_id"].isin(SR_CATEGORIES))
    )
    # Carbohydrate "by difference" can come out slightly negative; such foods can't be labels.
    sane = (foods[["kcal", "protein", "carbs", "fat"]] >= 0).all(axis=1)
    chosen = foods[keep & sane & ~foods["description"].str.contains(EXCLUDE_FOOD)]
    by_food: dict[int, list[Portion]] = {}
    for row in portions.itertuples(index=False):
        p = parse_portion(row.portion, float(row.gram_weight))
        if p is not None:
            by_food.setdefault(int(row.fdc_id), []).append(p)
    out = []
    for row in chosen.itertuples(index=False):
        ps = _dedupe(by_food.get(int(row.fdc_id), []))
        out.append(
            Food(
                fdc_id=int(row.fdc_id),
                source=row.source,
                description=row.description,
                name=surface_name(row.description),
                kcal=float(row.kcal),
                protein=float(row.protein),
                carbs=float(row.carbs),
                fat=float(row.fat),
                portions=ps,
            )
        )
    return assign_unique_names(out)


def _dedupe(ps: list[Portion]) -> list[Portion]:
    seen, out = set(), []
    for p in ps:
        if p.unit not in seen:
            seen.add(p.unit)
            out.append(p)
    return out


def write(foods: list[Food], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as fh:
        for f in foods:
            fh.write(json.dumps(asdict(f), ensure_ascii=False) + "\n")


def read(path: Path = BUILD_DIR / "foods.jsonl") -> list[Food]:
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        d = json.loads(line)
        d["portions"] = [Portion(**p) for p in d["portions"]]
        out.append(Food(**d))
    return out


def main() -> None:
    from common.lookup import foods, portions

    chosen = select(foods(), portions())
    write(chosen, BUILD_DIR / "foods.jsonl")
    by_source = pd.Series([f.source for f in chosen]).value_counts().to_dict()
    with_portions = sum(bool(f.portions) for f in chosen)
    print(json.dumps({"foods": len(chosen), "by_source": by_source, "with_portions": with_portions}))


if __name__ == "__main__":
    main()
