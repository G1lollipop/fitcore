from pathlib import Path

import pytest
from pydantic import ValidationError

from common.fdc import label_for, load_foods, load_portions
from common.schema import Prediction, output_json_schema

FIXTURES = Path(__file__).parent / "fixtures" / "fdc"


def test_sr_legacy_drops_foods_missing_macros():
    foods = load_foods("sr_legacy", FIXTURES)
    assert foods["description"].tolist() == ["Egg, whole, raw, fresh"]
    egg = foods.iloc[0]
    assert (egg["kcal"], egg["protein"], egg["carbs"], egg["fat"]) == (143, 12.56, 0.72, 9.51)


def test_fndds_legacy_nutrient_numbers_are_mapped():
    egg = load_foods("survey_fndds", FIXTURES).iloc[0]
    assert (egg["kcal"], egg["protein"], egg["carbs"], egg["fat"]) == (143, 12.4, 0.96, 9.96)


def test_foundation_keeps_only_foods_and_falls_back_to_atwater_specific_energy():
    foods = load_foods("foundation", FIXTURES)
    assert foods["fdc_id"].tolist() == [20]  # the sub-sample record is not a food
    assert foods.iloc[0]["kcal"] == 61  # 2048 before 2047 when 1008 is missing


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ("sr_legacy", [("1 large", 50.0)]),  # zero-gram row dropped
        ("survey_fndds", [("1 egg", 50.0)]),  # "Quantity not specified" dropped
        ("foundation", [("1 cup", 244.0)]),
    ],
)
def test_portion_text_per_release(source, expected):
    portions = load_portions(source, FIXTURES)
    assert list(zip(portions["portion"], portions["gram_weight"], strict=True)) == expected


def test_label_scales_with_grams():
    egg = load_foods("sr_legacy", FIXTURES).iloc[0]
    one, three = label_for(egg, 50), label_for(egg, 150)
    assert three["kcal"] == pytest.approx(3 * one["kcal"], abs=0.1)
    assert three == {"kcal": 214.5, "protein": 18.8, "carbs": 1.1, "fat": 14.3}
    with pytest.raises(ValueError):
        label_for(egg, 0)


def test_prediction_status_rules():
    item = dict(food="Egg", qty=2, unit="large", grams=100, kcal=143, protein=12.6, carbs=0.7, fat=9.5)
    assert Prediction(items=[item, item], status="ok").totals()["kcal"] == 286
    assert Prediction(status="unknown").items == []
    with pytest.raises(ValidationError):
        Prediction(status="ok")
    with pytest.raises(ValidationError):
        Prediction(items=[item], status="unknown")
    with pytest.raises(ValidationError):
        Prediction(items=[{**item, "grams": 0}], status="ok")


def test_json_schema_is_exportable():
    schema = output_json_schema()
    assert schema["properties"]["status"]["enum"] == ["ok", "unknown"]
