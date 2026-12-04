import pandas as pd

from eval import grounded


def test_ground_row_recomputes_macros_from_matched_food(monkeypatch):
    egg = pd.Series(
        {"description": "Egg, whole, raw", "kcal": 143, "protein": 12.6, "carbs": 0.7, "fat": 9.5}
    )
    monkeypatch.setattr(grounded, "match", lambda name: (1, 100.0) if "egg" in name.lower() else None)
    monkeypatch.setattr(grounded.lookup, "food", lambda fdc_id: egg)
    row = {
        "valid": True,
        "status": "ok",
        "items": [
            {
                "food": "Egg",
                "qty": 2,
                "unit": "large",
                "grams": 100,
                "kcal": 999,
                "protein": 1,
                "carbs": 1,
                "fat": 1,
            },
            {
                "food": "Mystery",
                "qty": 1,
                "unit": "g",
                "grams": 10,
                "kcal": 50,
                "protein": 1,
                "carbs": 2,
                "fat": 3,
            },
        ],
    }
    stats = {"items": 0, "exact": 0, "unmatched": 0}
    out = grounded.ground_row(row, stats)
    assert out["items"][0]["kcal"] == 143 and out["items"][0]["fdc_id"] == 1
    assert out["items"][1]["kcal"] == 50 and out["items"][1]["fdc_id"] is None  # unmatched keeps its own
    assert out["kcal"] == 193 and stats == {"items": 2, "exact": 1, "unmatched": 1}


def test_unknown_and_invalid_rows_pass_through():
    stats = {"items": 0, "exact": 0, "unmatched": 0}
    for row in ({"valid": True, "status": "unknown", "items": []}, {"valid": False, "error": "x"}):
        assert grounded.ground_row(row, stats) == row


def test_words_strip_plurals():
    assert grounded.words("Eggs, scrambled") == {"egg", "scrambled"}
