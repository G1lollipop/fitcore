"""R8 prefix-caching study (N12, stage C): the container side, composed from the tested R8 core.

No Modal import; ``serve/r8_cache_modal.py`` wraps ``run_condition`` and tests drive it with fake
engines. Nothing here has run on hardware.

**Design.** One invocation measures ONE condition of the pre-registered pair
(``eval/results/r8-cache-plan.md``): untuned Gemma 4 E4B (arm A's pins) on an L40S with
``enable_prefix_caching`` explicitly ``True`` ("on") or explicitly ``False`` ("off"), each in a fresh
engine. Everything else is the unmodified protocol-v2 run of ``serve.r8_bench_core.run_arm``: the
claim, workload check, calibration, 14 passes, JSON-safe transport and persistence before return.

* **Condition binding.** The condition selects the engine keyword argument through the injected
  ``make_engine`` (``ENGINE_KW`` plus ``enable_prefix_caching``). The module constant and the arm
  identity are untouched, so the inner payload stays an ordinary arm-A v2 payload.
* **Verified before measurement.** Right after the engine is built, the effective value is read from
  ``llm.llm_engine.vllm_config.cache_config.enable_prefix_caching``. Unless it is exactly the
  requested ``bool``, the run stops before the first singleton (persisted as failed by ``run_arm``).
  The effective setting is never inferred from the requested flag.
* **Durable condition evidence.** Before ``run_arm`` claims its directory or builds an engine, a
  condition manifest is written exclusively and committed:
  ``<root>/r8-cache/envelopes/<run_id>/condition.json``. After the run, an envelope
  (``envelope.json``, the inner payload plus its SHA-256 and the condition) is written once and
  committed, also on failure (without the payload). The inner raw result is at
  ``<root>/r8-cache/r8-bench/<run_id>/raw.json``, separate from the historical ``<root>/r8-bench/``.
* **Distinct run ids.** ``r8-A-pc{on|off}-<UTC stamp>-<6 hex>``. The id must agree with the declared
  condition, but the condition is always read from the request fields and cross-checked against the
  manifest and the effective setting, never from the id alone.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from collections.abc import Callable
from pathlib import Path

from serve import r8_bench_core as core

CACHE_PROTOCOL = "r8-cache-v1"
CACHE_REQUEST_SCHEMA = "r8-cache-request-v1"
MANIFEST_SCHEMA = "r8-cache-condition-v1"
ENVELOPE_SCHEMA = "r8-cache-envelope-v1"
ARM = "A"  # the pinned E4B arm; the study varies only the cache setting
CONDITIONS = {"on": True, "off": False}
VOLUME_SUBDIR = "r8-cache"  # /runs/r8-cache/...; historical R8 runs live under /runs/r8-bench
ENVELOPE_DIR = "envelopes"
MANIFEST_FILE = "condition.json"
ENVELOPE_FILE = "envelope.json"
EFFECTIVE_PATH = "llm_engine.vllm_config.cache_config.enable_prefix_caching"
RUN_ID_RE = re.compile(r"^r8-A-pc(on|off)-\d{8}T\d{6}Z-[0-9a-f]{6}$")
REQUEST_KEYS = {"schema", "protocol", "run_id", "condition", "enable_prefix_caching", "inner", "created_unix"}


class CacheSettingError(RuntimeError):
    """The engine's effective prefix-caching setting is missing or differs from the requested one."""


# ------------------------------------------------------------------ requests
def flag_for(condition) -> bool:
    if not isinstance(condition, str) or condition not in CONDITIONS:
        raise ValueError(f"unknown cache condition {condition!r}")
    return CONDITIONS[condition]


def condition_of_run_id(run_id) -> str:
    m = RUN_ID_RE.match(run_id) if isinstance(run_id, str) else None
    if m is None:
        raise ValueError(f"invalid cache run id {run_id!r}")
    return m.group(1)


def canonical_sha256(obj) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def validate_cache_request(creq: dict, run_id: str | None = None, expected: dict | None = None) -> dict:
    """A dispatchable cache-study request: exact keys and schema, a known condition whose flag is
    exactly the matching ``bool`` (strings, ints and None are rejected), a run id bound to that
    condition, and an inner request that passes the unchanged ``validate_request`` for arm A."""
    if not isinstance(creq, dict) or creq.get("schema") != CACHE_REQUEST_SCHEMA:
        raise ValueError("not an R8 cache request")
    problems = []
    if set(creq) != REQUEST_KEYS:
        problems.append(f"keys {sorted(set(creq) ^ REQUEST_KEYS)} differ")
    if creq.get("protocol") != CACHE_PROTOCOL:
        problems.append(f"protocol {creq.get('protocol')!r}")
    cond = creq.get("condition")
    flag = creq.get("enable_prefix_caching")
    if cond not in CONDITIONS:
        problems.append(f"unknown condition {cond!r}")
    elif type(flag) is not bool or flag is not CONDITIONS[cond]:
        problems.append(f"enable_prefix_caching {flag!r} does not state condition {cond!r} as a bool")
    rid = creq.get("run_id")
    if run_id is not None and rid != run_id:
        problems.append(f"run id {rid!r} != {run_id!r}")
    try:
        if condition_of_run_id(rid) != cond:
            problems.append(f"run id {rid!r} is not bound to condition {cond!r}")
    except ValueError as e:
        problems.append(str(e))
    inner = creq.get("inner")
    if not isinstance(inner, dict) or inner.get("run_id") != rid or inner.get("arm") != ARM:
        problems.append("inner request is not the arm-A request of this run")
    if problems:
        raise ValueError("invalid R8 cache request: " + "; ".join(problems))
    core.validate_request(inner, rid, expected)  # pins, plan and trusted workload (unchanged checks)
    return creq


def engine_kwargs(condition: str) -> dict:
    """The frozen engine settings plus the explicit prefix-caching flag of this condition."""
    return {**core.ENGINE_KW, "enable_prefix_caching": flag_for(condition)}


def effective_flag(llm):
    """The engine's own effective value, or CacheSettingError if it cannot be read."""
    try:
        return core._get(llm, EFFECTIVE_PATH)
    except Exception as e:  # noqa: BLE001
        raise CacheSettingError(f"effective prefix caching unavailable: {type(e).__name__}") from None


def check_effective(value, condition: str) -> bool:
    want = flag_for(condition)
    if type(value) is not bool or value is not want:
        raise CacheSettingError(
            f"effective enable_prefix_caching is {value!r} ({type(value).__name__}); condition "
            f"{condition!r} requires {want!r}"
        )
    return value


def make_engine_for(condition: str, build: Callable[[dict, dict], tuple[object, object]]):
    """A ``make_engine(spec)`` for ``run_arm`` that builds the engine with this condition's keyword
    arguments (``build(spec, engine_kwargs)``) and verifies the effective setting before returning, so
    no measured or calibration call can run under the wrong setting."""
    kwargs = engine_kwargs(condition)

    def make_engine(spec: dict):
        if spec != core.ARMS[ARM]:
            raise ValueError("the cache study runs arm A's pins only")
        llm, params = build(spec, dict(kwargs))
        check_effective(effective_flag(llm), condition)
        return llm, params

    return make_engine


# ------------------------------------------------------------------ storage
def inner_root(root: Path) -> Path:
    return Path(root) / VOLUME_SUBDIR


def envelope_dir(root: Path, run_id: str) -> Path:
    condition_of_run_id(run_id)
    return Path(root) / VOLUME_SUBDIR / ENVELOPE_DIR / run_id


def inner_raw_path(root: Path, run_id: str) -> Path:
    return core.raw_path(inner_root(root), run_id)


def payload_sha256(payload: dict) -> str:
    """SHA-256 of the exact bytes ``persist_raw`` writes for ``payload``."""
    return hashlib.sha256(json.dumps(payload, indent=1, allow_nan=False).encode("utf-8")).hexdigest()


def manifest_for(creq: dict) -> dict:
    inner = creq["inner"]
    return {
        "schema": MANIFEST_SCHEMA,
        "protocol": CACHE_PROTOCOL,
        "run_id": creq["run_id"],
        "condition": creq["condition"],
        "enable_prefix_caching": creq["enable_prefix_caching"],
        "arm": ARM,
        "spec": inner["spec"],
        "workload_sha256": inner["sha256"],
        "inner_request_sha256": canonical_sha256(inner),
    }


def validate_manifest(man: dict, creq: dict) -> dict:
    want = manifest_for(creq)
    got = {k: v for k, v in man.items() if k != "written_unix"} if isinstance(man, dict) else None
    if got != want or type((got or {}).get("enable_prefix_caching")) is not bool:
        diff = sorted(k for k in set(want) | set(got or {}) if (got or {}).get(k) != want.get(k))
        raise ValueError(f"condition manifest does not match the request: {diff}")
    core._num(man.get("written_unix"), "condition manifest written_unix")
    return man


def _write_once(path: Path, obj: dict) -> None:
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("x", encoding="utf-8") as fh:
        fh.write(json.dumps(obj, indent=1, allow_nan=False))
    if path.exists():
        tmp.unlink()
        raise FileExistsError(f"{path} exists; never overwritten")
    os.replace(tmp, path)


def write_manifest(root: Path, creq: dict, commit: Callable[[], None] | None = None) -> Path:
    """Create the run's envelope directory exclusively and persist its condition manifest, committed
    before any claim or engine: the condition is durable even if the client disconnects."""
    d = envelope_dir(root, creq["run_id"])
    d.parent.mkdir(parents=True, exist_ok=True)
    os.mkdir(d)  # FileExistsError: this run id was already dispatched in this view
    _write_once(d / MANIFEST_FILE, core.to_plain_json({**manifest_for(creq), "written_unix": time.time()}))
    if commit is not None:
        commit()
    return d / MANIFEST_FILE


# ------------------------------------------------------------------ evidence checks
def validate_cache_raw(raw: dict, creq: dict, expected: dict | None = None) -> dict:
    """A successful inner raw result of this run that passes the unchanged ``validate_raw`` and whose
    persisted effective prefix-caching setting is exactly the condition's bool."""
    raw = core.validate_raw(raw, creq["inner"], expected)
    eff = ((raw.get("settings") or {}).get("effective") or {}).get("enable_prefix_caching", "missing")
    try:
        check_effective(eff, creq["condition"])
    except CacheSettingError as e:
        raise ValueError(f"persisted evidence: {e}") from None
    return raw


ENVELOPE_BASE_KEYS = {"schema", "protocol", "run_id", "condition", "enable_prefix_caching", "engine_kwargs"}
ENVELOPE_OK_KEYS = ENVELOPE_BASE_KEYS | {
    "status", "effective_enable_prefix_caching", "inner_sha256", "inner", "finished_unix",
}  # fmt: skip
ENVELOPE_FAILED_KEYS = ENVELOPE_BASE_KEYS | {"status", "error", "inner_raw_sha256", "finished_unix"}
EVIDENCE_OK_KEYS = ENVELOPE_OK_KEYS - {"inner"}  # the local copy (condition_evidence.json) has no payload


def _is_sha(x) -> bool:
    return isinstance(x, str) and len(x) == 64 and not set(x) - set("0123456789abcdef")


def _check_envelope_base(env, creq: dict, keys: set, what: str) -> None:
    """Exact key set, schema, protocol, identity, condition and flag (exact types), and the exact engine
    keyword arguments of this condition (frozen ``ENGINE_KW`` plus the flag)."""
    if not isinstance(env, dict) or env.get("schema") != ENVELOPE_SCHEMA:
        raise ValueError(f"not an R8 cache {what}")
    if set(env) != keys:
        raise ValueError(f"{what} keys differ: {sorted(set(env) ^ keys)}")
    if env.get("protocol") != CACHE_PROTOCOL:
        raise ValueError(f"{what} protocol {env.get('protocol')!r} differs")
    for k in ("run_id", "condition", "enable_prefix_caching"):
        if env.get(k) != creq[k] or type(env.get(k)) is not type(creq[k]):
            raise ValueError(f"{what} {k} {env.get(k)!r} differs from the request")
    kw = env.get("engine_kwargs")
    want = engine_kwargs(creq["condition"])
    if not isinstance(kw, dict) or kw != want or type(kw.get("enable_prefix_caching")) is not bool:
        diff = sorted(k for k in set(want) | set(kw or {}) if (kw or {}).get(k) != want.get(k))
        raise ValueError(f"{what} engine_kwargs differ from the condition's: {diff}")
    core._num(env.get("finished_unix"), f"{what} finished_unix")


def _check_ok(env, creq: dict, keys: set, what: str) -> None:
    """A successful envelope or evidence record: status first (a failed one is never adopted as a
    success), then the base checks, the digest's form and the effective setting."""
    if isinstance(env, dict) and env.get("schema") == ENVELOPE_SCHEMA and env.get("status") != "ok":
        err = env.get("error") if isinstance(env.get("error"), dict) else {}
        raise ValueError(f"run {creq['run_id']} did not finish: {err.get('message')}")
    _check_envelope_base(env, creq, keys, what)
    if not _is_sha(env.get("inner_sha256")):
        raise ValueError(f"{what} inner_sha256 is malformed")
    check_effective(env.get("effective_enable_prefix_caching"), creq["condition"])


def validate_envelope(env: dict, creq: dict, expected: dict | None = None) -> dict:
    """A successful envelope for this request, checked in full: exact keys, schema, protocol, identity,
    condition and flag, the exact engine keyword arguments, the effective setting, the inner payload's
    SHA-256 and the inner payload itself (``validate_cache_raw``)."""
    _check_ok(env, creq, ENVELOPE_OK_KEYS, "envelope")
    inner = env.get("inner")
    if not isinstance(inner, dict) or env.get("inner_sha256") != payload_sha256(inner):
        raise ValueError("envelope inner payload does not match its SHA-256")
    validate_cache_raw(inner, creq, expected)
    return env


def validate_failed_envelope(env: dict, creq: dict, raw_file_sha256: str | None) -> dict:
    """A failed envelope for this request (kept for diagnosis, never scored): the same base checks, an
    error record, and an ``inner_raw_sha256`` equal to the SHA-256 of the fetched raw file's bytes
    (``run_condition`` hashes the bytes on the Volume; None when no raw file exists). File bytes, not a
    re-serialization, are compared because ``persist_raw`` writes in text mode (LF on the Linux
    container, CRLF if run on Windows)."""
    _check_envelope_base(env, creq, ENVELOPE_FAILED_KEYS, "failed envelope")
    if env.get("status") != "failed":
        raise ValueError("envelope does not describe a failed run")
    err = env.get("error")
    if (
        not isinstance(err, dict)
        or set(err) != {"type", "message"}
        or not all(isinstance(v, str) for v in err.values())
    ):
        raise ValueError("failed envelope error record is malformed")
    if env.get("inner_raw_sha256") != raw_file_sha256:
        raise ValueError("failed envelope does not name this raw file (inner_raw_sha256)")
    return env


def validate_evidence(ev: dict, creq: dict, raw: dict) -> dict:
    """The local copy of a successful envelope (``condition_evidence.json``, no payload) for this request
    and this validated inner raw result: every envelope check except the payload, plus its SHA-256."""
    _check_ok(ev, creq, EVIDENCE_OK_KEYS, "condition evidence")
    if ev["inner_sha256"] != payload_sha256(raw):
        raise ValueError("raw result differs from the envelope's payload (inner_sha256)")
    return ev


def evidence_of(env: dict) -> dict:
    """The envelope without its payload, as saved locally."""
    return {k: v for k, v in env.items() if k != "inner"}


# ------------------------------------------------------------------ cross-condition checks (N12b)
PLANNED_RUNTIME = {"vllm": core.VLLM_VERSION, "device_name": "NVIDIA L40S"}
RUNTIME_KEYS = ("vllm", "torch", "transformers", "cuda", "device_name")
N10C_RUNTIME = {  # N10c arm A, reported for context only (torch and transformers are not pinned)
    "vllm": "0.34.0", "torch": "2.14.0+cu130", "transformers": "5.22.2", "cuda": "13.0",
    "device_name": "NVIDIA L40S",
}  # fmt: skip
CAL_DIAG_MAX = 5


def check_runtime(raw: dict) -> dict:
    """A real (non-synthetic) run's actual runtime against the planned pins: vLLM 0.34.0 on an NVIDIA
    L40S, every reported version present (never "unavailable"), and the NVML device name, when NVML was
    available, equal to the torch device name. Two runs that both lack a value are not "equal" here:
    each must carry it. Returns the versions, or ValueError naming the deviations."""
    v = raw.get("versions")
    if not isinstance(v, dict):
        raise ValueError("runtime versions are missing")
    problems = []
    for k in RUNTIME_KEYS:
        x = v.get(k)
        if not isinstance(x, str) or not x or x == "unavailable":
            problems.append(f"{k} {x!r} is not reported")
    for k, want in PLANNED_RUNTIME.items():
        if isinstance(v.get(k), str) and v.get(k) not in ("", "unavailable") and v[k] != want:
            problems.append(f"{k} {v[k]!r} != planned {want!r}")
    nv = raw.get("nvml") or {}
    if nv.get("available"):
        name = (nv.get("device") or {}).get("name")
        if name != v.get("device_name"):
            problems.append(f"NVML device {name!r} != torch device {v.get('device_name')!r}")
    if problems:
        raise ValueError("runtime versions differ from the planned pins: " + "; ".join(problems))
    return v


def calibration_mismatch(cal_on: dict, cal_off: dict) -> dict | None:
    """None if the two calibration records list the same conversations with the same ordered provider
    token digests and lengths; otherwise a bounded diagnostic (counts and at most ``CAL_DIAG_MAX``
    positions with 12-character digest prefixes)."""
    fields = ("conv_ids", "token_sha256", "lengths")
    a = {f: list(cal_on.get(f) or []) for f in fields}
    b = {f: list(cal_off.get(f) or []) for f in fields}
    if a == b:
        return None
    n = max(len(x) for x in (*a.values(), *b.values()))

    def at(d, f, i):
        xs = d[f]
        return xs[i] if i < len(xs) else None

    pos = [i for i in range(n) if any(at(a, f, i) != at(b, f, i) for f in fields)]
    rows = []
    for i in pos[:CAL_DIAG_MAX]:
        rows.append(
            {
                "index": i,
                "conv_id_on": at(a, "conv_ids", i),
                "conv_id_off": at(b, "conv_ids", i),
                "sha_on": (at(a, "token_sha256", i) or "")[:12] or None,
                "sha_off": (at(b, "token_sha256", i) or "")[:12] or None,
                "len_on": at(a, "lengths", i),
                "len_off": at(b, "lengths", i),
            }
        )
    return {
        "n_on": len(a["token_sha256"]),
        "n_off": len(b["token_sha256"]),
        "differing_positions": len(pos),
        "fields": [f for f in fields if a[f] != b[f]],
        "first": rows,
        "truncated": len(pos) > CAL_DIAG_MAX,
    }


def check_same_calibration(cal_on: dict, cal_off: dict) -> None:
    diag = calibration_mismatch(cal_on, cal_off)
    if diag is not None:
        raise ValueError(
            "ON and OFF calibrations differ (provider prompt tokens must be identical across conditions): "
            + json.dumps(diag, sort_keys=True)
        )


# ------------------------------------------------------------------ one condition
def run_condition(
    creq: dict,
    build: Callable[[dict, dict], tuple[object, object]],
    root: Path,
    commit: Callable[[], None] | None = None,
    nvml=None,
    clock: Callable[[], float] = time.perf_counter,
    synthetic: bool = False,
    expected: dict | None = None,
) -> dict:
    """Validate, persist the condition manifest, run the unchanged arm-A v2 protocol with this
    condition's engine, then persist and return the envelope. Failures are persisted (inner raw by
    ``run_arm``, a failed envelope here) and re-raised; there is no retry."""
    creq = validate_cache_request(creq, expected=expected)
    exp = core._trusted(expected)
    rid, cond = creq["run_id"], creq["condition"]
    write_manifest(root, creq, commit)
    base = {
        "schema": ENVELOPE_SCHEMA,
        "protocol": CACHE_PROTOCOL,
        "run_id": rid,
        "condition": cond,
        "enable_prefix_caching": creq["enable_prefix_caching"],
        "engine_kwargs": engine_kwargs(cond),
    }
    try:
        inner = core.run_arm(
            ARM,
            rid,
            creq["inner"]["conversations"],
            exp["sha256"],
            exp["unique"],
            make_engine_for(cond, build),
            inner_root(root),
            commit,
            nvml,
            clock,
            synthetic,
        )
        eff = check_effective(inner["settings"]["effective"]["enable_prefix_caching"], cond)
        env = core.to_plain_json(
            {
                **base,
                "status": "ok",
                "effective_enable_prefix_caching": eff,
                "inner_sha256": payload_sha256(inner),
                "inner": inner,
                "finished_unix": time.time(),
            }  # fmt: skip
        )
    except Exception as e:  # noqa: BLE001 - persisted, then re-raised (no retry)
        path = inner_raw_path(root, rid)
        failed = {
            **base,
            "status": "failed",
            "error": {"type": type(e).__name__, "message": str(e)[:500]},
            "inner_raw_sha256": hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None,
            "finished_unix": time.time(),
        }
        _write_once(envelope_dir(root, rid) / ENVELOPE_FILE, core.to_plain_json(failed))
        if commit is not None:
            commit()
        raise
    _write_once(envelope_dir(root, rid) / ENVELOPE_FILE, env)
    if commit is not None:
        commit()
    return env
