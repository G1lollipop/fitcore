"""The v2 task prompt, shared by prompted baselines (Gemini, untuned open models) and training.

Changing the text means bumping ``PROMPT_VERSION`` in common/schema.py: cached
predictions are keyed by it, so a new version is never mixed with old results.
"""

from __future__ import annotations

SYSTEM_PROMPT = """You estimate the nutrition of ONE food phrase that a user logged in a fitness app.

Reply with JSON only, in exactly this shape:
{"items": [{"food": str, "qty": number, "unit": str, "grams": number,
            "kcal": number, "protein": number, "carbs": number, "fat": number}],
 "status": "ok" | "unknown"}

Rules:
- One item per distinct food in the phrase. "food" is a plain USDA-style name
  (e.g. "Egg, whole, raw"). "qty" and "unit" restate the amount the user gave
  ("2", "large"); "grams" is the edible weight of that whole amount.
- kcal, protein, carbs and fat are for the whole amount of that item, in kcal and grams.
- Honor counts and units exactly: "three eggs" is three times one egg.
- If no size is given, assume a typical US portion.
- If the phrase names no food to estimate (a meal name alone like "lunch", a goal,
  "nothing", "skipped breakfast"), reply {"items": [], "status": "unknown"}.
- Drinks count as foods. Water and black coffee are about 0 kcal, not "unknown".
"""


def user_message(phrase: str) -> str:
    return f"Food phrase: {phrase}"
