import math

import pytest

from eval.score import (
    bootstrap_ci,
    compare,
    mcnemar_exact,
    paired_bootstrap_diff,
    score_item,
    summarize,
    wilson_ci,
)


def item(pid, rule="fdc20", rng=(80, 120), ref=100, expect="ok", cat="weight"):
    return {
        "id": pid,
        "rule": rule,
        "kcal_range": list(rng) if rng else None,
        "kcal_ref": ref,
        "expect_status": expect,
        "category": cat,
    }


def pred(kcal=100, status="ok", valid=True):
    return {"valid": valid, "status": status, "kcal": kcal}


def test_in_range_is_inclusive_at_both_ends():
    assert score_item(item("a"), pred(80))["in_range"]
    assert score_item(item("a"), pred(120))["in_range"]
    assert not score_item(item("a"), pred(121))["in_range"]


def test_invalid_missing_or_unknown_reply_is_a_miss():
    assert not score_item(item("a"), pred(valid=False))["in_range"]
    assert not score_item(item("a"), None)["in_range"]
    unknown = score_item(item("a"), pred(status="unknown"))
    assert not unknown["in_range"] and "abs_err" not in unknown


def test_errors_and_near_zero_have_no_percentage_error():
    s = score_item(item("a"), pred(130))
    assert s["abs_err"] == 30 and s["ape"] == pytest.approx(0.3)
    z = score_item(item("z", rule="near_zero", rng=(0, 10), ref=2, cat="zero"), pred(5))
    assert z["in_range"] and "ape" not in z


def test_unscored_and_unknown_rules_only_check_status():
    s = score_item(item("v", rule="unscored", rng=None, ref=None), pred(999))
    assert "in_range" not in s and s["status_correct"]
    u = score_item(item("u", rule="unknown", rng=None, ref=None, expect="unknown"), pred(status="unknown"))
    assert u["status_correct"]


def test_summary_unknown_metrics():
    items = [
        item("u1", "unknown", None, None, "unknown", "unknown"),
        item("u2", "unknown", None, None, "unknown", "unknown"),
        item("v", "unscored", None, None),
    ]
    scored = [
        score_item(items[0], pred(status="unknown")),
        score_item(items[1], pred(300)),
        score_item(items[2], pred(status="unknown")),
    ]
    s = summarize(scored)
    assert (s["unknown_recall"].k, s["unknown_recall"].n) == (1, 2)
    assert (s["unknown_precision"].k, s["unknown_precision"].n) == (1, 2)
    assert (s["false_unknown"].k, s["false_unknown"].n) == (1, 1)


def test_bootstrap_ci_brackets_the_mean_and_is_deterministic():
    vals = [1.0] * 30 + [0.0] * 70
    lo, hi = bootstrap_ci(vals)
    assert lo < 0.3 < hi
    assert (lo, hi) == bootstrap_ci(vals)
    assert bootstrap_ci([1.0] * 10) == (1.0, 1.0)
    assert all(math.isnan(x) for x in bootstrap_ci([]))


def test_paired_diff_sign_is_b_minus_a():
    diff, lo, hi = paired_bootstrap_diff([0, 0, 0, 0], [1, 1, 1, 1])
    assert (diff, lo, hi) == (1, 1, 1)
    with pytest.raises(ValueError):
        paired_bootstrap_diff([0], [0, 1])


def test_mcnemar_exact_matches_binomial():
    # 10 discordant pairs, all favouring b: p = 2 * 0.5**10
    m = mcnemar_exact([False] * 10, [True] * 10)
    assert (m["a_only"], m["b_only"]) == (0, 10)
    assert m["p"] == pytest.approx(2 / 1024)
    assert mcnemar_exact([True, False], [True, False])["p"] == 1.0
    # symmetric discordance is never significant
    assert mcnemar_exact([True, False] * 5, [False, True] * 5)["p"] == 1.0


def test_compare_pairs_only_shared_scored_items():
    items = [item("a"), item("b"), item("v", "unscored", None, None)]
    sa = [score_item(items[0], pred(100)), score_item(items[1], pred(500)), score_item(items[2], pred())]
    sb = [score_item(items[0], pred(100)), score_item(items[1], pred(100)), score_item(items[2], pred())]
    c = compare(items, sa, sb)
    assert c["n"] == 2 and c["diff"] == pytest.approx(0.5)
    assert (c["mcnemar"]["a_only"], c["mcnemar"]["b_only"]) == (0, 1)


def test_wilson_ci_known_values_and_edges():
    lo, hi = wilson_ci(0, 10)
    assert lo == pytest.approx(0.0) and hi == pytest.approx(0.2775, abs=1e-3)
    lo, hi = wilson_ci(10, 10)
    assert hi == pytest.approx(1.0) and lo == pytest.approx(0.7225, abs=1e-3)
    lo, hi = wilson_ci(6, 14)
    assert lo == pytest.approx(0.2138, abs=1e-3) and hi == pytest.approx(0.6741, abs=1e-3)
    assert all(math.isnan(x) for x in wilson_ci(0, 0))
