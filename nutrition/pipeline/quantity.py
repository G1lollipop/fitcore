"""Rule-based parse of one food segment into quantity, unit and food mention.

    "two large eggs"              -> 2, "large", "eggs"
    "half a cup of dry rolled oats" -> 0.5, "cup", "dry rolled oats"
    "caesar salad, no dressing, 2 cups" -> 2, "cup", "caesar salad, no dressing"

It is the non-LLM parse baseline (plan step R2) and gives the retrieval set its mentions.
A model parse replaces it in the pipeline; this one has to be simple and predictable, not complete.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

NUMBER_WORDS = {
    "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20,
    "a couple": 2, "a couple of": 2, "a few": 3, "a dozen": 12, "dozen": 12,
}  # fmt: skip
FRACTION_WORDS = {"half": 0.5, "quarter": 0.25, "third": 1 / 3}

# Unit spellings -> canonical unit. Measures convert by weight or volume; the rest are household units.
UNITS = {
    "g": "g", "gram": "g", "grams": "g", "kg": "kg",
    "oz": "oz", "ounce": "oz", "ounces": "oz", "lb": "lb", "lbs": "lb", "pound": "lb", "pounds": "lb",
    "fl oz": "fl oz", "fluid ounce": "fl oz", "fluid ounces": "fl oz",
    "ml": "ml", "milliliter": "ml", "milliliters": "ml", "l": "l", "liter": "l", "liters": "l",
    "cup": "cup", "cups": "cup", "c": "cup",
    "tbsp": "tbsp", "tablespoon": "tbsp", "tablespoons": "tbsp", "tbs": "tbsp",
    "tsp": "tsp", "teaspoon": "tsp", "teaspoons": "tsp",
    "slice": "slice", "slices": "slice", "piece": "piece", "pieces": "piece", "pc": "piece",
    "can": "can", "cans": "can", "bottle": "bottle", "bottles": "bottle", "glass": "glass",
    "glasses": "glass", "bowl": "bowl", "bowls": "bowl", "plate": "plate", "plates": "plate",
    "handful": "handful", "handfuls": "handful", "bar": "bar", "bars": "bar", "wedge": "wedge",
    "wedges": "wedge", "spear": "spear", "spears": "spear", "box": "box", "boxes": "box",
    "bag": "bag", "bags": "bag", "ear": "ear", "ears": "ear", "serving": "serving",
    "servings": "serving", "order": "order", "orders": "order", "scoop": "scoop", "scoops": "scoop",
    "container": "container", "containers": "container", "cup of": "cup", "packet": "packet",
    "packets": "packet", "stick": "stick", "sticks": "stick", "strip": "strip", "strips": "strip",
    "fillet": "fillet", "fillets": "fillet", "carton": "carton", "mug": "mug", "shot": "shot",
}  # fmt: skip
SIZES = ("extra large", "extra-large", "jumbo", "large", "medium", "small", "mini", "thick", "thin")

_NUM = r"\d+(?:\.\d+)?(?:\s*/\s*\d+)?"
_UNIT_RE = "|".join(sorted((re.escape(u) for u in UNITS), key=len, reverse=True))
_SIZE_RE = "|".join(re.escape(s) for s in SIZES)
_WORD_NUM_RE = "|".join(sorted((re.escape(w) for w in NUMBER_WORDS), key=len, reverse=True))
_LEAD = re.compile(r"^(?:i\s+(?:had|ate|drank)|had|ate|drank|just)\s+", re.IGNORECASE)


@dataclass(frozen=True)
class Parsed:
    qty: float
    unit: str | None  # canonical unit, a size word ("large"), "size unit" ("small box"), or None
    mention: str  # the food words, lowercased


def _number(text: str) -> float:
    text = text.replace(" ", "")
    if "/" in text:
        num, den = text.split("/")
        return float(num) / float(den)
    return float(text)


def _amount(text: str) -> tuple[float | None, str]:
    """Leading amount of ``text`` and the rest: '1 1/2 cups x', 'one and a half', 'half a', '20'."""
    t = text.strip()
    m = re.match(rf"^({_NUM})\s+(?:and\s+)?(\d+\s*/\s*\d+)\s+(.*)$", t)  # "1 1/2 cups", "1 and 1/2"
    if m:
        return _number(m[1]) + _number(m[2]), m[3]
    m = re.match(rf"^({_WORD_NUM_RE})\s+and\s+(?:a\s+)?(half|quarter|third)\s+(.*)$", t, re.I)
    if m:  # "one and a half tablespoons"
        return NUMBER_WORDS[m[1].lower()] + FRACTION_WORDS[m[2].lower()], m[3]
    m = re.match(r"^(?:a\s+|one\s+)?(half|quarter|third)\s+(?:of\s+)?(?:an?\s+)?(.*)$", t, re.I)
    if m:  # "half a cup", "a quarter cup", "half an avocado"
        return FRACTION_WORDS[m[1].lower()], m[2]
    m = re.match(rf"^({_NUM})\s*(.*)$", t)  # "100g" and "100 g" both
    if m and m[2]:
        return _number(m[1]), m[2]
    m = re.match(rf"^({_WORD_NUM_RE})\s+(.*)$", t, re.I)
    if m:
        return float(NUMBER_WORDS[m[1].lower()]), m[2]
    return None, t


def _unit(text: str) -> tuple[str | None, str]:
    """Leading size and/or unit of ``text`` ('large bag of chips' -> 'large bag', 'chips')."""
    t = text.strip()
    size = None
    m = re.match(rf"^({_SIZE_RE})\b\s*(.*)$", t, re.I)
    if m:
        size, t = m[1].lower().replace("-", " "), m[2]
    m = re.match(rf"^({_UNIT_RE})\b\.?\s*(?:of\s+)?(.*)$", t, re.I)
    if m and m[2]:
        unit = UNITS[m[1].lower()]
        return (f"{size} {unit}" if size else unit), m[2]
    return size, t


def parse(segment: str) -> Parsed:
    """Quantity, unit and mention of one food segment. Never fails: no amount means quantity 1."""
    text = _LEAD.sub("", segment.strip().lower())
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"^(?:an?|one) whole (?=\w)", "1 ", text)  # "a whole avocado"
    qty, rest = _amount(text)
    unit, rest = _unit(rest)
    if qty is None:
        # A trailing amount: "caesar salad, no dressing, 2 cups"; "avocado toast, one slice".
        m = re.match(rf"^(.*?),?\s+({_NUM}|{_WORD_NUM_RE})\s+({_UNIT_RE})\.?$", rest, re.I)
        if m and m[1]:
            raw = m[2].lower()
            qty = float(NUMBER_WORDS[raw]) if raw in NUMBER_WORDS else _number(raw)
            unit, rest = UNITS[m[3].lower()], m[1]
    # "2 oz deli turkey" reads the same as "deli turkey, 2 oz"; "20 oz bottle of coke": the bottle
    # only says what held the 20 oz.
    if unit in {"oz", "fl oz", "ml", "g"}:
        rest = re.sub(rf"^(?:{_UNIT_RE})\s+of\s+", "", rest, flags=re.I)
    mention = re.sub(r"^(?:of|an?|the)\s+", "", rest.strip(" ,.")).strip(" ,.")
    return Parsed(qty=qty if qty is not None else 1.0, unit=unit, mention=mention)
