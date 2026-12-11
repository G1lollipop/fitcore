"""R6.3: the rewrite guard keeps labels honest (data/rewrite_selector.py)."""

import pytest

from data.rewrite_selector import clean_rewrite, faithful


@pytest.mark.parametrize(
    ("original", "rewrite"),
    [
        ("drink of brewed black pre-sweetened with sugar iced tea", "unsweetened iced black tea"),
        ("meatless school lunch pasta with sauce", "school lunch pasta with sauce"),
        ("baked potato peel not eaten with meat", "baked potato, no skin, no meat"),
        ("whole grain restaurant pasta with cream sauce", "restaurant pasta w/ cream sauce"),
        ("queso anejo", "aged cheddar cheese"),
        ("oatmeal cookies", "fried oatmeal cookies"),
        ("miniature size of reduced fat wheat crackers", "reduced fat wheat crackers"),
        ("chop", "chopped"),
        ("fruit juice drink", "fruit juice"),
    ],
)
def test_rewrites_that_change_the_food_are_rejected(original, rewrite):
    assert not faithful(original, rewrite)


@pytest.mark.parametrize(
    ("original", "rewrite"),
    [
        ("decaffeinated nonfat latte coffee", "decaf nonfat latte"),
        ("t-bone steaks lean only eaten", "lean t-bone steak"),
        ("beans from canned", "canned beans"),
        ("hot chocolate / cocoa", "hot cocoa"),
        ("broccoli", "broccoli"),
        ("ears pork", "pork ears"),
        ("blueberries", "blueberry"),
    ],
)
def test_faithful_rewrites_pass(original, rewrite):
    assert faithful(original, rewrite)


def test_clean_rewrite():
    assert clean_rewrite('"Toasted sprouted wheat bread."\nextra', "x") == "toasted sprouted wheat bread"
    assert clean_rewrite("2 eggs", "egg") is None  # a quantity crept in
    assert clean_rewrite("85/15 ground beef", "ground beef 85% lean meat / 15% fat") == "85/15 ground beef"
    assert clean_rewrite("", "egg") is None
