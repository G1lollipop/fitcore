"""R8 N10c analysis (N12, stage A): a read-only, reproducible analysis of one arm-A and one arm-B run.

    python -m eval.r8_cache_analysis --run-a <A run id> --run-b <B run id>              # Markdown
    python -m eval.r8_cache_analysis --run-a ... --run-b ... --format json             # JSON
    python -m eval.r8_cache_analysis --run-a ... --run-b ... --out <new directory>     # both files

Both runs are adopted only through the protocol-v2 validators (``eval.r8_driver.load_request`` and
``serve.r8_bench_core.validate_raw``): a failed or protocol-v1 run, a run on other inputs, two runs of
the same arm and (in real mode) synthetic data are refused. Quality comes from the frozen scorer
(``eval.r8_bench.score_replies``) on each pass's own replies. The result is checked against each run's
saved ``summary.json`` when one exists, and the input files' hashes are checked unchanged at the end.

Nothing here writes outside an explicitly requested, not yet existing ``--out`` directory, reads
``eval/cache``, opens a sealed set, or calls Modal, a model or the network. The output contains
aggregates and at most three short example replies, never raw prompt or reply dumps.

**What the passes are.** The first singleton (conversation 0 alone) and the calibration warm-up (143
isolated singleton calls) exist to learn the provider's prompt token ids and are excluded from every
throughput figure. They are not user traffic. The 12 measured passes repeat the same 143 prompts, so
they are repeated measurements of one engine, not independent quality samples.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import statistics
import sys
from collections.abc import Sequence
from pathlib import Path

from eval import r8_bench as rb
from eval import r8_cache_cost as cost
from eval import r8_driver as drv

SCHEMA = "r8-n10c-analysis-v1"
PRIMARY_LABEL = "bs143-rep1"
REFERENCE_LABEL = "bs1-rep1"
N10_E4B_ENGINE_INIT_S = 170.1  # N10's single E4B engine-init observation (r8-ab-pilot.md); sensitivity only


# ------------------------------------------------------------------ loading
def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _input_files(run_id: str, bench: Path) -> dict[str, Path]:
    d = drv.run_dir(run_id, bench)
    names = ("request.json", "raw.json", "summary.json", "client.json", "dispatch.json")
    return {n: d / n for n in names if (d / n).exists()}


def load_valid_run(run_id: str, bench: Path, expected: dict | None = None) -> tuple[dict, dict]:
    """(request, raw) of a successful protocol-v2 run, or ValueError. A protocol-v1 or failed run is
    refused with a clear message before full validation."""
    from serve import r8_bench_core as core

    d = drv.run_dir(run_id, bench)
    if not (d / "raw.json").exists():
        raise ValueError(f"{run_id}: no raw.json")
    head = core.inspect_raw(drv._read(d / "raw.json"))
    if head["legacy"] or not head["scoreable_schema"]:
        raise ValueError(f"{run_id}: schema {head['schema']!r} is not a protocol-v2 raw result")
    if head["status"] != "ok":
        raise ValueError(f"{run_id}: status {head['status']!r}; only successful runs are analysed")
    req = drv.load_request(run_id, bench, expected)
    raw = core.validate_raw(drv._read(d / "raw.json"), req, expected)
    return req, raw


# ------------------------------------------------------------------ per pass
def exposure_schedule(labels: Sequence[str]) -> list[dict]:
    """Prior submissions of conversation 0 and of every other conversation before each pass starts.
    The first singleton sends conversation 0 once; every later pass sends each conversation once."""
    out, c0, rest = [], 0, 0
    for lbl in labels:
        out.append({"label": lbl, "conversation_0": c0, "other_conversations": rest})
        c0 += 1
        if lbl != "first-singleton":
            rest += 1
    return out


def pass_rows(raw: dict) -> list[dict]:
    """Recomputed per-pass timing from the raw calls, with explicit units and denominators."""
    windows = raw.get("nvml_windows") or {}
    rows = []
    for p in raw["passes"]:
        calls = p["calls"]
        n = sum(c["n"] for c in calls)
        wall = calls[-1]["end"] - calls[0]["start"]
        call_s = sum(c["end"] - c["start"] for c in calls)
        prov = sum(c["provider_s"] for c in calls)
        comp = sum(c["completion_tokens"] for c in calls)
        row = {
            "label": p["label"],
            "batch_size": p["batch_size"],
            "excluded": p["warmup"],
            "requests": n,
            "calls": len(calls),
            "call_fills": sorted({c["n"] for c in calls}),
            "wall_s": wall,
            "requests_per_s": n / wall,
            "prompt_tokens": sum(c["prompt_tokens"] for c in calls),
            "completion_tokens": comp,
            "output_tokens_per_s": comp / wall,
            "provider_s": prov,
            "in_call_wrapper_s": call_s - prov,
            "between_calls_s": wall - call_s,
            "provider_share_of_wall": prov / wall,
        }
        if p["batch_size"] == 1:
            lat = [c["end"] - c["start"] for c in calls]
            row["singleton_s"] = {
                "p50": rb.percentile(lat, 50),
                "p95": rb.percentile(lat, 95),
                "max": max(lat),
                "n": len(lat),
            }
        w = windows.get(p["label"]) or {}
        keys = ("n", "gpu_util_pct_mean", "gpu_util_pct_max", "mem_used_bytes_max")
        row["nvml"] = {k: w.get(k) for k in keys} if w.get("available") else "unavailable"
        rows.append(row)
    return rows


def batch_scaling(rows: Sequence[dict]) -> dict:
    """Median, min and max over the three repeats per batch size, and speedup over batch 1 (medians)."""
    by: dict[int, list[dict]] = {}
    for r in rows:
        if not r["excluded"]:
            by.setdefault(r["batch_size"], []).append(r)
    out = {}
    for bs, rs in sorted(by.items()):
        rps = [r["requests_per_s"] for r in rs]
        tps = [r["output_tokens_per_s"] for r in rs]
        out[str(bs)] = {
            "passes": len(rs),
            "requests_per_s": {"median": statistics.median(rps), "min": min(rps), "max": max(rps)},
            "output_tokens_per_s": {"median": statistics.median(tps), "min": min(tps), "max": max(tps)},
            "provider_share_of_wall_median": statistics.median(r["provider_share_of_wall"] for r in rs),
            "between_calls_s_median": statistics.median(r["between_calls_s"] for r in rs),
            "in_call_wrapper_s_median": statistics.median(r["in_call_wrapper_s"] for r in rs),
        }
    base = out["1"]["requests_per_s"]["median"]
    for v in out.values():
        v["speedup_vs_bs1"] = v["requests_per_s"]["median"] / base
    return out


def token_share(rows: Sequence[dict]) -> dict:
    """Prompt and completion token counts summed over the measured passes (counts, not compute)."""
    m = [r for r in rows if not r["excluded"]]
    pt, ct = sum(r["prompt_tokens"] for r in m), sum(r["completion_tokens"] for r in m)
    return {"prompt_tokens": pt, "completion_tokens": ct, "prompt_share": pt / (pt + ct)}


def nvml_coverage(raw: dict) -> dict:
    n = raw.get("nvml") or {}
    if not n.get("available"):
        return {"available": False, "reason": n.get("reason")}
    dev = n.get("device") or {}
    return {
        "available": True,
        "device": dev.get("name"),
        "memory_total_bytes": dev.get("memory_total_bytes"),
        "interval_s": n.get("interval_s"),
        "samples": n.get("n_samples"),
        "engine_init": (raw.get("nvml_windows") or {}).get("engine_init"),
    }


# ------------------------------------------------------------------ quality and variation
def _quality_row(res: dict, finish: dict) -> dict:
    keep = ("scored", "in_range", "numeric_kcal", "mae", "abs_err_p95", "abs_err_max", "tail_over_100")
    return {
        **{k: res[k] for k in keep},
        "outcomes": dict(sorted(res["outcomes"].items())),
        "malformed": res["malformed_occurrences"],
        "worst": [list(w) for w in res["worst"]],
        "finish": finish,
    }


def _occ_view(it: dict) -> dict:
    return {
        "outcome": it["outcome"],
        "pick": it.get("pick"),
        "pick_description": it.get("pick_description"),
        "portion": it.get("portion"),
        "grams": it.get("grams"),
        "kcal": round(it["kcal"], 1) if it.get("kcal") is not None else None,
    }


TEXT_ONLY = "same parse and kcal (text-only change)"
OUTCOME = "outcome changed"
FOOD = "different food"
PORTION = "same food, different grams or kcal"
LABEL_ONLY = "same food, grams and kcal; different portion label"


def _classify(ref: dict, var: dict) -> str:
    if ref == var:
        return TEXT_ONLY
    if ref["outcome"] != var["outcome"]:
        return OUTCOME
    if ref["pick"] != var["pick"]:
        return FOOD
    if ref["grams"] == var["grams"] and ref["kcal"] == var["kcal"]:
        return LABEL_ONLY
    return PORTION


def variation(wl, texts: dict[str, list[str]], scored: dict[str, dict], arm: str) -> dict:
    """Within one run: which conversations differ from the reference pass, whether the change alters the
    selected food, portion, grams or kcal, and which scored ids flip in range."""
    ref_t = texts[REFERENCE_LABEL]
    ref_occ = scored[REFERENCE_LABEL]["items"]
    ref_in = {r["id"]: r["in_range"] for r in scored[REFERENCE_LABEL]["scored_rows"]}
    occ_by_conv: dict[int, list[int]] = {}
    for k, o in enumerate(wl.occurrences):
        occ_by_conv.setdefault(o.conv, []).append(k)
    per_label, changes = {}, []
    for lbl, t in texts.items():
        if lbl == REFERENCE_LABEL:
            continue
        diff = [i for i, (a, b) in enumerate(zip(ref_t, t, strict=True)) if a != b]
        var_in = {r["id"]: r["in_range"] for r in scored[lbl]["scored_rows"]}
        flips = sorted(i for i in ref_in if ref_in[i] != var_in.get(i))
        per_label[lbl] = {"changed_conversations": len(diff), "in_range_flips": flips}
        for ci in diff:
            occs = occ_by_conv.get(ci, [])
            views = [(_occ_view(ref_occ[k]), _occ_view(scored[lbl]["items"][k])) for k in occs]
            phrase_ids = sorted({wl.occurrences[k].phrase_id for k in occs})
            changes.append(
                {
                    "arm": arm,
                    "label": lbl,
                    "conversation": ci,
                    "phrase_ids": phrase_ids,
                    "kinds": sorted({_classify(a, b) for a, b in views}),
                    "in_range": {p: [ref_in[p], var_in.get(p)] for p in phrase_ids if p in ref_in},
                    "ref_text": ref_t[ci],
                    "variant_text": t[ci],
                    "occurrences": [{"ref": a, "variant": b} for a, b in views],
                }
            )
    kinds: dict[str, int] = {}
    by_conv: dict[int, dict] = {}
    for c in changes:
        for k in c["kinds"]:
            kinds[k] = kinds.get(k, 0) + 1
        e = by_conv.setdefault(
            c["conversation"],
            {"conversation": c["conversation"], "phrase_ids": c["phrase_ids"], "labels": [], "kinds": set()},
        )
        e["labels"].append(c["label"])
        e["kinds"].update(c["kinds"])
    return {
        "reference": REFERENCE_LABEL,
        "per_label": per_label,
        "distinct_changed_conversations": sorted(by_conv),
        "change_kinds_label_conversation_pairs": dict(sorted(kinds.items())),
        "by_conversation": [{**e, "kinds": sorted(e["kinds"])} for _, e in sorted(by_conv.items())],
        "_changes": changes,
    }


def pick_examples(changes: Sequence[dict], limit: int = 3) -> list[dict]:
    """Up to ``limit`` traceable examples, one per conversation, preferring changes that flip an in-range
    outcome, then a different food, then a different portion, then text-only changes."""

    def rank(c):
        flip = any(a != b for a, b in c["in_range"].values())
        return (
            0 if flip else 1,
            0 if FOOD in c["kinds"] else 1,
            0 if PORTION in c["kinds"] else 1,
            c["arm"],
            c["conversation"],
            c["label"],
        )

    out, seen = [], set()
    for c in sorted(changes, key=rank):
        key = (c["arm"], c["conversation"])
        if key in seen:
            continue
        seen.add(key)
        same = [
            x["label"]
            for x in changes
            if (x["arm"], x["conversation"]) == key and x["variant_text"] == c["variant_text"]
        ]
        out.append({**{k: v for k, v in c.items() if k != "label"}, "labels_with_this_variant": sorted(same)})
        if len(out) == limit:
            break
    return out


def common_mae(scored_by_run: dict, label: str, keys: Sequence[str] = ("A", "B")) -> dict:
    """MAE per run on its own numeric items and on the items numeric in both runs (``keys`` names the
    two runs: arms "A"/"B" here, conditions "on"/"off" in the cache study). An empty intersection gives
    ``n_common`` 0 and a common MAE of None, never a division by zero."""
    a, b = keys
    rows = {k: {r["id"]: r for r in scored_by_run[k][label]["scored_rows"]} for k in keys}
    num = {k: {i for i, r in rs.items() if r.get("abs_err") is not None} for k, rs in rows.items()}
    both = sorted(num[a] & num[b])
    out = {
        "label": label,
        "n_common": len(both),
        f"only_{a}": sorted(num[a] - num[b]),
        f"only_{b}": sorted(num[b] - num[a]),
    }
    for k in keys:
        own = [rows[k][i]["abs_err"] for i in sorted(num[k])]
        com = [rows[k][i]["abs_err"] for i in both]
        out[k] = {
            "own_n": len(own),
            "own_mae": statistics.mean(own) if own else None,
            "common_mae": statistics.mean(com) if com else None,
        }
    return out


# ------------------------------------------------------------------ cost
def cost_model(
    raw: dict, rows: Sequence[dict], scaling: dict, rate: float, start_s: float, idle_s: float
) -> dict:
    measured_calls = [c for p in raw["passes"] if not p["warmup"] for c in p["calls"]]
    fills = cost.observed_fill_times(measured_calls)
    load = raw["engine_init_s"]
    in_container = raw["finished_unix"] - raw["started_unix"]
    passes_wall = sum(r["wall_s"] for r in rows)
    return {
        "observed": {
            "engine_init_s": load,
            "median_call_s_by_fill": {str(k): v for k, v in fills.items()},
            "in_container_s": in_container,
            "in_container_outside_engine_and_passes_s": in_container - load - passes_wall,
        },
        "assumed": {"rate_usd_per_h": rate, "container_start_s": start_s, "idle_tail_s": idle_s},
        "warm_usd_per_1000": {
            bs: cost.warm_cost_per_1000(v["requests_per_s"]["median"], rate) for bs, v in scaling.items()
        },
        "windows": cost.window_table(fills, load, rate, start_s, idle_s),
        "sensitivity_100_selections_bs143": cost.sensitivity(
            fills,
            load_s=sorted({load, N10_E4B_ENGINE_INIT_S}),
            rates=[rate * 0.5, rate, rate * 1.5],
            idles=[0.0, 60.0, 300.0],
            starts=[10.0, 60.0],
        ),
    }


# ------------------------------------------------------------------ analysis
def _arm_analysis(
    rid, req, raw, wl, items, entries, bench, expected, rate, start_s, idle_s
) -> tuple[dict, dict]:
    rows = pass_rows(raw)
    scaling = batch_scaling(rows)
    texts = {
        p["label"]: [r["text"] for r in p["replies"]]
        for p in raw["passes"]
        if p["label"] != "first-singleton"
    }
    scored = {lbl: rb.score_replies(wl, t, entries, items) for lbl, t in texts.items()}
    finish = {
        p["label"]: dict(sorted(drv._count(r["finish"] for r in p["replies"]).items()))
        for p in raw["passes"]
        if p["label"] != "first-singleton"
    }
    quality = {lbl: _quality_row(scored[lbl], finish[lbl]) for lbl in texts}
    measured = [lbl for lbl in texts if lbl != "warmup"]
    in_range = [quality[lbl]["in_range"] for lbl in measured]
    ref = texts[REFERENCE_LABEL]
    determinism = {
        "reference": REFERENCE_LABEL,
        "identical_to_reference": {
            lbl: sum(a == b for a, b in zip(ref, texts[lbl], strict=True)) for lbl in texts
        },
        "conversations_identical_across_all_measured": sum(
            len({texts[lbl][i] for lbl in measured}) == 1 for i in range(len(ref))
        ),
        "n": len(ref),
    }
    var = variation(wl, texts, scored, raw["arm"])
    # validation against the driver (recomputed, never written) and the saved summary
    s = drv.score_run(rid, bench, inputs=(wl, items, entries), write=False, expected=expected)
    sp = {x["label"]: x for x in s["passes"]}
    recomputed_equal = all(
        sp[r["label"]]["requests_per_s"] == r["requests_per_s"]
        and sp[r["label"]]["output_tokens_per_s"] == r["output_tokens_per_s"]
        and sp[r["label"]]["requests"] == r["requests"]
        for r in rows
    ) and all(s["quality"][lbl]["in_range"] == quality[lbl]["in_range"] for lbl in quality)
    saved = drv.run_dir(rid, bench) / "summary.json"
    summary_equal = (
        json.loads(json.dumps(s, allow_nan=False)) == drv._read(saved) if saved.exists() else "absent"
    )
    out = {
        "run_id": rid,
        "model": f"{raw['spec']['repo']}@{raw['spec']['revision']}",
        "gpu_pinned": raw["spec"]["gpu"],
        "synthetic": raw["synthetic"],
        "versions": raw.get("versions"),
        "effective_settings": (raw.get("settings") or {}).get("effective"),
        "engine_init_s": raw["engine_init_s"],
        "first_singleton_s": rows[0]["wall_s"],
        "token_share": token_share(rows),
        "validation": {"recomputed_equals_driver": recomputed_equal, "saved_summary_equal": summary_equal},
        "passes": rows,
        "batch_scaling": scaling,
        "nvml": nvml_coverage(raw),
        "quality": quality,
        "measured_in_range": {
            "min": min(in_range),
            "median": statistics.median(in_range),
            "max": max(in_range),
            "passes": len(in_range),
        },
        "determinism": determinism,
        "variation": {k: v for k, v in var.items() if k != "_changes"},
        "cost": cost_model(raw, rows, scaling, rate, start_s, idle_s),
    }
    return out, {"scored": scored, "texts": texts, "changes": var["_changes"]}


def analyze(
    run_a: str,
    run_b: str,
    bench: Path = drv.BENCH_OUT,
    inputs=None,
    expected: dict | None = None,
    allow_synthetic: bool = False,
    rate: float = cost.ASSUMED_L40S_USD_PER_H,
    start_s: float = 30.0,
    idle_s: float = 60.0,
) -> dict:
    """The full stage-A analysis of one A and one B run. ``inputs``/``expected``/``allow_synthetic``
    exist for synthetic tests; real mode uses the frozen inputs and the trusted constants only."""
    from eval.score import compare

    if run_a == run_b:
        raise ValueError("the analysis needs two different runs")
    before = {rid: {n: _sha(p) for n, p in _input_files(rid, bench).items()} for rid in (run_a, run_b)}
    runs = {rid: load_valid_run(rid, bench, expected) for rid in (run_a, run_b)}
    arms = (runs[run_a][1]["arm"], runs[run_b][1]["arm"])
    if arms != ("A", "B"):
        raise ValueError(f"expected run_a = arm A and run_b = arm B, got {arms}")
    synth = {runs[r][1]["synthetic"] for r in runs}
    if len(synth) != 1:
        raise ValueError("cannot analyse a synthetic run together with a real one")
    if True in synth and not allow_synthetic:
        raise ValueError("synthetic runs are refused in real mode")
    if inputs is None:
        wl, items = rb.load_r8_inputs()
        entries, _ = rb.load_entries()
    else:
        wl, items, entries = inputs
    for rid, (_, raw) in runs.items():
        if raw["workload"]["sha256"] != wl.digest():
            raise ValueError(f"{rid} is not on the local frozen workload")
    scored_items = [i for i in items if i.get("kcal_range")]
    denominators = {**wl.counts(), "scored": len(scored_items)}
    if expected is None and denominators != {k: rb.R8_EXPECTED[k] for k in denominators}:
        raise ValueError(f"denominators {denominators} differ from the frozen ones")

    out: dict = {"schema": SCHEMA, "runs": {}, "denominators": denominators}
    side: dict = {}
    for arm, rid in (("A", run_a), ("B", run_b)):
        req, raw = runs[rid]
        out["runs"][arm], side[arm] = _arm_analysis(
            rid, req, raw, wl, items, entries, bench, expected, rate, start_s, idle_s
        )
        out["runs"][arm]["input_sha256"] = before[rid]
    out["exposures"] = exposure_schedule([p["label"] for p in runs[run_a][1]["passes"]])
    sa, sb = out["runs"]["A"]["batch_scaling"], out["runs"]["B"]["batch_scaling"]
    out["ratios_B_over_A"] = {
        bs: {
            "requests_per_s_median": sb[bs]["requests_per_s"]["median"] / sa[bs]["requests_per_s"]["median"],
            "output_tokens_per_s_median": sb[bs]["output_tokens_per_s"]["median"]
            / sa[bs]["output_tokens_per_s"]["median"],
        }
        for bs in sa
    }
    paired = {}
    for lbl in [x for x in side["A"]["texts"] if x != "warmup"]:
        c = compare(
            scored_items, side["A"]["scored"][lbl]["scored_rows"], side["B"]["scored"][lbl]["scored_rows"]
        )
        paired[lbl] = {k: c[k] for k in ("n", "diff", "lo", "hi", "mcnemar")}
    out["paired_B_minus_A"] = {"primary": PRIMARY_LABEL, "by_label": paired}
    out["common_subset_mae"] = common_mae({a: side[a]["scored"] for a in side}, PRIMARY_LABEL)
    out["examples"] = pick_examples(side["A"]["changes"] + side["B"]["changes"])
    after = {rid: {n: _sha(p) for n, p in _input_files(rid, bench).items()} for rid in (run_a, run_b)}
    if after != before:
        raise RuntimeError("input files changed during the analysis")
    out["inputs_unchanged"] = True
    return json.loads(json.dumps(out, allow_nan=False))  # plain JSON types only


# ------------------------------------------------------------------ Markdown
def _f(x, nd=2) -> str:
    if x is None:
        return "n/a"
    if isinstance(x, int) and not isinstance(x, bool):
        return f"{x:,}"
    return f"{x:,.{nd}f}"


def _usd(x: float) -> str:
    """Dollars with three significant digits in fixed notation ($0.126, $0.0126, $0.000131)."""
    if x == 0:
        return "$0"
    digits = max(3, 2 - math.floor(math.log10(abs(x))))
    return f"${x:.{digits}f}"


def _rng(x, f) -> str:
    a, b = f(x[0]), f(x[1])
    return a if a == b else f"{a}–{b}"


def _sec(v: float) -> str:
    return f"{v:.2f}"


def _md_header(res: dict) -> list[str]:
    A, B, d = res["runs"]["A"], res["runs"]["B"], res["denominators"]
    va, vb = A["validation"], B["validation"]
    return [
        "# R8 N10c analysis (generated, read-only)\n",
        f"Runs: A `{A['run_id']}` ({A['model']}), B `{B['run_id']}` ({B['model']}). "
        f"Synthetic: {A['synthetic']}. Workload: {d['unique']} unique selector prompts for "
        f"{d['occurrences']} occurrences in {d['phrases']} phrases; {d['scored']} scored ids.\n",
        f"Validation: recomputed per-pass figures equal the driver's: A {va['recomputed_equals_driver']}, "
        f"B {vb['recomputed_equals_driver']}; saved summary.json equal: A {va['saved_summary_equal']}, "
        f"B {vb['saved_summary_equal']}; input files unchanged: {res['inputs_unchanged']}.\n",
        f"First request after engine load (first singleton, excluded, one observation each): "
        f"A {A['first_singleton_s']:.2f} s, B {B['first_singleton_s']:.2f} s. Engine load: "
        f"A {A['engine_init_s']:.1f} s, B {B['engine_init_s']:.1f} s. Prompt tokens are "
        f"{A['token_share']['prompt_share'] * 100:.1f}% (A) and "
        f"{B['token_share']['prompt_share'] * 100:.1f}% "
        f"(B) of the tokens counted in the measured passes (a token count, not a compute share).\n",
        "## Prior exposures (submissions of the same prompt before each pass)\n",
        "| Pass | Conversation 0 | Each other conversation |\n| --- | ---: | ---: |",
        *[f"| {e['label']} | {e['conversation_0']} | {e['other_conversations']} |" for e in res["exposures"]],
        "\nThe first singleton and the warm-up are calibration (excluded from throughput), not user "
        "traffic. Prefix caching was on in both runs; cache hits were not recorded.\n",
    ]


def _md_timing(res: dict) -> list[str]:
    A, B = res["runs"]["A"], res["runs"]["B"]
    L = [
        "## Batch scaling (measured passes, 143 requests each, 3 repeats)\n",
        "| Batch | A req/s median (min–max) | A speedup vs 1 | B req/s median (min–max) | "
        "B speedup vs 1 | B/A req/s | A output tok/s | B output tok/s |",
        "| ---: | --- | ---: | --- | ---: | ---: | ---: | ---: |",
    ]
    for bs in A["batch_scaling"]:
        a, b = A["batch_scaling"][bs], B["batch_scaling"][bs]
        ra, rb_ = a["requests_per_s"], b["requests_per_s"]
        L.append(
            f"| {bs} | {_f(ra['median'])} ({_f(ra['min'])}–{_f(ra['max'])}) | {_f(a['speedup_vs_bs1'])}× | "
            f"{_f(rb_['median'])} ({_f(rb_['min'])}–{_f(rb_['max'])}) | {_f(b['speedup_vs_bs1'])}× | "
            f"{_f(res['ratios_B_over_A'][bs]['requests_per_s_median'])} | "
            f"{_f(a['output_tokens_per_s']['median'], 1)} | {_f(b['output_tokens_per_s']['median'], 1)} |"
        )
    L += [
        "\n## Singleton in-process chat time per pass (143 calls each; not online latency)\n",
        "| Pass | A p50 s | A p95 s | A max s | B p50 s | B p95 s | B max s |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for ra, rb_ in zip(A["passes"], B["passes"], strict=True):
        if ra["batch_size"] == 1 and ra["requests"] > 1:
            sa, sb = ra["singleton_s"], rb_["singleton_s"]
            L.append(
                f"| {ra['label']} | {_f(sa['p50'], 3)} | {_f(sa['p95'], 3)} | {_f(sa['max'], 3)} | "
                f"{_f(sb['p50'], 3)} | {_f(sb['p95'], 3)} | {_f(sb['max'], 3)} |"
            )
    L += [
        "\n## Where the pass time goes (medians over 3 repeats; seconds are per pass)\n",
        "| Batch | A provider share of wall | A wrapper inside calls s | A between calls s | "
        "B provider share | B wrapper s | B between calls s |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for bs in A["batch_scaling"]:
        a, b = A["batch_scaling"][bs], B["batch_scaling"][bs]
        L.append(
            f"| {bs} | {_f(a['provider_share_of_wall_median'] * 100, 1)}% | "
            f"{_f(a['in_call_wrapper_s_median'], 3)} | {_f(a['between_calls_s_median'], 3)} | "
            f"{_f(b['provider_share_of_wall_median'] * 100, 1)}% | {_f(b['in_call_wrapper_s_median'], 3)} | "
            f"{_f(b['between_calls_s_median'], 3)} |"
        )
    L.append(
        "\nProvider time is the span around `llm.chat`; the wrapper adds output binding inside each timed "
        "call; 'between calls' is the runner's own time between timed calls.\n"
    )
    L.append("## Device telemetry (NVML, 100 ms samples)\n")
    for arm, r in (("A", A), ("B", B)):
        n = r["nvml"]
        if not n["available"]:
            L.append(f"- {arm}: unavailable ({n['reason']})")
            continue
        util = [
            p["nvml"]["gpu_util_pct_mean"]
            for p in r["passes"]
            if not p["excluded"] and p["nvml"] != "unavailable"
        ]
        if not util:  # NVML ran, but no sample fell inside any measured pass (e.g. very short passes)
            L.append(f"- {arm}: {n['device']}, {n['samples']:,} samples; none inside a measured pass.")
            continue
        L.append(
            f"- {arm}: {n['device']}, {n['samples']:,} samples; mean GPU utilization per measured pass "
            f"{min(util):.0f}–{max(util):.0f}% (a device-level busy counter, not SM efficiency)."
        )
    return L


def _md_quality(res: dict) -> list[str]:
    A, B, d = res["runs"]["A"], res["runs"]["B"], res["denominators"]
    qa, qb, cm = A["quality"][PRIMARY_LABEL], B["quality"][PRIMARY_LABEL], res["common_subset_mae"]
    ma, mb = A["measured_in_range"], B["measured_in_range"]
    da = A["determinism"]["conversations_identical_across_all_measured"]
    db = B["determinism"]["conversations_identical_across_all_measured"]
    L = [
        "\n## Quality (frozen scorer, each pass's own replies, no fallback)\n",
        "| | A | B |\n| --- | --- | --- |",
        f"| In range at {PRIMARY_LABEL} | {qa['in_range']}/{d['scored']} | {qb['in_range']}/{d['scored']} |",
        f"| In range over the 12 measured passes (min–median–max) | {ma['min']}–{_f(ma['median'], 1)}–"
        f"{ma['max']} | {mb['min']}–{_f(mb['median'], 1)}–{mb['max']} |",
        f"| Numeric kcal items | {qa['numeric_kcal']} | {qb['numeric_kcal']} |",
        f"| MAE on own numeric items, kcal | {_f(qa['mae'], 1)} | {_f(qb['mae'], 1)} |",
        f"| MAE on the {cm['n_common']} items numeric in both | {_f(cm['A']['common_mae'], 1)} | "
        f"{_f(cm['B']['common_mae'], 1)} |",
        f"| Errors over 100 kcal | {qa['tail_over_100']} | {qb['tail_over_100']} |",
        f"| Malformed replies (occurrences) | {qa['malformed']} | {qb['malformed']} |",
        f"| Finish reasons (143 replies) | {qa['finish']} | {qb['finish']} |",
        f"| Conversations identical across all 12 measured passes | {da}/{d['unique']} | "
        f"{db}/{d['unique']} |",
        "\nWorst absolute errors at the primary pass (id, kcal):\n",
    ]
    for arm, q in (("A", qa), ("B", qb)):
        L.append(f"- {arm}: " + ", ".join(f"`{i}` {e:,.1f}" for i, e in q["worst"]))
    L += [
        "\n## Paired B − A, in range (same ids; repeated passes are not independent samples)\n",
        "| Pass | n | B − A | 95% bootstrap CI | A only | B only | exact McNemar p |",
        "| --- | ---: | ---: | --- | ---: | ---: | ---: |",
    ]
    for lbl, c in res["paired_B_minus_A"]["by_label"].items():
        mark = " (primary)" if lbl == PRIMARY_LABEL else ""
        m = c["mcnemar"]
        L.append(
            f"| {lbl}{mark} | {c['n']} | {c['diff'] * 100:+.1f} pts | [{c['lo'] * 100:+.1f}, "
            f"{c['hi'] * 100:+.1f}] | {m['a_only']} | {m['b_only']} | {m['p']:.4f} |"
        )
    L.append("\n## Variation within each model (reference: the bs1-rep1 pass)\n")
    for arm, r in (("A", A), ("B", B)):
        v = r["variation"]
        flips = {lbl: x["in_range_flips"] for lbl, x in v["per_label"].items() if x["in_range_flips"]}
        L.append(
            f"- {arm}: {len(v['distinct_changed_conversations'])} distinct conversations ever differ "
            f"from the reference; kinds over (pass, conversation) pairs: "
            f"{v['change_kinds_label_conversation_pairs'] or 'none'}. "
            f"In-range flips against the reference: {flips or 'none'}."
        )
    if res["examples"]:
        L.append("\nTraceable examples (reply texts are the model's short JSON outputs):\n")
        for ex in res["examples"]:
            o = ex["occurrences"][0]
            r, v = o["ref"], o["variant"]
            L.append(
                f"- {ex['arm']}, conversation {ex['conversation']} (phrases {', '.join(ex['phrase_ids'])}), "
                f"passes {', '.join(ex['labels_with_this_variant'])}: `{ex['ref_text']}` → "
                f"`{ex['variant_text']}`. Reference: {r['pick_description']} / {r['portion']} / "
                f"{r['grams']} g / "
                f"{r['kcal']} kcal; variant: {v['pick_description']} / {v['portion']} / {v['grams']} g / "
                f"{v['kcal']} kcal. Kinds: {', '.join(ex['kinds'])}. In range (reference, variant): "
                f"{ex['in_range'] or 'not scored'}."
            )
    L.append(
        "\nThese differences are observed, not explained: nothing here attributes them to hardware, batch "
        "numerics or caching.\n"
    )
    return L


def _md_cost(res: dict) -> list[str]:
    ca, cb = res["runs"]["A"]["cost"], res["runs"]["B"]["cost"]
    asm = ca["assumed"]
    L = [
        "## Illustrative GPU cost (estimates; rate, start and idle are assumptions)\n",
        f"Assumed rate ${asm['rate_usd_per_h']:.2f}/h (historical planning figure, not re-checked, billing "
        f"never verified); container start {asm['container_start_s']:.0f} s and idle tail "
        f"{asm['idle_tail_s']:.0f} s assumed. Engine load is the single observation per run "
        f"(A {ca['observed']['engine_init_s']:.1f} s, B {cb['observed']['engine_init_s']:.1f} s).\n",
        "Fully warm, busy engine, at the observed median throughput (repeated prompts, caching on):\n",
        "| Batch | A $ per 1,000 | B $ per 1,000 |\n| ---: | ---: | ---: |",
        *[
            f"| {bs} | {_usd(ca['warm_usd_per_1000'][bs])} | {_usd(cb['warm_usd_per_1000'][bs])} |"
            for bs in ca["warm_usd_per_1000"]
        ],
        "\nOne active window (start + load + work + idle). Work is built from observed median call times at "
        "observed fills; a fill that was not observed is bounded by its neighbours:\n",
        "| Selections | Max batch | Calls | A work s | A window $ | A $ per selection | B work s | "
        "B window $ | "
        "B $ per selection |",
        "| ---: | ---: | ---: | --- | --- | --- | --- | --- | --- |",
    ]
    for wa, wb in zip(ca["windows"], cb["windows"], strict=True):
        L.append(
            f"| {wa['selections']:,} | {wa['max_batch']} | {wa['calls']:,} | {_rng(wa['work_s'], _sec)} | "
            f"{_rng(wa['usd'], _usd)} | {_rng(wa['usd_per_selection'], _usd)} | {_rng(wb['work_s'], _sec)} | "
            f"{_rng(wb['usd'], _usd)} | {_rng(wb['usd_per_selection'], _usd)} |"
        )
    sa = [s["usd"][1] for s in ca["sensitivity_100_selections_bs143"]]
    oa = ca["observed"]["in_container_outside_engine_and_passes_s"]
    ob = cb["observed"]["in_container_outside_engine_and_passes_s"]
    L += [
        f"\nSensitivity (A, 100 selections, max batch 143; load observed or N10's {N10_E4B_ENGINE_INIT_S} s, "
        f"rate ×0.5/×1/×1.5, idle 0/60/300 s, start 10/60 s): window cost {_usd(min(sa))}–{_usd(max(sa))}. "
        f"Observed in-container time outside engine load and passes: A {oa:.1f} s, B {ob:.1f} s.\n",
        "Caveats: throughput is not latency; the calibration warm-up is not user traffic; the prompt-token "
        "share is a token count, not a compute or cache-hit share; all measured passes repeat prompts with "
        "prefix caching on, so none of this is a novel-prompt or uncached figure.\n",
    ]
    return L


def to_markdown(res: dict) -> str:
    return "\n".join(_md_header(res) + _md_timing(res) + _md_quality(res) + _md_cost(res))


# ------------------------------------------------------------------ CLI
def render_json(res: dict) -> str:
    return json.dumps(res, indent=1, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n"


def write_outputs(res: dict, out: Path) -> list[Path]:
    """Write analysis.json and analysis.md into ``out``, which must not exist yet."""
    out.mkdir(parents=True, exist_ok=False)
    paths = [out / "analysis.json", out / "analysis.md"]
    for p, text in zip(paths, (render_json(res), to_markdown(res) + "\n"), strict=True):
        with p.open("x", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
    return paths


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--run-a", required=True)
    ap.add_argument("--run-b", required=True)
    ap.add_argument("--format", choices=["md", "json"], default="md")
    ap.add_argument("--out", type=Path, help="a new directory for analysis.json and analysis.md")
    args = ap.parse_args(argv)
    res = analyze(args.run_a, args.run_b)
    if args.out is not None:
        for p in write_outputs(res, args.out):
            print(f"wrote {p}")
    else:
        sys.stdout.write(to_markdown(res) + "\n" if args.format == "md" else render_json(res))
    return 0


if __name__ == "__main__":
    sys.exit(main())
