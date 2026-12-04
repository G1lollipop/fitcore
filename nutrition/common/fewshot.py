"""Few-shot examples for prompted open models (Phase 2, arms B2/B3), prompt version ``p1-fs4``.

The four examples use foods and phrasings that appear in no eval set (checked by
``tests/test_fewshot.py`` with the training generator's near-duplicate rule). Their
answers are computed from FDC like every other label: grams x per-gram values.
"""

from __future__ import annotations

import json
from functools import lru_cache

from common.fdc import label_for
from common.prompt import SYSTEM_PROMPT, user_message

FEWSHOT_VERSION = "p1-fs4"

# (phrase, [(fdc_id, qty, unit, grams per unit)]) ; an empty list means "unknown".
EXAMPLES: list[tuple[str, list[tuple[int, float, str, float]]]] = [
    ("2 kiwis", [(168153, 2, "fruit", 69)]),
    ("a tablespoon of maple syrup", [(169661, 1, "tbsp", 20)]),
    (
        "6 oz roasted pork tenderloin and a cup of green beans",
        [(168250, 6, "oz", 28.35), (2709855, 1, "cup", 145)],
    ),
    ("dinner at my parents' place", []),
]


@lru_cache(maxsize=1)
def examples() -> list[tuple[str, dict]]:
    from common import lookup

    out = []
    for phrase, items in EXAMPLES:
        rendered = []
        for fdc_id, qty, unit, per_unit in items:
            food = lookup.food(fdc_id)
            grams = round(qty * per_unit, 1)
            rendered.append(
                {
                    "food": food["description"],
                    "qty": qty,
                    "unit": unit,
                    "grams": grams,
                    **label_for(food, grams),
                }
            )
        out.append((phrase, {"items": rendered, "status": "ok" if rendered else "unknown"}))
    return out


def messages(phrase: str) -> list[dict]:
    """System prompt, four worked examples as chat turns, then the phrase."""
    msgs = [{"role": "system", "content": SYSTEM_PROMPT}]
    for ex_phrase, answer in examples():
        msgs.append({"role": "user", "content": user_message(ex_phrase)})
        msgs.append({"role": "assistant", "content": json.dumps(answer)})
    msgs.append({"role": "user", "content": user_message(phrase)})
    return msgs
