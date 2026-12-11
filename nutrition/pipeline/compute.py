"""Step 4: grams and macros, in code. Also the rule-based portion choice of the non-LLM baseline.

Grams come from, in order:
1. A weight the user gave (g, kg, oz, lb). "oz" of a drink that only lists fluid ounces is fl oz.
2. A volume the user gave (cup, tbsp, tsp, fl oz, ml, l), converted through one of the food's own
   volume portions. USDA's "1 cup = 244 g" carries the density, so code never guesses it.
3. The chosen household portion x the quantity ("2 large eggs" = 2 x 50 g).
4. A per-unit gram estimate from the selector, when no listed portion fits ("a handful").

Before any of these, a portion named exactly like the user's unit wins over the unit synonyms
("a glass of wine" uses the wine's own glass, not a cup). The pipeline also applies
``household_grams`` (standard drink and bottle sizes) ahead of the selector's choice.

R6.0 fixes three R5 misses here (eval/results/r5-test.md, "Known issues"):
- ``norm_unit`` maps every spelling the parser can return ("grams", "ounces", "tablespoons",
  "fluid ounces") to the canonical unit, so "200 grams of rice" is a weight, not 200 portions;
- ``canonical_mention`` gives "egg" and "eggs" the same text, and the pipeline selects as if the
  quantity were 1, so a food gets the same USDA entry and portion at every count;
- ``weighable`` drops candidates code can't weigh for the unit (an entry with no portions, for a
  count), so the selector can't pick an entry that yields no grams.
"""

from __future__ import annotations

import re

from data.foods import Portion
from pipeline.catalog import Entry
from pipeline.quantity import UNITS

WEIGHT_G = {"g": 1.0, "kg": 1000.0, "oz": 28.3495, "lb": 453.592}
VOLUME_ML = {"cup": 236.6, "tbsp": 14.79, "tsp": 4.93, "fl oz": 29.57, "ml": 1.0, "l": 1000.0}
# What users say -> what USDA portions call it.
UNIT_SYNONYMS = {
    "glass": "cup", "mug": "cup", "pieces": "piece", "pc": "piece", "item": "piece",
    "tablespoon": "tbsp", "teaspoon": "tsp", "fluid ounce": "fl oz",
    "gram": "g", "gm": "g", "kilogram": "kg", "kilo": "kg", "litre": "l", "millilitre": "ml",
}  # fmt: skip
SIZE_WORDS = ("extra large", "jumbo", "large", "medium", "small", "regular", "mini", "thick", "thin")


def _singular(w: str) -> str:
    if len(w) > 3 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and w.endswith("oes"):
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def norm_unit(unit: str | None) -> str | None:
    """Canonical unit: "grams" -> "g", "Tablespoons" -> "tbsp", "large eggs" -> "large egg"."""
    if not unit:
        return None
    u = re.sub(r"\s+", " ", unit.lower().strip().rstrip("."))
    u = UNIT_SYNONYMS.get(u, UNITS.get(u, u))
    if u in VOLUME_ML or u in WEIGHT_G:
        return u
    words = [UNITS.get(w, _singular(w)) for w in u.split()]
    return " ".join(UNIT_SYNONYMS.get(w, w) for w in words)


def canonical_mention(mention: str, vocab: frozenset[str]) -> str:
    """One text per food whatever the count: "Eggs" and "egg" -> "egg", "cookies" -> "cookie".

    A plural becomes its singular only when the catalog (``vocab``, from ``catalog_words``) has that
    word: "cookies" -> "cookie" (not "cooky"), "peaches" -> "peach", while "hummus", "molasses"
    and "asparagus" stay as they are.
    """
    out = []
    for w in mention.lower().split():
        forms = [w[:-1], w[:-2], _singular(w)] if w.endswith("s") and not w.endswith("ss") else []
        out.append(next((f for f in forms if len(f) >= 3 and f in vocab), w))
    return " ".join(out)


def weighable(entry: Entry, unit: str | None) -> bool:
    """Can code weigh ``unit`` of this entry? A weight always; anything else needs a USDA portion."""
    return norm_unit(unit) in WEIGHT_G or bool(entry.portions)


def _volume_portion(entry: Entry) -> Portion | None:
    vols = [p for p in entry.portions if p.unit in VOLUME_ML and "with ice" not in p.label]  # ice is air
    order = ["cup", "tbsp", "fl oz", "tsp", "ml", "l"]
    return min(vols, key=lambda p: order.index(p.unit)) if vols else None


def grams_for(
    qty: float,
    unit: str | None,
    entry: Entry,
    portion: Portion | None = None,
    per_unit_g: float | None = None,
) -> float | None:
    """Total grams of ``qty`` ``unit`` of ``entry``; None when nothing gives a weight."""
    if portion is not None and unit and portion.unit.lower() == _singular(unit.lower().strip()):
        return qty * portion.grams  # the food lists the user's own word: "glass" here isn't a cup
    u = norm_unit(unit)
    if (
        u == "oz"
        and any(p.unit == "fl oz" for p in entry.portions)
        and not any(p.unit == "oz" for p in entry.portions)
    ):
        u = "fl oz"  # "20 oz gatorade": a drink measured by volume
    if u in WEIGHT_G:
        return qty * WEIGHT_G[u]
    if u in VOLUME_ML:
        base = portion if portion is not None and portion.unit in VOLUME_ML else _volume_portion(entry)
        if base is not None:
            return qty * VOLUME_ML[u] / VOLUME_ML[base.unit] * base.grams
    if portion is not None:
        return qty * portion.grams
    if per_unit_g:
        return qty * per_unit_g
    return None


def macros(entry: Entry, grams: float) -> dict[str, float]:
    return {m: round(getattr(entry, m) * grams / 100.0, 1) for m in ("kcal", "protein", "carbs", "fat")}


def _words(text: str) -> set[str]:
    return {_singular(w) for w in re.findall(r"[a-z]+", text.lower())}


def _portion_key(p: Portion, raw: str | None, u: str | None, mention_words: set[str]) -> int:
    pu = norm_unit(p.unit) or ""
    if raw and p.unit.lower() == raw:
        return 0  # the food lists the user's own word ("glass" of wine)
    if u and pu == u:
        return 1
    if u and (pu.split()[-1] == u.split()[-1] or (u.split()[0] in SIZE_WORDS and u.split()[0] in pu.split())):
        return 2
    if not u and p.kind != "measure" and any(w in pu.split() for w in ("medium", "regular")):
        return 3
    if not u and p.kind != "measure" and mention_words & set(pu.split()):
        return 4  # "cherry" for "cherry tomatoes", "thigh" for "chicken thigh"
    return 5


def rank_portions(entry: Entry, unit: str | None, mention: str) -> list[Portion]:
    """The food's portions, most likely meant first: the user's unit, then (with no unit) a medium or
    regular size, then one named by the mention; ties keep USDA's order, preferring medium/regular.
    The select prompt shows the first few in this order, so the right one isn't cut off."""
    raw = _singular(re.sub(r"\s+", " ", unit.lower().strip())) if unit else None
    u = norm_unit(unit)
    mention_words = _words(mention) - _words(" ".join(WEIGHT_G) + " " + " ".join(VOLUME_ML))

    def key(ip: tuple[int, Portion]) -> tuple[int, int, int]:
        i, p = ip
        regular = 0 if any(w in (norm_unit(p.unit) or "").split() for w in ("medium", "regular")) else 1
        return _portion_key(p, raw, u, mention_words), regular, i

    return [p for _, p in sorted(enumerate(entry.portions), key=key)]


def rule_portion(unit: str | None, mention: str, entry: Entry) -> Portion | None:
    """The non-LLM baseline's portion choice, also code's fallback when the selector gives none.

    The listed portion that names the user's unit; for a volume with none listed, the food's volume
    portion; with no unit ("2 bananas"), a medium or regular size, else a piece named like the food,
    else the first size or piece portion. None for a weight, or when nothing fits the unit's kind.
    """
    ps = entry.portions
    if not ps:
        return None
    u = norm_unit(unit)
    if u in WEIGHT_G:
        return None
    raw = _singular(unit.lower().strip()) if unit else None
    ranked = rank_portions(entry, unit, mention)
    mention_words = _words(mention)
    best = ranked[0]
    if u:
        if _portion_key(best, raw, u, mention_words) <= 2:
            return best
        if u in VOLUME_ML and _volume_portion(entry) is not None:
            return _volume_portion(entry)
    countable = [p for p in ranked if p.kind != "measure"]
    return countable[0] if countable else ps[0]


# Household defaults (R2b): what a unit means for a kind of drink when USDA's portion of the same
# name differs. Standard drinks are from the Dietary Guidelines for Americans 2020-2025 (5 fl oz of
# wine, 12 fl oz of beer, 1.5 fl oz of spirits); 20 fl oz is the US single-serve soda and sports
# drink bottle, 12 fl oz the can. Applied by code whatever the selector chose; measured on dev only.
# R6.4: a count with no unit ("two beers", key COUNT) is one standard drink, and "a glass" of juice,
# milk or water is 8 fl oz (one cup), the size USDA's own "1 glass" portions use. Chosen after the
# R6.4 pilot picked a 40 fl oz bottle for "two beers" and a school carton for "a glass of OJ".
COUNT = "(count)"
HOUSEHOLD_FL_OZ = [
    (re.compile(r"\bwine\b(?!.*\b(?:cooking|vinegar)\b)", re.I), {"glass": 5.0, COUNT: 5.0}),
    (re.compile(r"\bbeer\b", re.I), {"can": 12.0, "bottle": 12.0, COUNT: 12.0}),
    (
        re.compile(r"\b(?:whiskey|vodka|gin|rum|tequila|liquor|distilled)\b(?!.*\band\b)", re.I),
        {"shot": 1.5, COUNT: 1.5},
    ),  # fmt: skip
    (re.compile(r"\b(?:soft drink|cola|sports drink)\b", re.I), {"bottle": 20.0, "can": 12.0}),
    (
        re.compile(
            r"^(?!.*\b(?:coconut|evaporated|condensed)\b).*\b(?:juice|milk|water|lemonade|iced tea)\b", re.I
        ),
        {"glass": 8.0},
    ),  # fmt: skip
]


def household_grams(unit: str | None, entry: Entry) -> float | None:
    """Grams of ONE ``unit`` from the household defaults, through the food's own density; else None.

    A food that lists one portion of that unit with its size ("1 can 8.4 fl oz") keeps it: that is
    the product's own size. The default replaces generic portions ("1 glass") and picks among
    several sizes ("1 bottle (12 fl oz)", "1 bottle (20 fl oz)").
    """
    raw = _singular(unit.lower().strip()) if unit else COUNT
    listed = [p for p in entry.portions if p.unit == raw]
    if len(listed) == 1 and re.search(r"\d", listed[0].label[1:]):
        return None
    for pattern, sizes in HOUSEHOLD_FL_OZ:
        if raw in sizes and pattern.search(entry.description):
            base = _volume_portion(entry)
            if base is None:
                return None
            return sizes[raw] * VOLUME_ML["fl oz"] / VOLUME_ML[base.unit] * base.grams
    return None
