import pytest

from common.schema import Prediction
from data import make_examples as mx
from data.foods import Food, Portion, parse_portion, surface_name


@pytest.mark.parametrize(
    "description, name",
    [
        ("Potato, mashed, NFS", "mashed potato"),
        ("Cheese, Colby", "colby cheese"),
        ("Grapes, raw", "grapes"),
        ("Pork, cured, bacon, cooked, restaurant", "bacon"),
        ("Fish, catfish, baked", "catfish"),
        ("McDONALD'S, Cheeseburger", "mcdonald's cheeseburger"),
        ("Restaurant, Chinese, fried rice, without meat", "fried rice"),
        ("Fast foods, hamburger; single, large patty", "hamburger"),
    ],
)
def test_surface_name(description, name):
    assert surface_name(description) == name


def test_parse_portion_units_and_per_unit_grams():
    assert parse_portion("1 cup, cooked, diced", 135) == Portion(
        "1 cup, cooked, diced", 135, "cup", "measure"
    )
    assert parse_portion("2 tbsp", 32).grams == 16 and parse_portion("2 tbsp", 32).unit == "tbsp"
    assert parse_portion("1 small/regular fillet", 140).unit == "small fillet"
    assert parse_portion("1 medium or regular slice", 36).unit == "medium slice"
    assert parse_portion("1 large", 50).kind == "size"
    for bad in (
        "1 cubic inch",
        "1 oz yields",
        "Quantity not specified",
        "Guideline amount per fl oz of beverage",
    ):
        assert parse_portion(bad, 10) is None


def egg():
    return Food(
        fdc_id=1,
        source="survey_fndds",
        description="Egg, whole, boiled",
        name="boiled egg",
        kcal=155,
        protein=12.6,
        carbs=1.1,
        fat=10.6,
        portions=[Portion("1 large", 50, "large", "size"), Portion("1 medium", 44, "medium", "size")],
    )


def rice():
    return Food(
        fdc_id=2,
        source="survey_fndds",
        description="Rice, white, cooked",
        name="white rice",
        kcal=130,
        protein=2.7,
        carbs=28.2,
        fat=0.3,
        portions=[Portion("1 cup", 158, "cup", "measure")],
    )


def test_item_labels_are_grams_times_per_gram():
    it = mx.item(egg(), 3, "large", 150)
    assert it == {
        "food": "Egg, whole, boiled",
        "qty": 3,
        "unit": "large",
        "grams": 150,
        "kcal": 232.5,
        "protein": 18.9,
        "carbs": 1.6,
        "fat": 15.9,
    }


def test_count_without_size_uses_medium():
    spec = mx.spec_count(egg(), mx.random.Random(1))
    (it,) = spec.items
    assert it["unit"] == "medium" and it["grams"] == pytest.approx(44 * it["qty"])


def test_pluralize():
    assert mx.pluralize("large egg") == "large eggs"
    assert mx.pluralize("cherry") == "cherries"
    assert mx.pluralize("sandwich") == "sandwiches"
    assert mx.pluralize_unit("bite size") == "bite size"


def test_near_duplicate_normalizes_numbers_and_plurals():
    a, b = mx.normalize("three eggs"), mx.normalize("3 egg")
    assert mx.near_duplicate(a, b, 0.8)
    assert not mx.near_duplicate(mx.normalize("5 eggs"), mx.normalize("3 eggs"), 0.8)


def test_build_is_deterministic_and_keeps_splits_apart(monkeypatch):
    monkeypatch.setattr(mx, "eval_phrases", lambda: [{"id": "e1", "phrase": "1 cup of white rice"}])
    foods = [egg(), rice()]
    cfg = {**mx.CONFIG, "n": 300, "heldout_food_share": 0.0}
    a, stats = mx.build(foods, cfg)
    b, _ = mx.build(foods, cfg)
    assert a == b
    phrases = [r["phrase"] for split in a.values() for r in split]
    assert len(phrases) == len(set(phrases))
    assert all(mx.normalize(p) != mx.normalize("1 cup of white rice") for p in phrases)
    assert stats["removed"].get("eval_near_duplicate", 0) >= 1
    for r in a["train"]:
        Prediction.model_validate(r["target"])  # every target satisfies the output contract
        if r["kind"] == "unknown":
            assert r["target"] == {"items": [], "status": "unknown"}


def test_heldout_foods_never_reach_train(monkeypatch):
    monkeypatch.setattr(mx, "eval_phrases", lambda: [])
    foods = [egg(), rice()]
    monkeypatch.setattr(mx, "heldout_ids", lambda *a: {2})
    splits, _ = mx.build(foods, {**mx.CONFIG, "n": 200})
    assert splits["heldout"] and all(2 not in r["fdc_ids"] for r in splits["train"] + splits["val"])
    assert all(2 in r["fdc_ids"] for r in splits["heldout"])
