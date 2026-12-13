"""R8 local driver: prepare a run, keep the client and raw results, recover, score and compare. Offline.

    python -m eval.r8_driver prepare --arm A        # writes eval/results/bench/<run_id>/request.json
    python -m eval.r8_driver recover --run-id ID --raw FILE   # raw.json fetched from the Volume
    python -m eval.r8_driver score --run-id ID      # writes summary.json from raw.json + frozen inputs
    python -m eval.r8_driver compare --run-a ID --run-b ID [--label bs143-rep1]

Nothing here calls Modal, a model or the network, and nothing reads ``eval/cache/``. Every run lives in
its own directory ``eval/results/bench/<run_id>/``. Files are created exclusively: a run id or a file is
never reused or overwritten. Scoring uses only the frozen local inputs
(``eval.r8_bench.load_r8_inputs``) and each pass's own replies.
"""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import time
from collections.abc import Sequence
from pathlib import Path

from eval import r8_bench as rb

BENCH_OUT = rb.EVAL_DIR / "results" / "bench"


def _write_new(path: Path, obj) -> Path:
    with path.open("x", encoding="utf-8", newline="\n") as fh:  # "x": fail if it exists
        fh.write(json.dumps(obj, indent=1, allow_nan=False) + "\n")
    return path


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def new_run_id(arm: str, now: float | None = None, token: str | None = None) -> str:
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(now if now is not None else time.time()))
    return f"r8-{arm}-{stamp}-{token or secrets.token_hex(3)}"


def run_dir(run_id: str, out_root: Path = BENCH_OUT) -> Path:
    from serve.r8_bench_core import raw_path

    raw_path(Path("."), run_id)  # validates the id
    return Path(out_root) / run_id


# ------------------------------------------------------------------ prepare / load
def prepare(arm: str, out_root: Path = BENCH_OUT, run_id: str | None = None, inputs=None) -> Path:
    """Write request.json for one arm. ``inputs`` = (workload, items) for tests; default: frozen R8."""
    from serve import r8_bench_core as core
    from serve.r8_bench_core import ARMS, PLAN

    if arm not in ARMS:
        raise ValueError(f"unknown arm {arm!r}")
    wl, _ = inputs if inputs is not None else rb.load_r8_inputs()
    run_id = run_id or new_run_id(arm)
    d = run_dir(run_id, out_root)
    d.mkdir(parents=True, exist_ok=False)  # a run id is never reused
    req = {
        "schema": core.REQUEST_SCHEMA, "run_id": run_id, "arm": arm, "spec": ARMS[arm], "plan": PLAN,
        "n": len(wl.conversations), "sha256": wl.digest(), "conversations": wl.conversations,
        "created_unix": time.time(),
    }  # fmt: skip
    return _write_new(d / "request.json", req)


def load_request(run_id: str, out_root: Path = BENCH_OUT, expected: dict | None = None) -> dict:
    """request.json, validated by ``serve.r8_bench_core.validate_request`` (the same check the remote
    entry runs): schema, run id and arm binding, pinned spec, plan, declared and actual count, and the
    recomputed digest against the trusted constants. ``expected`` is for synthetic tests only."""
    from serve.r8_bench_core import validate_request

    return validate_request(_read(run_dir(run_id, out_root) / "request.json"), run_id, expected)


# ------------------------------------------------------------------ client result / recovery
def _check_raw(raw: dict, req: dict, expected: dict | None = None) -> None:
    """Adoption check: a failed raw result is kept for diagnosis once its identity matches; a successful
    one must pass the full ``validate_raw`` (it can never be adopted half-valid)."""
    from serve.r8_bench_core import validate_raw, validate_raw_identity

    validate_raw_identity(raw, req)
    if raw["status"] == "ok":
        validate_raw(raw, req, expected)


def save_client_result(
    run_id: str,
    raw: dict | None,
    client_wall_s: float,
    error: str | None,
    out_root: Path = BENCH_OUT,
    expected: dict | None = None,
) -> None:
    """What the local client saw: client.json always; raw.json only if the remote returned it."""
    req = load_request(run_id, out_root, expected)
    d = run_dir(run_id, out_root)
    _write_new(d / "client.json", {"run_id": run_id, "client_wall_s": client_wall_s, "error": error,
                                   "saved_unix": time.time()})  # fmt: skip
    if raw is not None:
        _check_raw(raw, req, expected)
        _write_new(d / "raw.json", raw)


def recover(run_id: str, raw_file: Path, out_root: Path = BENCH_OUT, expected: dict | None = None) -> Path:
    """Adopt a raw.json fetched from the Volume (after a lost client); no new inference."""
    req = load_request(run_id, out_root, expected)
    raw = _read(Path(raw_file))
    _check_raw(raw, req, expected)
    return _write_new(run_dir(run_id, out_root) / "raw.json", raw)


def dispatch(
    run_id: str,
    remote_call,
    execute: bool = False,
    out_root: Path = BENCH_OUT,
    clock=time.perf_counter,
    expected: dict | None = None,
) -> dict | None:
    """The paid entry point's local logic. Validate the request; a dry run (no ``execute``) returns
    before anything is written. Otherwise create ``dispatch.json`` exclusively *before* calling
    ``remote_call(request)`` once, so a rerun from this checkout after a lost client refuses to launch
    again (use ``recover`` instead). The client result is saved whatever happens.

    The marker is local to this checkout: it does not stop a launch from another machine or another copy
    of the repository, so it is not a global exactly-once guarantee. The remote ``claim_run`` adds a
    per-mount guard on the Volume."""
    req = load_request(run_id, out_root, expected)
    if not execute:
        print(f"dry run: {run_id} (arm {req['arm']}) validated; nothing dispatched, no marker written")
        return None
    d = run_dir(run_id, out_root)
    if (d / "raw.json").exists() or (d / "client.json").exists():
        raise FileExistsError(f"{run_id} already has results; it is never dispatched again")
    try:
        _write_new(d / "dispatch.json", {"run_id": run_id, "arm": req["arm"], "dispatched_unix": time.time()})
    except FileExistsError:
        raise FileExistsError(
            f"{run_id} was already dispatched from this checkout; recover its raw.json from "
            f"nutrition-runs:/r8-bench/{run_id}/raw.json instead of launching again"
        ) from None
    t0 = clock()
    raw = None
    try:
        raw = remote_call(req)
    except BaseException as e:  # noqa: BLE001 - recorded, then re-raised; the remote result is on the Volume
        save_client_result(run_id, None, clock() - t0, f"{type(e).__name__}: {e}", out_root, expected)
        raise
    save_client_result(run_id, raw, clock() - t0, None, out_root, expected)
    return raw


def inspect_run(run_id: str, out_root: Path = BENCH_OUT) -> dict:
    """Read-only look at any local run, including the protocol-v1 run of N10: request schema, raw summary
    and markers. It validates nothing, never adopts or scores, and writes nothing."""
    from serve.r8_bench_core import inspect_raw

    d = run_dir(run_id, out_root)
    req = _read(d / "request.json") if (d / "request.json").exists() else {}
    out = {
        "run_id": run_id,
        "request_schema": req.get("schema"),
        "request_protocol": (req.get("plan") or {}).get("protocol", "r8-protocol-v1" if req else None),
        "files": sorted(x.name for x in d.iterdir()) if d.exists() else [],
    }
    if (d / "raw.json").exists():
        out["raw"] = inspect_raw(_read(d / "raw.json"))
    return out


# ------------------------------------------------------------------ scoring
def _passes(raw: dict) -> list[rb.PassResult]:
    out = []
    for p in raw["passes"]:
        calls = [rb.Call(c["first"], c["n"], c["start"], c["end"], c["prompt_tokens"], c["completion_tokens"])
                 for c in p["calls"]]  # fmt: skip
        out.append(rb.PassResult(p["label"], p["batch_size"], p["warmup"], calls, p["replies"]))
    return out


def score_run(
    run_id: str, out_root: Path = BENCH_OUT, inputs=None, write: bool = True, expected: dict | None = None
) -> dict:
    """Quality, tails, coverage, determinism and timing summaries from raw.json and the frozen inputs.
    ``inputs`` = (workload, items, entries) for tests; default: frozen R8 inputs and the local catalog."""
    from serve.r8_bench_core import validate_raw

    req = load_request(run_id, out_root, expected)
    raw = validate_raw(_read(run_dir(run_id, out_root) / "raw.json"), req, expected)  # failed runs raise
    if inputs is None:
        wl, items = rb.load_r8_inputs()
        entries, _ = rb.load_entries()
    else:
        wl, items, entries = inputs
    if raw["workload"]["sha256"] != wl.digest():
        raise ValueError("raw workload differs from the local frozen workload")
    passes = _passes(raw)
    for p in passes:  # timing validity (raises on any invalid pass)
        p.summary()
    quality, texts = {}, {}
    for p in passes:
        if p.label == "first-singleton":
            continue
        if len(p.replies) != len(wl.conversations):
            raise ValueError(
                f"pass {p.label}: {len(p.replies)} replies for {len(wl.conversations)} conversations"
            )
        for i, r in enumerate(p.replies):
            if r["conv_id"] != wl.conv_ids[i]:
                raise ValueError(f"pass {p.label}: reply {i} belongs to another conversation")
        t = [r["text"] for r in p.replies]
        texts[p.label] = t
        res = rb.score_replies(wl, t, entries, items)
        quality[p.label] = {k: v for k, v in res.items() if k not in ("preds", "items", "scored_rows")}
        quality[p.label]["finish"] = dict(sorted(_count(r["finish"] for r in p.replies).items()))
    measured = [lbl for lbl in texts if lbl != "warmup"]
    ref = texts[measured[0]]
    determinism = {
        "reference_pass": measured[0],
        "identical_to_reference": {
            lbl: sum(a == b for a, b in zip(ref, texts[lbl], strict=True)) for lbl in texts
        },
        "conversations_identical_across_all_measured": sum(
            len({texts[lbl][i] for lbl in measured}) == 1 for i in range(len(ref))
        ),
        "n": len(ref),
    }
    first = next(p for p in passes if p.label == "first-singleton")
    summary = {
        "run_id": run_id, "arm": raw["arm"], "spec": raw["spec"], "synthetic": raw.get("synthetic", False),
        "notes": raw.get("notes"), "engine_init_s": raw["engine_init_s"],
        "first_singleton_s": first.calls[0].seconds,
        "throughput_and_latency": {str(k): v for k, v in rb.summarize(passes).items()},
        "passes": [p.summary() for p in passes],
        "provider_s_total": {p["label"]: sum(c["provider_s"] for c in p["calls"]) for p in raw["passes"]},
        "quality": quality, "determinism": determinism,
        "settings": raw.get("settings"), "versions": raw.get("versions"),
        "nvml": raw.get("nvml"), "nvml_windows": raw.get("nvml_windows"),
    }  # fmt: skip
    client = run_dir(run_id, out_root) / "client.json"
    summary["client_wall_s"] = _read(client)["client_wall_s"] if client.exists() else "unavailable"
    if write:
        _write_new(run_dir(run_id, out_root) / "summary.json", summary)
    return summary


def _count(xs) -> dict:
    out: dict = {}
    for x in xs:
        out[str(x)] = out.get(str(x), 0) + 1
    return out


def compare_runs(
    run_a: str,
    run_b: str,
    label: str = "bs143-rep1",
    out_root: Path = BENCH_OUT,
    inputs=None,
    expected: dict | None = None,
) -> dict:
    """Paired quality of arm B against arm A on the same pass label (B − A), same 138 ids, no fallback.
    Both runs pass the full request and raw validation here, whether or not ``score`` ever ran."""
    from eval.score import compare
    from serve.r8_bench_core import validate_raw

    if run_a == run_b:
        raise ValueError("compare needs two different runs")
    if inputs is None:
        wl, items = rb.load_r8_inputs()
        entries, _ = rb.load_entries()
    else:
        wl, items, entries = inputs
    raws = {}
    for rid in (run_a, run_b):
        req = load_request(rid, out_root, expected)
        raws[rid] = validate_raw(_read(run_dir(rid, out_root) / "raw.json"), req, expected)
        if raws[rid]["workload"]["sha256"] != wl.digest():
            raise ValueError(f"run {rid} is not on the local frozen workload")
    arms = (raws[run_a]["arm"], raws[run_b]["arm"])
    if arms != ("A", "B"):
        raise ValueError(f"compare expects run_a = arm A and run_b = arm B, got {arms[0]} and {arms[1]}")
    if raws[run_a]["synthetic"] != raws[run_b]["synthetic"]:
        raise ValueError("cannot compare a synthetic run with a real one")
    scored = {}
    for rid in (run_a, run_b):
        raw = raws[rid]
        p = next((x for x in raw["passes"] if x["label"] == label), None)
        if p is None:
            raise ValueError(f"run {rid} has no pass {label}")
        if [r["conv_id"] for r in p["replies"]] != wl.conv_ids:
            raise ValueError(f"run {rid} pass {label} is not aligned with the workload")
        scored[rid] = rb.score_replies(wl, [r["text"] for r in p["replies"]], entries, items)["scored_rows"]
    c = compare([i for i in items if i.get("kcal_range")], scored[run_a], scored[run_b])
    return {"label": label, "a": run_a, "b": run_b, **c}


# ------------------------------------------------------------------ CLI
def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--arm", required=True, choices=["A", "B"])
    p.add_argument("--run-id")
    r = sub.add_parser("recover")
    r.add_argument("--run-id", required=True)
    r.add_argument("--raw", required=True, type=Path)
    s = sub.add_parser("score")
    s.add_argument("--run-id", required=True)
    i = sub.add_parser("inspect")
    i.add_argument("--run-id", required=True)
    c = sub.add_parser("compare")
    c.add_argument("--run-a", required=True)
    c.add_argument("--run-b", required=True)
    c.add_argument("--label", default="bs143-rep1")
    args = ap.parse_args(argv)
    if args.cmd == "prepare":
        path = prepare(args.arm, run_id=args.run_id)
        rid = path.parent.name
        print(f"wrote {path}\nDry run only. To spend (one L40S container, arm {args.arm}):\n"
              f"  modal run --detach serve/r8_bench_modal.py --run-id {rid} --execute\n"
              f"If the client is lost: modal volume get nutrition-runs /r8-bench/{rid}/raw.json <file>\n"
              f"  python -m eval.r8_driver recover --run-id {rid} --raw <file>")  # fmt: skip
    elif args.cmd == "inspect":
        print(json.dumps(inspect_run(args.run_id), indent=1, default=str))
    elif args.cmd == "recover":
        print(f"wrote {recover(args.run_id, args.raw)}")
    elif args.cmd == "score":
        s = score_run(args.run_id)
        print(
            json.dumps(
                {k: s[k] for k in ("run_id", "arm", "synthetic", "engine_init_s", "first_singleton_s")}
            )
        )
        print(json.dumps({lbl: q["in_range"] for lbl, q in s["quality"].items()}))
    else:
        print(json.dumps(compare_runs(args.run_a, args.run_b, args.label), default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
