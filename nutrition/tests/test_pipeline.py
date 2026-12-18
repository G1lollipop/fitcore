from pathlib import Path

import pytest

from eval.retrieval_set import head, words
from pipeline.quantity import parse
from pipeline.retrieve import BM25, expand, tokens


@pytest.mark.parametrize(
    "segment, qty, unit, mention",
    [
        ("two large eggs", 2, "large", "eggs"),
        ("half a cup of dry rolled oats", 0.5, "cup", "dry rolled oats"),
        ("1/4 cup almonds", 0.25, "cup", "almonds"),
        ("1.5 cups of white rice", 1.5, "cup", "white rice"),
        ("one and a half tablespoons of peanut butter", 1.5, "tbsp", "peanut butter"),
        ("120g salmon fillet, baked", 120, "g", "salmon fillet, baked"),
        ("20 oz bottle of coca cola", 20, "oz", "coca cola"),
        ("a small box of raisins", 1, "small box", "raisins"),
        ("caesar salad, no dressing, 2 cups", 2, "cup", "caesar salad, no dressing"),
        ("a whole avocado", 1, None, "avocado"),
        ("a Big Mac", 1, None, "big mac"),
        ("I had 3 scrambled eggs", 3, None, "scrambled eggs"),
        ("water", 1, None, "water"),
    ],
)
def test_parse_reads_quantity_unit_and_mention(segment, qty, unit, mention):
    p = parse(segment)
    assert (p.qty, p.unit, p.mention) == (pytest.approx(qty), unit, mention)


def test_aliases_add_fdc_words_on_whole_words_only():
    assert expand("large coke") == "large coke cola"
    assert expand("popcorn") == "popcorn"  # "pop" is soda only as its own word
    assert expand("avocado toast") == "avocado toast bread toasted"


def test_tokens_singularize_and_drop_bookkeeping_words():
    assert tokens("Tomatoes, cherry, NFS") == ["tomato", "cherry"]
    assert tokens("3 strawberries") == ["3", "strawberry"]


def test_bm25_prefers_the_document_with_the_rare_word():
    docs = [tokens(t) for t in ["cherry pie", "tomatoes red ripe cherry", "tomatoes canned", "pie apple"]]
    s = BM25(docs).scores(tokens("cherry tomatoes"))
    assert max(s, key=s.get) == 1


def test_head_skips_group_names_so_variants_are_compared_by_the_food():
    assert head("Fish, salmon, Atlantic, wild, cooked") == {"salmon"}
    assert head("Noodles, egg, cooked") == {"noodle"}
    assert head("one of: Grapes, red or green") == {"grape"}
    # "Orange juice" names more than an orange: not an acceptable answer for "3 oranges".
    assert not head("Orange juice, raw") <= head("Oranges, raw") | words("oranges")


# ---------------------------------------------------------------- compute and model replies
def _entry(portions, kcal=100.0):
    from data.foods import Portion
    from pipeline.catalog import Entry

    return Entry(
        1, "sr_legacy", "Test food", "test food", kcal, 1.0, 1.0, 1.0, [Portion(*p) for p in portions]
    )


def test_grams_use_weight_then_volume_density_then_portion():
    from pipeline.compute import grams_for

    milk = _entry([("1 cup", 244.0, "cup", "measure"), ("1 fl oz", 30.5, "fl oz", "measure")])
    assert grams_for(100, "g", milk) == 100
    assert grams_for(2, "tbsp", milk) == pytest.approx(2 * 14.79 / 236.6 * 244.0)
    assert grams_for(20, "oz", milk) == pytest.approx(20 * 30.5, rel=0.01)  # a drink: fl oz
    egg = _entry([("1 large", 50.0, "large", "size")])
    assert grams_for(2, "large", egg, egg.portions[0]) == 100
    assert grams_for(1, "handful", egg, None, per_unit_g=30) == 30
    assert grams_for(1, "handful", egg) is None


def test_rule_portion_matches_unit_synonyms_and_defaults_to_medium():
    from pipeline.compute import rule_portion

    milk = _entry([("1 quart", 976.0, "quart", "piece"), ("1 cup", 244.0, "cup", "measure")])
    assert rule_portion("glass", "milk", milk).unit == "cup"
    banana = _entry([("1 small", 101.0, "small", "size"), ("1 medium", 118.0, "medium", "size")])
    assert rule_portion(None, "bananas", banana).unit == "medium"
    nuts = _entry([("1 cup", 143.0, "cup", "measure"), ("1 almond", 1.2, "almond", "piece")])
    assert rule_portion(None, "almonds", nuts).unit == "almond"
    yogurt = _entry([("1 container", 170.0, "container", "piece")])
    assert rule_portion("cup", "greek yogurt", yogurt).unit == "container"  # no volume listed


def test_portions_rank_the_users_unit_then_medium_then_the_mention():
    from pipeline.compute import rank_portions

    bread = _entry([("1 small or thin slice", 22.0, "small thin slice", "piece"),
                    ("1 medium or regular slice", 33.0, "medium slice", "piece"),
                    ("1 large slice", 39.0, "large slice", "piece")])  # fmt: skip
    assert rank_portions(bread, "slices", "toast")[0].grams == 33.0
    tomato = _entry([("1 whole", 125.0, "whole", "piece"), ("1 cup", 180.0, "cup", "measure"),
                     ("1 cherry", 17.0, "cherry", "piece")])  # fmt: skip
    assert rank_portions(tomato, None, "cherry tomatoes")[0].unit == "cherry"
    assert rank_portions(tomato, "cup", "cherry tomatoes")[0].unit == "cup"


def test_a_listed_glass_beats_the_glass_to_cup_synonym_and_household_sizes_win():
    from data.foods import Portion
    from pipeline.catalog import Entry, catalog_portions
    from pipeline.compute import grams_for, household_grams

    glass, floz = Portion("1 glass", 180.0, "glass", "piece"), Portion("1 fl oz", 30.0, "fl oz", "measure")
    wine = Entry(1, "survey_fndds", "Wine, red", "red wine", 85.0, 0.1, 2.6, 0.0, [glass, floz])
    assert grams_for(1, "glass", wine, wine.portions[0]) == 180.0
    assert household_grams("glass", wine) == pytest.approx(150.0, rel=0.01)  # 5 fl oz
    assert household_grams("bottle", wine) is None
    kept = catalog_portions([Portion("1 slice, snack-size", 9.0, "slice", "piece"),
                             Portion("1 bottle (12 fl oz)", 372.0, "bottle", "piece"),
                             Portion("1 bottle (20 fl oz)", 620.0, "bottle", "piece"),
                             Portion("1 bottle (20 fl oz)", 620.0, "bottle", "piece")])  # fmt: skip
    assert [p.grams for p in kept] == [372.0, 620.0]
    cola = Entry(2, "sr_legacy", "Beverages, cola", "cola", 42.0, 0.0, 10.6, 0.0,
                 [Portion("1 can 8.4 fl oz", 258.0, "can", "piece"), floz])  # fmt: skip
    assert household_grams("can", cola) is None  # the product's own listed can wins


def test_inline_sized_labels_become_portions():
    from pipeline.catalog import label_portions

    assert [(p.unit, p.grams) for p in label_portions("1 serving 1/2 cup", 66.0)] == [("cup", 132.0)]
    assert [(p.unit, p.grams) for p in label_portions("1 can 8.4 fl oz", 258.0)] == [
        ("can", 258.0),
        ("fl oz", 30.71),
    ]
    assert [p.unit for p in label_portions("1 item 4 oz", 119.0)] == ["item"]
    assert label_portions("1 serving 3 oz", 85.0) == []


def test_model_replies_are_read_strictly():
    from pipeline.prompts import read_parse, read_select

    assert read_parse('{"items": [], "status": "unknown"}') == {"status": "unknown", "items": []}
    assert read_parse(
        '```json\n{"items": [{"mention": "eggs", "qty": 2, "unit": null}], "status": "ok"}\n```'
    )["items"] == [{"mention": "eggs", "qty": 2.0, "unit": None}]
    assert read_parse('{"items": [], "status": "ok"}') is None  # ok needs a food
    assert read_select('{"pick": 3, "portion": "b"}', 8) == {"pick": 2, "portion": 1, "grams": None}
    assert read_select('{"pick": "none"}', 8)["pick"] is None
    assert read_select('{"pick": 9, "portion": "a"}', 8) is None  # out of range


# ---------------------------------------------------------------- R3: generic label policy
def _food(fdc_id, description, kcal=100.0, source="sr_legacy", category=None, portions=()):
    from data.foods import Portion
    from pipeline.catalog import Entry

    return Entry(fdc_id, source, description, description.lower(), kcal, 1.0, 1.0, 1.0,
                 [Portion(*p) for p in portions], category)  # fmt: skip


def test_policy_avoids_nfs_added_fat_and_raw_meat_but_not_what_the_user_said():
    from pipeline.preference import preferred

    salmon = [
        _food(1, "Fish, salmon, NFS", 274, "survey_fndds", 2402),
        _food(2, "Fish, salmon, raw", 142, "sr_legacy", 15),
        _food(3, "Fish, salmon, baked or broiled, no added fat", 182, "survey_fndds", 2402),
    ]
    assert preferred("salmon", salmon) == 2
    assert preferred("raw salmon", salmon) == 1
    chicken = [_food(4, "Chicken, fried"), _food(5, "Chicken, roasted")]
    assert preferred("fried chicken", chicken) == 0


def test_policy_prefers_nfs_to_a_different_food_the_user_didnt_name():
    from pipeline.preference import head_words, preferred

    almonds = [_food(6, "Almonds, honey roasted"), _food(7, "Nuts, almonds, NFS", source="survey_fndds")]
    assert preferred("almonds", almonds) == 1
    assert head_words("Nuts, NFS") == {"nut"}
    assert preferred("lentils", [_food(8, "Bread, rye")]) is None  # no candidate names it


def test_selector_portion_labels_use_the_shown_letter_and_skip_unknown_units():
    from data.make_selector import portion_label

    banana = _food(9, "Bananas, raw", portions=[("1 small", 101.0, "small", "size"),
                                                ("1 medium", 118.0, "medium", "size"),
                                                ("1 cup", 150.0, "cup", "measure")])  # fmt: skip
    assert portion_label(banana, "bananas", None, "medium", 118.0) == "a"  # medium ranks first
    assert portion_label(banana, "bananas", "small", "small", 101.0) == "a"
    assert portion_label(banana, "bananas", "cup", None, None) is None  # a volume: code converts
    assert portion_label(banana, "bananas", "g", None, None) is None
    assert portion_label(banana, "bananas", "bunch", None, None) is False  # can't label: dropped


def test_selector_rebalance_keeps_every_lower_rank_and_none_and_caps_rank_1():
    import random

    from data.rebalance_selector import rebalance

    rows = [{"kind": "specific", "gold_rank": 1, "i": i} for i in range(80)]
    rows += [{"kind": "generic", "gold_rank": 3, "i": 100 + i} for i in range(10)]
    rows += [{"kind": "none", "i": 200 + i} for i in range(3)]
    out = rebalance(rows, 0.35, random.Random(0))
    assert sum(r.get("gold_rank") != 1 for r in out) == 13  # all rank 2-8 and "none" kept
    assert sum(r.get("gold_rank") == 1 for r in out) == 7  # 13 * 0.35 / 0.65, rounded
    assert len({r["i"] for r in out}) == len(out)


def test_strict_none_relatedness_catches_plurals_compounds_and_aliases():
    from data.rebalance_selector import related
    from pipeline.retrieve import expand

    assert related({"cookies"}, "Cookie, molasses")  # plural the stemmer turns into "cooky"
    assert related({"codfish"}, "Fish, cod, baked")  # compound
    assert related({"cornbread"}, "Bread, cornmeal and molasses")
    assert "frankfurter" in expand("hot dog")  # the alias words are added before matching
    assert related({"frankfurter"}, "Frankfurter, beef")
    assert not related({"rutabaga"}, "Jicama, raw")


# R6.0: the three pipeline misses R5 listed as known issues (eval/results/r5-test.md).


@pytest.mark.parametrize(
    "unit, want",
    [("grams", "g"), ("Gram", "g"), ("kilograms", "kg"), ("ounces", "oz"), ("oz.", "oz"), ("lbs", "lb"),
     ("fluid ounces", "fl oz"), ("Tablespoons", "tbsp"), ("teaspoons", "tsp"), ("cups", "cup"),
     ("milliliters", "ml"), ("glass", "cup"), ("large eggs", "large egg"), ("slices", "slice"), (None, None)],
)  # fmt: skip
def test_every_unit_spelling_normalizes(unit, want):
    from pipeline.compute import norm_unit

    assert norm_unit(unit) == want


def test_plural_grams_is_a_weight_not_a_count_of_portions():
    from pipeline.compute import grams_for

    rice = _entry([("1 cup", 158.0, "cup", "measure")])
    assert grams_for(200, "grams", rice, rice.portions[0]) == 200  # R5's g_rice_200 took 200 cups
    assert grams_for(8, "ounces", rice) == pytest.approx(8 * 28.3495)
    assert grams_for(2, "tablespoons", rice) == pytest.approx(2 * 14.79 / 236.6 * 158.0)


def test_canonical_mention_singularizes_only_into_catalog_words():
    from pipeline.compute import canonical_mention

    vocab = frozenset({"egg", "cookie", "peach", "tomato", "fry", "french", "milk", "2%"})
    assert canonical_mention("Eggs", vocab) == canonical_mention("egg", vocab) == "egg"
    assert canonical_mention("cookies", vocab) == "cookie"  # not "cooky"
    assert canonical_mention("peaches", vocab) == "peach"
    assert canonical_mention("tomatoes", vocab) == "tomato"
    assert canonical_mention("french fries", vocab) == "french fry"
    assert canonical_mention("hummus", vocab) == "hummus"
    assert canonical_mention("molasses", vocab) == "molasses"
    assert canonical_mention("bus", vocab | {"b"}) == "bus"  # never a 1-2 letter stem


class _FakeRetriever:
    def __init__(self, entries):
        self.entries, self.queries = entries, []

    def search(self, mention, k):
        from pipeline.retrieve import Hit

        self.queries.append(mention)
        return [Hit(e, 1.0) for e in self.entries[:k]]


def test_one_food_gets_the_same_candidates_and_question_at_every_count():
    from eval.pipeline_run import candidates_for
    from pipeline.prompts import select_messages

    egg = _entry([("1 large", 50.0, "large", "size")])
    r = _FakeRetriever([egg])
    vocab = frozenset({"egg"})
    one = candidates_for("egg", None, r, vocab)
    two = candidates_for("eggs", None, r, vocab)
    assert one[0] == two[0] == "egg" and r.queries == ["egg", "egg"]
    assert select_messages(one[0], 1, None, one[1], few_shot=False) == select_messages(
        two[0], 1, None, two[1], few_shot=False
    )


def test_entries_without_portions_are_dropped_for_counts_but_kept_for_weights():
    from eval.pipeline_run import candidates_for

    no_portions = _entry([])  # like Foundation "Eggs, Grade A, Large"
    egg = _entry([("1 large", 50.0, "large", "size")])
    r = _FakeRetriever([no_portions, egg])
    vocab = frozenset({"egg"})
    assert candidates_for("large egg", "large", r, vocab)[1] == [egg]
    assert candidates_for("egg", "g", r, vocab)[1] == [no_portions, egg]
    assert candidates_for("egg", None, _FakeRetriever([no_portions]), vocab)[1] == [no_portions]


# ---------------------------------------------------------------- R6.4: removal labels, drink sizes
# These run on a small synthetic catalog (the foods they name, with the same kinds of portions as
# catalog r3 but made-up weights), and again on the real catalog wherever it has been built.
SYNTHETIC_CATALOG = Path(__file__).parent / "fixtures" / "catalog-synthetic.jsonl"


@pytest.fixture(scope="module", params=["synthetic", "real"])
def entry_named(request):
    from pipeline import catalog

    if request.param == "synthetic":
        entries = catalog.load(SYNTHETIC_CATALOG)
    elif catalog.CATALOG_PATH.exists():
        entries = catalog.load()
    else:
        pytest.skip("local catalog r3 not present")
    return lambda description: next(e for e in entries if e.description == description)


@pytest.mark.parametrize(
    ("description", "mention", "expected"),
    [
        ("Pizza, no cheese, thin crust", "pizza", 1),
        ("Pot pie, no meat", "pot pie", 1),
        ("Pot pie, no meat", "pot pie no meat", 0),  # the user asked for it
        ("Barbecue beef, no sauce", "bbq beef", 1),  # sauce defines barbecue
        ("Chicken drumstick, grilled without sauce, skin not eaten", "grilled chicken drumstick", 0),
        ("Beans, black, mature seeds, cooked, boiled, without salt", "black beans", 0),
    ],
)
def test_removed_counts_usual_parts_left_out(entry_named, description, mention, expected):
    from pipeline.preference import content_words, removed

    assert removed(entry_named(description), content_words(mention)) == expected


@pytest.mark.parametrize(
    ("description", "unit", "fl_oz"),
    [
        ("Beer", None, 12.0),  # "two beers": one standard drink each
        ("Alcoholic beverage, wine, table, red", None, 5.0),
        ("Orange juice, 100%, NFS", "glass", 8.0),  # not the "with ice" fl oz
        ("Milk, whole", "glass", 8.0),
    ],
)
def test_household_drink_sizes(entry_named, description, unit, fl_oz):
    from pipeline.compute import VOLUME_ML, _volume_portion, household_grams

    e = entry_named(description)
    base = _volume_portion(e)
    per_fl_oz = base.grams / (VOLUME_ML[base.unit] / VOLUME_ML["fl oz"])
    assert household_grams(unit, e) == pytest.approx(fl_oz * per_fl_oz, rel=1e-6)


def test_household_leaves_coconut_milk_and_mixed_drinks(entry_named):
    from pipeline.compute import household_grams

    assert household_grams("glass", entry_named("Coconut milk")) is None
    assert household_grams(None, entry_named("Vodka and water")) is None
