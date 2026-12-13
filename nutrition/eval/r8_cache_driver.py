"""R8 prefix-caching study (N12, stage C; hardened in N12b): the local driver. Offline; nothing here
calls Modal.

    python -m eval.r8_cache_driver prepare --condition on      # writes the request; free, dry
    python -m eval.r8_cache_driver prepare --condition off
    python -m eval.r8_cache_driver recover --run-id ID --raw FILE --manifest FILE [--envelope FILE]
    python -m eval.r8_cache_driver score --run-id ID           # writes summary.json (one condition)
    python -m eval.r8_cache_driver compare --run-on ID --run-off ID   # the ON/OFF outcomes, as JSON

Paid execution (future, needs explicit approval; never run in N12 or N12b) goes through
``serve/r8_cache_modal.py`` with ``--execute``, which calls ``dispatch`` here.

Every run lives in ``eval/results/r8-cache-runs/<run_id>/``, apart from the historical
``eval/results/bench/``. A run directory holds:

* ``request.json``: the ordinary arm-A protocol-v2 request (``eval.r8_driver.prepare``);
* ``cache_request.json``: the condition (``on``/``off``), its exact ``bool``, and that same request;
* after execution, in write order: ``dispatch.json`` (the local marker), ``condition_evidence.json``
  (the remote envelope without its payload), ``client.json`` and ``raw.json`` (the unmodified inner
  v2 payload, saved by ``eval.r8_driver.dispatch``);
* after recovery: ``remote_condition.json`` (the remote manifest), ``condition_evidence.json`` (if an
  envelope was fetched) and ``raw.json``, in that order.

**Recovery is resumable** (N12b). ``recover`` validates every fetched file and every file already in
the run directory before writing anything. Files that are already present must equal what recovery
would write (a conflict is refused, nothing changes); only missing files are written. A crash at any
point of dispatch or recovery can therefore be completed by running ``recover`` again, which never
launches anything and never touches ``dispatch.json`` or ``client.json``.

**Scoring needs envelope evidence** (N12b). Adoption, scoring and comparison require a valid,
successful ``condition_evidence.json`` whose payload digest names ``raw.json``; a remote manifest alone
is never enough. A failed or partial run is kept for diagnosis and is never scored. Real runs must also
carry the planned runtime (vLLM 0.34.0, NVIDIA L40S, every version reported), and ``compare`` refuses
two conditions whose ordered provider-token calibrations differ.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import secrets
import statistics
import sys
import time
from collections.abc import Sequence
from pathlib import Path

from eval import r8_bench as rb
from eval import r8_cache_analysis as an
from eval import r8_driver as drv

CACHE_OUT = rb.EVAL_DIR / "results" / "r8-cache-runs"
PRIMARY_BATCH = "32"
QUALITY_LABEL = "bs143-rep1"
REFERENCE_LABEL = an.REFERENCE_LABEL  # bs1-rep1
RECOVER_FILES = ("remote_condition.json", "condition_evidence.json", "raw.json")  # recovery write order
COMPARE_SCHEMA = "r8-cache-compare-v2"


def _cc():
    from serve import r8_cache_core as cc

    return cc


def new_run_id(condition: str, now: float | None = None, token: str | None = None) -> str:
    _cc().flag_for(condition)
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(now if now is not None else time.time()))
    return f"r8-A-pc{condition}-{stamp}-{token or secrets.token_hex(3)}"


# ------------------------------------------------------------------ prepare / load
def prepare(condition: str, out_root: Path = CACHE_OUT, run_id: str | None = None, inputs=None) -> Path:
    """Write ``request.json`` (arm A, protocol v2) and ``cache_request.json`` for one condition."""
    cc = _cc()
    flag = cc.flag_for(condition)
    run_id = run_id or new_run_id(condition)
    if cc.condition_of_run_id(run_id) != condition:
        raise ValueError(f"run id {run_id!r} is not bound to condition {condition!r}")
    inner_path = drv.prepare(cc.ARM, out_root, run_id, inputs)
    creq = {
        "schema": cc.CACHE_REQUEST_SCHEMA,
        "protocol": cc.CACHE_PROTOCOL,
        "run_id": run_id,
        "condition": condition,
        "enable_prefix_caching": flag,
        "inner": drv._read(inner_path),
        "created_unix": time.time(),
    }
    return drv._write_new(inner_path.parent / "cache_request.json", creq)


def load_cache_request(run_id: str, out_root: Path = CACHE_OUT, expected: dict | None = None) -> dict:
    """``cache_request.json`` validated (``validate_cache_request``), and its inner request identical to
    the separately validated ``request.json``."""
    cc = _cc()
    d = drv.run_dir(run_id, out_root)
    if not (d / "cache_request.json").exists():
        raise ValueError(f"{run_id}: not a cache-study run (no cache_request.json)")
    creq = cc.validate_cache_request(drv._read(d / "cache_request.json"), run_id, expected)
    if creq["inner"] != drv.load_request(run_id, out_root, expected):
        raise ValueError(f"{run_id}: cache_request.json and request.json disagree")
    return creq


def _read_local(path: Path) -> dict:
    """A local JSON file, or ValueError (an unreadable or truncated file is a conflict to inspect by
    hand, never something to overwrite)."""
    try:
        obj = drv._read(path)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ValueError(f"{path.name} is unreadable ({type(e).__name__}); inspect it by hand") from None
    if not isinstance(obj, dict):
        raise ValueError(f"{path.name} is not a JSON object")
    return obj


# ------------------------------------------------------------------ dispatch (called by the Modal entry)
def dispatch(
    run_id: str,
    remote_call,
    execute: bool = False,
    out_root: Path = CACHE_OUT,
    clock=time.perf_counter,
    expected: dict | None = None,
) -> dict | None:
    """Dry unless ``execute``. Otherwise the unchanged ``eval.r8_driver.dispatch`` claims the local
    marker before calling ``remote_call(cache_request)`` once. The returned envelope is validated in
    full (``validate_envelope``: keys, schema, protocol, condition, flag, engine kwargs, effective
    setting, payload digest and the inner payload) before its evidence and the inner payload are saved.
    Returns the envelope."""
    cc = _cc()
    creq = load_cache_request(run_id, out_root, expected)
    if not execute:
        print(f"dry run: {run_id} (condition {creq['condition']}) validated; nothing dispatched")
        return None
    d = drv.run_dir(run_id, out_root)
    for name in ("condition_evidence.json", "remote_condition.json"):
        if (d / name).exists():
            raise FileExistsError(f"{run_id} already has {name}; it is never dispatched again (use recover)")
    got: dict = {}

    def call(req: dict) -> dict:
        if req != creq["inner"]:
            raise ValueError("the dispatched request differs from the cache request")
        env = cc.validate_envelope(remote_call(creq), creq, expected)
        drv._write_new(d / "condition_evidence.json", cc.evidence_of(env))
        got["env"] = env
        return env["inner"]

    drv.dispatch(run_id, call, execute=True, out_root=out_root, clock=clock, expected=expected)
    return got["env"]


# ------------------------------------------------------------------ recovery (resumable)
def _validate_fetched(creq: dict, raw_file: Path, manifest_file: Path, envelope_file: Path | None, expected):
    """Every fetched file, checked together before any local file is read or written. Returns the files
    recovery would write, by name, and the SHA-256 of the fetched raw file's bytes."""
    from serve.r8_bench_core import validate_raw_identity

    cc = _cc()
    man = cc.validate_manifest(_read_local(Path(manifest_file)), creq)
    raw = _read_local(Path(raw_file))
    raw_sha = hashlib.sha256(Path(raw_file).read_bytes()).hexdigest()
    validate_raw_identity(raw, creq["inner"])
    if raw["status"] == "ok":
        cc.validate_cache_raw(raw, creq, expected)
    planned = {"remote_condition.json": man, "raw.json": raw}
    if envelope_file is not None:
        env = _read_local(Path(envelope_file))
        if raw["status"] == "ok":
            cc.validate_envelope(env, creq, expected)
            if env["inner"] != raw:
                raise ValueError("envelope payload differs from the recovered raw result")
        else:
            cc.validate_failed_envelope(env, creq, raw_sha)
        planned["condition_evidence.json"] = cc.evidence_of(env)
    return planned, raw_sha


def _validate_existing(d: Path, creq: dict, planned: dict, raw_sha: str) -> list[str]:
    """Every file already in the run directory that recovery could touch, checked before any write:
    each must equal what recovery would write, or (evidence not fetched this time) be valid evidence
    for the fetched raw result. Markers must name this run. Returns the names already present."""
    cc = _cc()
    raw = planned["raw.json"]
    present = []
    for name in RECOVER_FILES:
        if not (d / name).exists():
            continue
        have = _read_local(d / name)
        if name in planned:
            if have != planned[name]:
                raise ValueError(
                    f"conflict: existing {name} differs from the fetched evidence; nothing changed"
                )
        elif raw["status"] == "ok":
            try:
                cc.validate_evidence(have, creq, raw)
            except ValueError as e:
                raise ValueError(
                    f"conflict: existing {name} does not match the fetched raw result: {e}"
                ) from None
        else:
            cc.validate_failed_envelope(have, creq, raw_sha)
        present.append(name)
    for marker in ("dispatch.json", "client.json"):
        if (d / marker).exists() and _read_local(d / marker).get("run_id") != creq["run_id"]:
            raise ValueError(f"conflict: {marker} belongs to another run")
    return present


def recover(
    run_id: str,
    raw_file: Path,
    manifest_file: Path,
    envelope_file: Path | None = None,
    out_root: Path = CACHE_OUT,
    expected: dict | None = None,
) -> dict:
    """Adopt files fetched from the Volume after a lost client or an interrupted write, with no new
    inference and no launch. Resumable: everything (fetched and already present) is validated before
    anything is written, identical files already present are accepted, conflicts are refused without
    mutation, and only missing files are written, in ``RECOVER_FILES`` order. A failed raw result is
    kept for diagnosis (never scored). Returns which files were written and which were present."""
    creq = load_cache_request(run_id, out_root, expected)
    d = drv.run_dir(run_id, out_root)
    planned, raw_sha = _validate_fetched(creq, raw_file, manifest_file, envelope_file, expected)
    present = _validate_existing(d, creq, planned, raw_sha)
    written = []
    for name in RECOVER_FILES:
        if name in planned and name not in present:
            drv._write_new(d / name, planned[name])
            written.append(name)
    return {"run_id": run_id, "status": planned["raw.json"]["status"], "written": written, "present": present}


# ------------------------------------------------------------------ adoption, score, compare
def adopted(run_id: str, out_root: Path = CACHE_OUT, expected: dict | None = None) -> tuple[dict, dict]:
    """(cache request, validated inner raw) of a successful run with consistent evidence: the request,
    the raw result (``validate_cache_raw``), the envelope evidence (required; checked in full against
    the raw result), the remote manifest if present, and, for a real run, the planned runtime."""
    cc = _cc()
    creq = load_cache_request(run_id, out_root, expected)
    d = drv.run_dir(run_id, out_root)
    if not (d / "raw.json").exists():
        raise ValueError(f"{run_id}: no raw.json")
    raw = cc.validate_cache_raw(_read_local(d / "raw.json"), creq, expected)
    if not (d / "condition_evidence.json").exists():
        raise ValueError(
            f"{run_id}: no envelope evidence (condition_evidence.json); a manifest alone is not enough to "
            "score. Recover with --envelope."
        )
    try:
        cc.validate_evidence(_read_local(d / "condition_evidence.json"), creq, raw)
    except ValueError as e:
        raise ValueError(f"{run_id}: condition_evidence.json: {e}") from None
    if (d / "remote_condition.json").exists():
        cc.validate_manifest(_read_local(d / "remote_condition.json"), creq)
    if not raw["synthetic"]:
        cc.check_runtime(raw)
    return creq, raw


def score(run_id: str, out_root: Path = CACHE_OUT, inputs=None, write: bool = True, expected=None) -> dict:
    """One condition's summary (``eval.r8_driver.score_run``: quality per pass, determinism against
    bs1-rep1 over the 12 measured passes, timing), after full adoption."""
    creq, _ = adopted(run_id, out_root, expected)
    s = drv.score_run(run_id, out_root, inputs=inputs, write=write, expected=expected)
    return {"condition": creq["condition"], **s}


def _diff(wl, ref_t, ref_s, var_t, var_s) -> dict:
    """Conversations whose reply text differs between two passes, what each change does to the parsed
    selection (``r8_cache_analysis`` classes: text only, outcome, food, portion, label only; counted per
    conversation), and which scored ids flip in range."""
    occ_by_conv: dict[int, list[int]] = {}
    for k, o in enumerate(wl.occurrences):
        occ_by_conv.setdefault(o.conv, []).append(k)
    diff = [i for i, (a, b) in enumerate(zip(ref_t, var_t, strict=True)) if a != b]
    kinds: dict[str, int] = {}
    for ci in diff:
        ks = {
            an._classify(an._occ_view(ref_s["items"][k]), an._occ_view(var_s["items"][k]))
            for k in occ_by_conv.get(ci, [])
        } or {an.TEXT_ONLY}
        for kind in ks:
            kinds[kind] = kinds.get(kind, 0) + 1
    ref_in = {r["id"]: r["in_range"] for r in ref_s["scored_rows"]}
    var_in = {r["id"]: r["in_range"] for r in var_s["scored_rows"]}
    return {
        "identical": len(ref_t) - len(diff),
        "changed_conversations": diff,
        "change_kinds": dict(sorted(kinds.items())),
        "in_range_flips": sorted(i for i in ref_in if ref_in[i] != var_in.get(i)),
    }


def stability(wl, texts: dict, scored: dict, measured: Sequence[str]) -> dict:
    """Output stability over the 12 measured passes only (the calibration warm-up is excluded): within
    each condition against bs1-rep1 and across all measured passes, and between conditions per pass."""
    n = len(wl.conversations)
    within = {}
    for k in ("on", "off"):
        ref_t, ref_s = texts[k][REFERENCE_LABEL], scored[k][REFERENCE_LABEL]
        per = {
            lbl: _diff(wl, ref_t, ref_s, texts[k][lbl], scored[k][lbl])
            for lbl in measured
            if lbl != REFERENCE_LABEL
        }
        within[k] = {
            "reference": REFERENCE_LABEL,
            "by_pass": per,
            "conversations_identical_across_all_measured": sum(
                len({texts[k][lbl][i] for lbl in measured}) == 1 for i in range(n)
            ),
            "distinct_changed_conversations": sorted(
                {i for v in per.values() for i in v["changed_conversations"]}
            ),
        }
    between = {lbl: _diff(wl, texts["on"][lbl], scored["on"][lbl], texts["off"][lbl], scored["off"][lbl])
               for lbl in measured}  # fmt: skip
    return {
        "n_conversations": n,
        "measured_passes": list(measured),
        "within_condition": within,
        "between_conditions_on_vs_off": {
            "by_pass": between,
            "conversations_identical_in_every_measured_pass": sum(
                all(texts["on"][lbl][i] == texts["off"][lbl][i] for lbl in measured) for i in range(n)
            ),
            "distinct_changed_conversations": sorted(
                {i for v in between.values() for i in v["changed_conversations"]}
            ),
        },
    }


def singleton_summary(rows: Sequence[dict]) -> dict:
    """In-process chat time of singleton calls: the measured batch-1 passes, and, reported apart and
    never in a measured summary, the excluded first singleton and calibration warm-up."""
    measured = {r["label"]: r["singleton_s"] for r in rows if r["batch_size"] == 1 and not r["excluded"]}
    excluded = {r["label"]: r["singleton_s"] for r in rows if r["excluded"] and "singleton_s" in r}
    return {
        "measured_by_pass": measured,
        "measured_median_of_pass_p50": statistics.median(v["p50"] for v in measured.values()),
        "measured_median_of_pass_p95": statistics.median(v["p95"] for v in measured.values()),
        "excluded_calibration_by_pass": excluded,
    }


def _quality(res: dict) -> dict:
    keep = ("scored", "in_range", "numeric_kcal", "mae", "abs_err_p95", "abs_err_max", "tail_over_100")
    return {k: res[k] for k in keep}


def compare(
    run_on: str,
    run_off: str,
    out_root: Path = CACHE_OUT,
    inputs=None,
    expected: dict | None = None,
) -> dict:
    """The pre-registered ON vs OFF comparison (``eval/results/r8-cache-plan.md``).

    Validity first: both runs fully adopted (``adopted``), ON then OFF, same synthetic flag, pins,
    plan, workload and runtime versions, and identical ordered calibrations (conversation ids, provider
    token digests and lengths). Only then: the primary ratio (median warm requests/s ON / OFF at batch
    32) and the secondary outcomes: the ratio at 1/8/143; singleton p50/p95 per measured pass (the
    calibration apart); provider time and output tokens/s per batch size; stability within and between
    conditions with change classes; quality and tails on bs143-rep1 with OFF − ON paired, own and
    common-subset MAE with their n; engine load and first-singleton time reported separately."""
    from eval.score import compare as paired

    cc = _cc()
    if run_on == run_off:
        raise ValueError("compare needs two different runs")
    (con, raw_on), (coff, raw_off) = adopted(run_on, out_root, expected), adopted(run_off, out_root, expected)
    if (con["condition"], coff["condition"]) != ("on", "off"):
        raise ValueError(
            f"expected run_on = on and run_off = off, got {con['condition']} and {coff['condition']}"
        )
    if raw_on["synthetic"] != raw_off["synthetic"]:
        raise ValueError("cannot compare a synthetic run with a real one")
    if raw_on["spec"] != raw_off["spec"] or raw_on["plan"] != raw_off["plan"]:
        raise ValueError("the two runs differ in pins or plan")
    if raw_on["workload"] != raw_off["workload"]:
        raise ValueError("the two runs differ in workload")
    if not raw_on["synthetic"] and raw_on.get("versions") != raw_off.get("versions"):
        raise ValueError("the two runs differ in software or device versions")
    cc.check_same_calibration(raw_on["calibration"], raw_off["calibration"])
    if inputs is None:
        wl, items = rb.load_r8_inputs()
        entries, _ = rb.load_entries()
    else:
        wl, items, entries = inputs
    if raw_on["workload"]["sha256"] != wl.digest():
        raise ValueError("the runs are not on the local frozen workload")
    raws = {"on": raw_on, "off": raw_off}
    rows = {k: an.pass_rows(raw) for k, raw in raws.items()}
    scale = {k: an.batch_scaling(v) for k, v in rows.items()}
    ratios = {
        bs: scale["on"][bs]["requests_per_s"]["median"] / scale["off"][bs]["requests_per_s"]["median"]
        for bs in scale["on"]
    }
    by_label = {k: {r["label"]: r for r in v} for k, v in rows.items()}
    measured = [r["label"] for r in rows["on"] if not r["excluded"]]
    texts = {
        k: {p["label"]: [r["text"] for r in p["replies"]] for p in raw["passes"]} for k, raw in raws.items()
    }
    scored = {k: {lbl: rb.score_replies(wl, texts[k][lbl], entries, items) for lbl in measured} for k in raws}
    scored_items = [i for i in items if i.get("kcal_range")]
    pq = paired(
        scored_items, scored["on"][QUALITY_LABEL]["scored_rows"], scored["off"][QUALITY_LABEL]["scored_rows"]
    )
    out = {
        "schema": COMPARE_SCHEMA,
        "run_on": run_on,
        "run_off": run_off,
        "synthetic": raw_on["synthetic"],
        "validity": {
            "calibration_identical": True,
            "calibration_n": len(raw_on["calibration"]["token_sha256"]),
            "runtime_checked_against_pins": not raw_on["synthetic"],
            "planned_runtime": cc.PLANNED_RUNTIME,
        },
        "denominators": {
            "conversations": len(wl.conversations),
            "scored_ids": len(scored_items),
            "measured_passes": len(measured),
            "passes_per_batch_size": {bs: v["passes"] for bs, v in scale["on"].items()},
        },
        "primary": {
            "estimand": "median warm requests/s ON / OFF at batch 32 (repeated identical prompts)",
            "batch_size": int(PRIMARY_BATCH),
            "on_requests_per_s": scale["on"][PRIMARY_BATCH]["requests_per_s"],
            "off_requests_per_s": scale["off"][PRIMARY_BATCH]["requests_per_s"],
            "ratio_on_over_off": ratios[PRIMARY_BATCH],
            "ratio_range_extremes": [
                scale["on"][PRIMARY_BATCH]["requests_per_s"]["min"]
                / scale["off"][PRIMARY_BATCH]["requests_per_s"]["max"],
                scale["on"][PRIMARY_BATCH]["requests_per_s"]["max"]
                / scale["off"][PRIMARY_BATCH]["requests_per_s"]["min"],
            ],
        },
        "secondary": {
            "ratio_on_over_off_by_batch": ratios,
            "singleton_s": {k: singleton_summary(rows[k]) for k in rows},
            "provider_s_median_by_batch": {
                k: {
                    bs: statistics.median(
                        by_label[k][lbl]["provider_s"] for lbl in measured if lbl.startswith(f"bs{bs}-")
                    )
                    for bs in scale[k]
                }
                for k in by_label
            },
            "output_tokens_per_s_median": {
                k: {bs: v["output_tokens_per_s"]["median"] for bs, v in scale[k].items()} for k in scale
            },
            "stability": stability(wl, texts, scored, measured),
            "quality": {
                "label": QUALITY_LABEL,
                **{k: _quality(scored[k][QUALITY_LABEL]) for k in scored},
                "common_subset_mae": an.common_mae(scored, QUALITY_LABEL, keys=("on", "off")),
            },
            "paired_off_minus_on": {x: pq[x] for x in ("n", "diff", "lo", "hi", "mcnemar")},
        },
        "load_reported_separately": {
            k: {
                "engine_init_s": raw["engine_init_s"],
                "first_singleton_s": by_label[k]["first-singleton"]["wall_s"],
            }
            for k, raw in raws.items()
        },
        "environment": {
            k: {
                "versions": raw.get("versions"),
                "nvml_device_uuid": ((raw.get("nvml") or {}).get("device") or {}).get("uuid"),
                "effective_settings": raw["settings"]["effective"],
            }
            for k, raw in raws.items()
        },
        "effective_enable_prefix_caching": {
            k: raw["settings"]["effective"]["enable_prefix_caching"] for k, raw in raws.items()
        },  # fmt: skip
        "caveats": [
            "one container per condition; container and ordering confounds are not separable",
            "repeated identical prompts only; not an estimate for new or partly shared prompts",
            "cache hits are not observed unless recorded; the setting may change more than cache reuse",
        ],
    }
    if not raw_on["synthetic"]:
        out["environment"]["deviations_from_n10c_arm_a"] = {
            k: {x: raws[k]["versions"].get(x) for x in cc.N10C_RUNTIME
                if raws[k]["versions"].get(x) != cc.N10C_RUNTIME[x]}
            for k in raws
        }  # fmt: skip
    return json.loads(json.dumps(out, allow_nan=False))


# ------------------------------------------------------------------ CLI
def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--condition", required=True, choices=["on", "off"])
    p.add_argument("--run-id")
    r = sub.add_parser("recover")
    r.add_argument("--run-id", required=True)
    r.add_argument("--raw", required=True, type=Path)
    r.add_argument("--manifest", required=True, type=Path)
    r.add_argument("--envelope", type=Path)
    s = sub.add_parser("score")
    s.add_argument("--run-id", required=True)
    c = sub.add_parser("compare")
    c.add_argument("--run-on", required=True)
    c.add_argument("--run-off", required=True)
    args = ap.parse_args(argv)
    if args.cmd == "prepare":
        path = prepare(args.condition, run_id=args.run_id)
        rid = path.parent.name
        print(
            f"wrote {path}\nDry run only; nothing was dispatched. Paid execution needs explicit approval:\n"
            f"  modal run --detach serve/r8_cache_modal.py --run-id {rid} --execute\n"
            f"If the client is lost, fetch from nutrition-runs: /r8-cache/r8-bench/{rid}/raw.json, "
            f"/r8-cache/envelopes/{rid}/condition.json and envelope.json, then\n"
            f"  python -m eval.r8_cache_driver recover --run-id {rid} --raw <raw> --manifest <condition> "
            f"--envelope <envelope>\n(recover can be repeated safely; it only fills missing files)"
        )
    elif args.cmd == "recover":
        print(json.dumps(recover(args.run_id, args.raw, args.manifest, args.envelope)))
    elif args.cmd == "score":
        s = score(args.run_id)
        q = s["quality"][QUALITY_LABEL]
        print(
            json.dumps(
                {
                    "run_id": s["run_id"],
                    "condition": s["condition"],
                    "engine_init_s": s["engine_init_s"],
                    "first_singleton_s": s["first_singleton_s"],
                    QUALITY_LABEL: {"in_range": q["in_range"], "scored": q["scored"]},
                    "determinism": s["determinism"],
                    "summary": str(drv.run_dir(s["run_id"], CACHE_OUT) / "summary.json"),
                }
            )
        )
    else:
        print(json.dumps(compare(args.run_on, args.run_off), indent=1, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
