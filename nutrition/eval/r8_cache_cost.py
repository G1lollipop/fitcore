"""R8 illustrative GPU cost model (N12, offline, pure arithmetic). No I/O, no network, no Modal.

Two views, kept separate:

* **Fully warm throughput cost:** the GPU-time cost of 1,000 selections at an observed median
  throughput, ``rate / 3600 * 1000 / requests_per_s``. It assumes the engine is already loaded and
  kept busy at that batch size. It is not a latency, and it is not a per-user price.
* **Active windows of N selections:** one container start, one engine load, the work and an idle
  tail are billed together. Work time is built from *observed call durations at observed batch
  fills* (1, 7, 8, 15, 32 and 143 in R8). A call with fill ``k`` that was never observed is bounded
  by the observed fills around it, assuming call time does not decrease as fill grows. A singleton
  is never charged at a full batch's per-request rate.

Every input except the observed call durations and engine load is an **assumption** passed in by the
caller, and the outputs are **estimates**. The default hourly rate is the historical planning
assumption from N10 (about $1.95/h for an L40S). It has not been re-checked against current pricing,
and billing was never verified.
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Iterable, Mapping, Sequence

ASSUMED_L40S_USD_PER_H = 1.95  # historical planning assumption (N10); not re-checked, not billing
WINDOW_SELECTIONS = (1, 10, 100, 1000)


def _pos(x, name: str) -> float:
    if isinstance(x, bool) or not isinstance(x, int | float) or not math.isfinite(x) or x <= 0:
        raise ValueError(f"{name} must be a positive finite number, got {x!r}")
    return float(x)


def _nonneg(x, name: str) -> float:
    if isinstance(x, bool) or not isinstance(x, int | float) or not math.isfinite(x) or x < 0:
        raise ValueError(f"{name} must be a non-negative finite number, got {x!r}")
    return float(x)


def usd(seconds: float, rate_usd_per_h: float) -> float:
    """Cost of ``seconds`` of one GPU container at ``rate_usd_per_h``."""
    return _nonneg(seconds, "seconds") * _pos(rate_usd_per_h, "rate") / 3600.0


def warm_cost_per_1000(requests_per_s: float, rate_usd_per_h: float = ASSUMED_L40S_USD_PER_H) -> float:
    """GPU-time cost of 1,000 selections at a sustained throughput (fully warm, busy engine)."""
    return usd(1000.0 / _pos(requests_per_s, "requests_per_s"), rate_usd_per_h)


def observed_fill_times(calls: Iterable[Mapping]) -> dict[int, float]:
    """Median in-process call duration per observed batch fill (``n``) from measured calls.

    ``calls`` are call records with ``n``, ``start`` and ``end`` (as in an R8 raw pass). Durations are
    the timed span around the chat adapter, so they include output binding, not just the provider."""
    by: dict[int, list[float]] = {}
    for c in calls:
        n = c["n"]
        if isinstance(n, bool) or not isinstance(n, int) or n < 1:
            raise ValueError(f"invalid call size {n!r}")
        d = _nonneg(c["end"] - c["start"], "call duration")
        by.setdefault(n, []).append(d)
    if not by:
        raise ValueError("no calls")
    return {k: statistics.median(v) for k, v in sorted(by.items())}


def call_time_bounds(fill: int, fills: Mapping[int, float]) -> tuple[float, float]:
    """(lower, upper) seconds for one call with ``fill`` conversations.

    Exact when the fill was observed. Otherwise the lower bound is the largest observed fill below it
    and the upper bound the smallest observed fill above it (monotone assumption). A fill above every
    observed fill has no upper bound and is rejected."""
    if isinstance(fill, bool) or not isinstance(fill, int) or fill < 1:
        raise ValueError(f"fill must be a positive int, got {fill!r}")
    if fill in fills:
        return fills[fill], fills[fill]
    below = [k for k in fills if k < fill]
    above = [k for k in fills if k > fill]
    if not above:
        raise ValueError(f"fill {fill} exceeds every observed fill {sorted(fills)}")
    lower = fills[max(below)] if below else 0.0
    return lower, fills[min(above)]


def work_time_bounds(selections: int, max_batch: int, fills: Mapping[int, float]) -> dict:
    """Work time for ``selections`` requests sent in calls of at most ``max_batch`` (all available at
    once). ``ceil(N / max_batch)`` calls: full calls plus one partial call. Returns the call plan and
    the lower and upper work seconds."""
    if isinstance(selections, bool) or not isinstance(selections, int) or selections < 1:
        raise ValueError(f"selections must be a positive int, got {selections!r}")
    if isinstance(max_batch, bool) or not isinstance(max_batch, int) or max_batch < 1:
        raise ValueError(f"max_batch must be a positive int, got {max_batch!r}")
    full, rem = divmod(selections, max_batch)
    plan = [max_batch] * full + ([rem] if rem else [])
    lo = hi = 0.0
    for k in plan:
        a, b = call_time_bounds(k, fills)
        lo, hi = lo + a, hi + b
    return {"calls": len(plan), "fills": sorted(set(plan)), "work_s": [lo, hi]}


def window_cost(
    selections: int,
    max_batch: int,
    fills: Mapping[int, float],
    rate_usd_per_h: float,
    start_s: float,
    load_s: float,
    idle_s: float,
) -> dict:
    """Billed seconds and cost for one active window: start + engine load + work + idle tail."""
    w = work_time_bounds(selections, max_batch, fills)
    fixed = _nonneg(start_s, "start_s") + _nonneg(load_s, "load_s") + _nonneg(idle_s, "idle_s")
    billed = [fixed + w["work_s"][0], fixed + w["work_s"][1]]
    cost = [usd(b, rate_usd_per_h) for b in billed]
    return {
        "selections": selections,
        "max_batch": max_batch,
        **w,
        "billed_s": billed,
        "usd": cost,
        "usd_per_selection": [c / selections for c in cost],
        "work_share": [w["work_s"][0] / billed[0], w["work_s"][1] / billed[1]],
    }


def window_table(
    fills: Mapping[int, float],
    load_s: float,
    rate_usd_per_h: float = ASSUMED_L40S_USD_PER_H,
    start_s: float = 30.0,
    idle_s: float = 60.0,
    selections: Sequence[int] = WINDOW_SELECTIONS,
    max_batches: Sequence[int] = (1, 143),
) -> list[dict]:
    """``window_cost`` for each window size and batching policy (1 = strictly sequential singletons)."""
    return [
        window_cost(n, b, fills, rate_usd_per_h, start_s, load_s, idle_s)
        for n in selections
        for b in max_batches
    ]


def sensitivity(
    fills: Mapping[int, float],
    load_s: Sequence[float],
    rates: Sequence[float],
    idles: Sequence[float],
    starts: Sequence[float],
    selections: int = 100,
    max_batch: int = 143,
) -> list[dict]:
    """One window size under every combination of the assumptions (load, rate, idle, start)."""
    out = []
    for ld in load_s:
        for r in rates:
            for i in idles:
                for s in starts:
                    c = window_cost(selections, max_batch, fills, r, s, ld, i)
                    out.append({"load_s": ld, "rate": r, "idle_s": i, "start_s": s, "usd": c["usd"]})
    return out
