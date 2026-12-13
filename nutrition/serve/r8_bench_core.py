"""R8 hardware benchmark core: what runs inside the benchmark container, with no Modal import.

``serve/r8_bench_modal.py`` wraps ``run_arm`` in one L40S Modal function; tests drive it with a fake
engine, fake NVML, fake clock and a temporary directory (``eval/tests/test_r8_core.py``).

**Protocol v2 (N10b).** Output binding uses the provider's own prompt token ids, learned in isolation,
instead of a local re-implementation of chat preprocessing. The N10 pilot's local encoder disagreed with
vLLM and the run failed closed. One invocation runs ONE arm with ONE engine:

1. claim the run directory, then validate the workload (count and SHA-256) before any engine exists;
2. construct the engine (``engine_init_s``);
3. the **first singleton**: conversation 0 alone, timed and excluded. It also calibrates conversation 0;
4. the **calibration warm-up**: 143 isolated singleton calls (``batch_size`` 1), one per conversation
   in workload order, excluded from summaries. Each call has exactly one input in flight, and exactly
   one output must return, so its non-empty ``prompt_token_ids`` belong to that conversation.
   Conversation 0 is seen a second time and must give the same tokens;
5. **freeze**: all 143 conversations must map to 143 distinct token sequences, or the run stops;
6. exactly three measured repeats of batch sizes 1, 8, 32, 143. Every output is bound by exact
   provider tokens within its submitted batch, and input order is restored. Nothing is learned here,
   and there is no positional fallback, fuzzy matching or token stripping. Generated text and quality
   never play a part in binding.

**Prior exposures.** Before the first measured pass, conversation 0 has been submitted twice (first
singleton, warm-up) and every other conversation once (warm-up). Each measured pass adds one exposure,
so every measured pass is a repeated-prompt pass, and prefix caching (if enabled) may serve prefill.
Whether it does (cache hits) is not measured. (N10c's raw notes, written before N11, said "at least
twice"; that overstated the first measured pass.)

**Result transport (N11).** The successful payload is normalized once through strict JSON
(``to_plain_json``), then persisted, and that same object is returned. It holds only exact built-in
JSON types, so a container-only ``str`` subclass (such as a version object) cannot reach the client's
unpickler. Unknown objects are not stringified: they fail the run, which is persisted as failed.

**Timing boundary.** ``eval.r8_bench.run_pass`` reads the clock immediately before and after
``VLLMChat.__call__``. That span is the "in-process chat time". It includes ``llm.chat`` and the
adapter's binding (dictionary lookups and a SHA-256 per reply). It excludes reply validation, NVML
bookkeeping and serialization. ``provider_s`` records the span around ``llm.chat`` alone. Client wall
time is measured by the caller, outside the container.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import threading
import time
import traceback
from collections.abc import Callable, Sequence
from pathlib import Path

PROTOCOL = "r8-protocol-v2"
R8_RAW_SCHEMA = "r8-raw-v2"  # v1 (N10's failed pilot) is inspectable but never scored
LEGACY_RAW_SCHEMAS = ("r8-raw-v1",)
BENCH_DIR = "r8-bench"  # under the nutrition-runs Volume root (= /runs in the container)

# Arm pins: model alias in serve/bakeoff_modal.MODELS and the GPU. Both arms run on an L40S.
ARMS = {
    "A": {"alias": "gemma-4-e4b", "repo": "google/gemma-4-E4B-it",
          "revision": "4ecc2ba63bcac23ba4a767fc87025b1450f84c9c", "gpu": "L40S"},
    "B": {"alias": "gemma-4-e2b", "repo": "google/gemma-4-E2B-it",
          "revision": "4adf15748de9e1a0097b6274cee9c15836c41c37", "gpu": "L40S"},
}  # fmt: skip
VLLM_VERSION = "0.34.0"
# Frozen engine and decode settings: identical to serve/bakeoff_modal._generate (a test compares them).
ENGINE_KW = {
    "max_model_len": 4096,
    "gpu_memory_utilization": 0.85,
    "limit_mm_per_prompt": {"image": 0, "video": 0, "audio": 0},
    "seed": 0,
}
SAMPLING = {"temperature": 0.0, "max_tokens": 200}  # pipeline.llm.VLLM sends max_tokens=200
CHAT_TEMPLATE_KW = {"enable_thinking": False}
PLAN = {
    "protocol": PROTOCOL,
    "first_singleton_index": 0,
    "warmup": "calibration: 143 isolated singleton calls",
    "warmup_batch_size": 1,
    "batch_sizes": [1, 8, 32, 143],
    "repeats": 3,
}
WARMUP_NOTE = (
    "calibration warm-up: 143 isolated singleton calls (142 new prompts plus conversation 0, already seen "
    "by the first singleton); excluded; not a fully uncached pass"
)
TIMING_NOTE = (
    "in-process chat time around VLLMChat.__call__ (llm.chat + output binding); see module docstring"
)
MEASURED_NOTE = (
    "repeated prompts: before the first measured pass conversation 0 was submitted twice and every other "
    "conversation once, and each measured pass adds one; prefix caching, if enabled, may serve prefill; "
    "cache hits are not measured"
)
DIAG_MAX_ITEMS = 20


# ------------------------------------------------------------------ workload check
def check_workload(conversations: Sequence, expected_sha256: str, expected_n: int) -> str:
    """Count and SHA-256 over the canonical JSON of the conversation list; raises on any mismatch."""
    from eval.r8_bench import canonical_bytes

    if len(conversations) != expected_n:
        raise ValueError(f"workload has {len(conversations)} conversations, expected {expected_n}")
    got = hashlib.sha256(canonical_bytes(list(conversations))).hexdigest()
    if got != expected_sha256:
        raise ValueError(f"workload sha256 {got} != expected {expected_sha256}")
    return got


# ------------------------------------------------------------------ provider adapter
def token_digest(ids: Sequence[int]) -> str:
    """SHA-256 of the canonical JSON list of a token sequence (the persisted evidence, never the ids)."""
    return hashlib.sha256(json.dumps([int(t) for t in ids], separators=(",", ":")).encode()).hexdigest()


def first_difference(a: Sequence[int], b: Sequence[int]) -> int | None:
    """Index of the first differing token (the shorter length if one is a prefix), None if equal."""
    for i, (x, y) in enumerate(zip(a, b, strict=False)):
        if x != y:
            return i
    return None if len(a) == len(b) else min(len(a), len(b))


def _bounded(obj, depth: int = 0):
    """Diagnostics stay small: lists capped, strings truncated, no nesting beyond three levels."""
    if depth > 3:
        return "…"
    if isinstance(obj, dict):
        return {str(k)[:64]: _bounded(v, depth + 1) for k, v in list(obj.items())[:DIAG_MAX_ITEMS]}
    if isinstance(obj, list | tuple):
        return [_bounded(v, depth + 1) for v in list(obj)[:DIAG_MAX_ITEMS]]
    if isinstance(obj, str):
        return obj[:200]
    return obj


class BindingError(RuntimeError):
    """Provider outputs could not be bound one-to-one to the submitted conversations.

    ``kind`` is one of: absent-provider-ids, invalid-provider-ids, output-count, no-completion,
    calibration-batch, changed-tokens, collision, incomplete-calibration, unknown-tokens,
    duplicate-binding, foreign-conversation. ``diag`` is bounded and holds no prompt text or token ids:
    only the stage, request ids, lengths, SHA-256 digests and the first differing index where meaningful."""

    def __init__(self, kind: str, message: str, **diag):
        super().__init__(f"{kind}: {message}")
        self.kind = kind
        self.diag = _bounded({"kind": kind, **diag})


class VLLMChat:
    """``chat(batch) -> replies`` for ``eval.r8_bench.run_pass``, bound by provider prompt token ids.

    Before ``freeze()``, it is in **calibration** mode: every call carries exactly one conversation and
    must return exactly one output. That output's non-empty ``prompt_token_ids`` are recorded for the
    conversation, or must equal the earlier recording if it was already seen. A token sequence already
    held by another conversation is a collision. ``freeze()`` requires all conversations to be recorded,
    with distinct sequences. After it, every call is **bound**: each output's exact tokens must belong to
    one conversation of the submitted batch, once. Replies come back in input order and nothing new is
    learned. Every failure raises ``BindingError`` with bounded diagnostics. ``stage`` labels them.
    """

    def __init__(self, llm, sampling_params, conversations: Sequence, clock=time.perf_counter):
        from eval.r8_bench import conversation_id

        self.llm, self.params, self.clock = llm, sampling_params, clock
        self.order = [conversation_id(c) for c in conversations]
        if len(set(self.order)) != len(self.order):
            raise ValueError("the workload has duplicate conversations")
        self.known = set(self.order)
        self.tokens: dict[str, tuple[int, ...]] = {}
        self.owner: dict[tuple[int, ...], str] = {}
        self.frozen = False
        self.stage = "unset"
        self.provider_s: list[float] = []

    def _ids(self, o, i: int) -> tuple[int, ...]:
        rid = str(getattr(o, "request_id", "") or "")
        raw = getattr(o, "prompt_token_ids", None)
        if raw is None or len(raw) == 0:
            raise BindingError(
                "absent-provider-ids",
                "provider returned no prompt_token_ids",
                stage=self.stage,
                request_id=rid,
                output_index=i,
            )
        if any(isinstance(t, bool) or not isinstance(t, int) or t < 0 for t in raw):
            raise BindingError(
                "invalid-provider-ids",
                "prompt_token_ids are not non-negative ints",
                stage=self.stage,
                request_id=rid,
                output_index=i,
                length=len(raw),
            )
        return tuple(raw)

    def _record(self, cid: str, ids: tuple[int, ...], rid: str) -> None:
        old = self.tokens.get(cid)
        if old is not None:
            if old != ids:
                raise BindingError(
                    "changed-tokens",
                    "a conversation's provider tokens changed between isolated calls",
                    stage=self.stage,
                    request_id=rid,
                    conversation=self.order.index(cid),
                    expected_length=len(old),
                    observed_length=len(ids),
                    expected_sha256=token_digest(old),
                    observed_sha256=token_digest(ids),
                    first_difference=first_difference(old, ids),
                )
            return
        other = self.owner.get(ids)
        if other is not None and other != cid:
            raise BindingError(
                "collision",
                "two conversations produced identical provider tokens",
                stage=self.stage,
                request_id=rid,
                conversations=[self.order.index(other), self.order.index(cid)],
                length=len(ids),
                sha256=token_digest(ids),
            )
        self.tokens[cid] = ids
        self.owner[ids] = cid

    def freeze(self) -> None:
        missing = [i for i, c in enumerate(self.order) if c not in self.tokens]
        if missing:
            raise BindingError(
                "incomplete-calibration",
                f"{len(missing)} conversations were never calibrated",
                stage=self.stage,
                missing=len(missing),
                first_missing=missing[:5],
            )
        if len(set(self.tokens.values())) != len(self.order):
            raise BindingError("collision", "calibrated token sequences are not distinct", stage=self.stage)
        self.frozen = True

    def calibration_record(self) -> dict:
        if not self.frozen:
            raise RuntimeError("calibration is not frozen")
        return {
            "protocol": PROTOCOL,
            "conv_ids": list(self.order),
            "token_sha256": [token_digest(self.tokens[c]) for c in self.order],
            "lengths": [len(self.tokens[c]) for c in self.order],
            "distinct": len(set(self.tokens.values())),
        }

    def _reply(self, cid: str, o, ids: tuple[int, ...], i: int) -> dict:
        if not getattr(o, "outputs", None):
            raise BindingError(
                "no-completion",
                "output has no completion",
                stage=self.stage,
                request_id=str(getattr(o, "request_id", "")),
                output_index=i,
            )
        c = o.outputs[0]
        return {
            "conv_id": cid,  # from the provider's own prompt tokens, never the position
            "text": c.text,
            "finish": c.finish_reason,
            "prompt_tokens": len(ids),
            "prompt_token_sha256": token_digest(ids),
            "completion_tokens": len(c.token_ids),
            "request_id": str(getattr(o, "request_id", "")),
        }

    def __call__(self, batch: list) -> list[dict]:
        from eval.r8_bench import conversation_id

        cids = [conversation_id(c) for c in batch]
        for i, cid in enumerate(cids):
            if cid not in self.known:
                raise BindingError(
                    "foreign-conversation",
                    "batch holds a conversation outside the workload",
                    stage=self.stage,
                    batch_index=i,
                )
        if not self.frozen and len(batch) != 1:
            raise BindingError(
                "calibration-batch",
                "calibration requires exactly one input in flight",
                stage=self.stage,
                batch_size=len(batch),
            )
        if self.frozen and len(set(cids)) != len(cids):
            raise BindingError(
                "duplicate-binding", "a conversation appears twice in one batch", stage=self.stage
            )
        t0 = self.clock()
        outs = self.llm.chat(batch, self.params, chat_template_kwargs=CHAT_TEMPLATE_KW, use_tqdm=False)
        self.provider_s.append(self.clock() - t0)
        if not isinstance(outs, list | tuple) or len(outs) != len(batch):
            raise BindingError(
                "output-count",
                f"{len(batch)} prompts, {len(outs or [])} outputs",
                stage=self.stage,
                submitted=len(batch),
                returned=len(outs or []),
            )
        if not self.frozen:  # calibration: the single output belongs to the single input
            o = outs[0]
            ids = self._ids(o, 0)
            self._record(cids[0], ids, str(getattr(o, "request_id", "")))
            return [self._reply(cids[0], o, ids, 0)]
        want = {self.tokens[cid]: i for i, cid in enumerate(cids)}
        replies: list[dict | None] = [None] * len(batch)
        for k, o in enumerate(outs):
            ids = self._ids(o, k)
            i = want.get(ids)
            if i is None:
                diag = {
                    "stage": self.stage,
                    "request_id": str(getattr(o, "request_id", "")),
                    "output_index": k,
                    "observed_length": len(ids),
                    "observed_sha256": token_digest(ids),
                    "known_elsewhere": ids in self.owner,
                }
                if len(batch) == 1:  # one expected sequence: the first difference is meaningful
                    exp = self.tokens[cids[0]]
                    diag.update(
                        expected_length=len(exp),
                        expected_sha256=token_digest(exp),
                        first_difference=first_difference(exp, ids),
                    )
                raise BindingError("unknown-tokens", "output tokens match no submitted conversation", **diag)
            if replies[i] is not None:
                raise BindingError(
                    "duplicate-binding",
                    "two outputs bound to one conversation",
                    stage=self.stage,
                    batch_index=i,
                )
            replies[i] = self._reply(cids[i], o, ids, k)
        return replies  # every slot is filled: len(outs) == len(batch) and bindings are one-to-one


# ------------------------------------------------------------------ NVML sampler
class NvmlSampler:
    """Device-level memory and utilization every ``interval_s`` in a background thread.

    ``nvml`` is the ``pynvml`` module, injected for tests. If it can't be imported or initialized,
    telemetry is reported as unavailable with the reason, never as zeros. ``stop()`` is idempotent and
    always shuts NVML down; use it as a context manager so an exception still stops the thread.
    """

    def __init__(self, nvml=None, interval_s: float = 0.1, clock=time.perf_counter, device_index: int = 0):
        self.interval_s, self.clock, self.device_index = interval_s, clock, device_index
        self.samples: list[dict] = []
        self.device: dict = {}
        self.available, self.reason = False, None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._nvml = nvml
        self._inited = False

    def __enter__(self):
        self.start()
        return self

    def __exit__(self, *exc):
        self.stop()
        return False

    def start(self) -> None:
        try:
            if self._nvml is None:
                import pynvml as nvml  # noqa: PLC0415 - optional, only in the container

                self._nvml = nvml
            self._nvml.nvmlInit()
            self._inited = True
            self._handle = self._nvml.nvmlDeviceGetHandleByIndex(self.device_index)
            self.device = {
                "name": _text(self._nvml.nvmlDeviceGetName(self._handle)),
                "uuid": _text(self._nvml.nvmlDeviceGetUUID(self._handle)),
                "driver": _text(self._nvml.nvmlSystemGetDriverVersion()),
                "memory_total_bytes": int(self._nvml.nvmlDeviceGetMemoryInfo(self._handle).total),
            }
            self.available = True
        except Exception as e:  # noqa: BLE001 - telemetry is optional; record why it is missing
            self.available, self.reason = False, f"{type(e).__name__}: {e}"
            self._shutdown()
            return
        self._thread = threading.Thread(target=self._loop, name="r8-nvml", daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                mem = self._nvml.nvmlDeviceGetMemoryInfo(self._handle)
                util = self._nvml.nvmlDeviceGetUtilizationRates(self._handle)
                self.samples.append(
                    {"t": self.clock(), "mem_used_bytes": int(mem.used), "gpu_util_pct": int(util.gpu)}
                )
            except Exception as e:  # noqa: BLE001
                self.reason = f"sampling stopped: {type(e).__name__}: {e}"
                return
            self._stop.wait(self.interval_s)

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
            self._thread = None
        self._shutdown()

    def _shutdown(self) -> None:
        if self._inited:
            try:
                self._nvml.nvmlShutdown()
            finally:
                self._inited = False

    def window(self, start: float, end: float) -> dict:
        """Peak and mean of the samples taken in [start, end]; unavailable if there are none."""
        if not self.available:
            return {"available": False, "reason": self.reason}
        s = [x for x in self.samples if start <= x["t"] <= end]
        if not s:
            return {"available": False, "reason": "no samples in this window"}
        return {
            "available": True,
            "n": len(s),
            "mem_used_bytes_max": max(x["mem_used_bytes"] for x in s),
            "gpu_util_pct_mean": sum(x["gpu_util_pct"] for x in s) / len(s),
            "gpu_util_pct_max": max(x["gpu_util_pct"] for x in s),
        }

    def report(self) -> dict:
        return {"available": self.available, "reason": self.reason, "device": self.device,
                "interval_s": self.interval_s, "n_samples": len(self.samples)}  # fmt: skip


def _text(x) -> str:
    return x.decode() if isinstance(x, bytes) else str(x)


# ------------------------------------------------------------------ settings capture
def _get(obj, path: str):
    for part in path.split("."):
        obj = getattr(obj, part)
    return obj


def effective_settings(llm) -> dict:
    """Engine settings as vLLM reports them; any field it doesn't expose is marked unavailable."""
    out: dict = {
        "requested_engine_kw": ENGINE_KW,
        "sampling": SAMPLING,
        "chat_template_kwargs": CHAT_TEMPLATE_KW,
    }
    probes = {
        "enable_prefix_caching": "llm_engine.vllm_config.cache_config.enable_prefix_caching",
        "block_size": "llm_engine.vllm_config.cache_config.block_size",
        "num_gpu_blocks": "llm_engine.vllm_config.cache_config.num_gpu_blocks",
        "gpu_memory_utilization": "llm_engine.vllm_config.cache_config.gpu_memory_utilization",
        "dtype": "llm_engine.vllm_config.model_config.dtype",
        "max_model_len": "llm_engine.vllm_config.model_config.max_model_len",
        "enable_chunked_prefill": "llm_engine.vllm_config.scheduler_config.enable_chunked_prefill",
        "max_num_seqs": "llm_engine.vllm_config.scheduler_config.max_num_seqs",
        "max_num_batched_tokens": "llm_engine.vllm_config.scheduler_config.max_num_batched_tokens",
        "enforce_eager": "llm_engine.vllm_config.model_config.enforce_eager",
    }
    eff = {}
    for name, path in probes.items():
        try:
            v = _get(llm, path)
            eff[name] = v if isinstance(v, int | float | str | bool | type(None)) else str(v)
        except Exception:  # noqa: BLE001
            eff[name] = "unavailable"
    out["effective"] = eff
    return out


def versions() -> dict:
    v: dict = {}
    for mod in ("vllm", "torch", "transformers"):
        try:
            v[mod] = __import__(mod).__version__
        except Exception:  # noqa: BLE001
            v[mod] = "unavailable"
    try:
        import torch

        v["cuda"] = torch.version.cuda or "unavailable"
        v["device_name"] = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "unavailable"
    except Exception:  # noqa: BLE001
        v.setdefault("cuda", "unavailable")
        v.setdefault("device_name", "unavailable")
    return v


# ------------------------------------------------------------------ persistence
REQUEST_SCHEMA = "r8-request-v2"  # v1 requests (N10) are never dispatched again
CLAIM_FILE = "claim.json"


def _run_dir(root: Path, run_id: str) -> Path:
    if (
        not isinstance(run_id, str)
        or not run_id
        or any(ch in run_id for ch in "/\\.")
        or run_id != run_id.strip()
    ):
        raise ValueError(f"invalid run id {run_id!r}")
    return Path(root) / BENCH_DIR / run_id


def raw_path(root: Path, run_id: str) -> Path:
    return _run_dir(root, run_id) / "raw.json"


def claim_run(root: Path, run_id: str, arm: str, commit: Callable[[], None] | None = None) -> Path:
    """Claim a new run directory, then persist ``claim.json`` and commit, before any expensive work.

    ``os.mkdir`` fails if the directory exists, so within one filesystem view a run id can be claimed
    once. On a Modal Volume, that view is the container's own mount: two containers running at the same
    time see each other's directories only after a commit and reload. So this is a per-mount guard, not a
    global exactly-once lock. The local dispatch marker (``eval.r8_driver.dispatch``) prevents a second
    launch from this checkout.
    """
    d = _run_dir(root, run_id)
    d.parent.mkdir(parents=True, exist_ok=True)
    os.mkdir(d)  # FileExistsError if the id was ever claimed in this view
    with (d / CLAIM_FILE).open("x", encoding="utf-8") as fh:
        fh.write(json.dumps({"run_id": run_id, "arm": arm, "claimed_unix": time.time(), "pid": os.getpid()}))
    if commit is not None:
        commit()
    return d


def persist_raw(raw: dict, root: Path, commit: Callable[[], None] | None = None) -> Path:
    """Write ``raw`` once into the claimed run directory, atomically; never overwrite."""
    path = raw_path(root, raw["run_id"])
    if not (path.parent / CLAIM_FILE).exists():
        raise FileNotFoundError(f"{path.parent} was not claimed")
    tmp = path.with_suffix(".json.tmp")
    with tmp.open("x", encoding="utf-8") as fh:  # a stale tmp means another writer: stop
        fh.write(json.dumps(raw, indent=1, allow_nan=False))
    if path.exists():
        tmp.unlink()
        raise FileExistsError(f"{path} exists; run ids are never reused")
    os.replace(tmp, path)
    if commit is not None:
        commit()
    return path


# ------------------------------------------------------------------ validation (shared: local and remote)
def _trusted(expected: dict | None) -> dict:
    from eval.r8_bench import R8_EXPECTED

    return R8_EXPECTED if expected is None else expected


def validate_request(req: dict, run_id: str | None = None, expected: dict | None = None) -> dict:
    """A dispatchable request: schema, run id bound to its arm, the exact pinned spec and plan, and a
    workload whose declared count, actual count and recomputed SHA-256 equal the trusted constants
    (``eval.r8_bench.R8_EXPECTED``). The request's own digest is never trusted alone. ``expected``
    exists for synthetic tests; the paid entry point never passes it."""
    import hashlib

    from eval.r8_bench import canonical_bytes

    exp = _trusted(expected)
    problems = []
    if not isinstance(req, dict) or req.get("schema") != REQUEST_SCHEMA:
        raise ValueError("not an R8 request")
    rid = req.get("run_id")
    if run_id is not None and rid != run_id:
        problems.append(f"run id {rid!r} != {run_id!r}")
    _run_dir(Path("."), rid)
    arm = req.get("arm")
    if arm not in ARMS:
        problems.append(f"unknown arm {arm!r}")
    elif not rid.startswith(f"r8-{arm}-"):
        problems.append(f"run id {rid!r} is not bound to arm {arm}")
    elif req.get("spec") != ARMS[arm]:
        problems.append("spec differs from the pinned arm")
    if req.get("plan") != PLAN:
        problems.append("plan differs from the frozen plan")
    convs = req.get("conversations")
    if not isinstance(convs, list):
        problems.append("conversations missing")
    else:
        n_want = exp["unique"]
        if req.get("n") != n_want or len(convs) != n_want:
            problems.append(f"declared n={req.get('n')}, actual {len(convs)}, trusted {n_want}")
        got = hashlib.sha256(canonical_bytes(convs)).hexdigest()
        if got != exp["sha256"] or req.get("sha256") != exp["sha256"]:
            problems.append(f"workload sha256 {got[:12]} / declared {str(req.get('sha256'))[:12]} != trusted")
    if problems:
        raise ValueError("invalid R8 request: " + "; ".join(problems))
    return req


def expected_passes(n: int) -> list[tuple[str, int, bool, int]]:
    """(label, batch size, excluded, size) for the 14 passes of one run, in order."""
    out = [("first-singleton", 1, True, 1), ("warmup", PLAN["warmup_batch_size"], True, n)]
    for r in range(1, PLAN["repeats"] + 1):
        out += [(f"bs{b}-rep{r}", b, False, n) for b in PLAN["batch_sizes"]]
    return out


def _num(x, what: str) -> float:
    if isinstance(x, bool) or not isinstance(x, int | float) or not math.isfinite(x):
        raise ValueError(f"{what}: not a finite number ({x!r})")
    return float(x)


def validate_raw_identity(raw: dict, req: dict) -> None:
    """The raw result belongs to this request (any status)."""
    if not isinstance(raw, dict) or raw.get("schema") != R8_RAW_SCHEMA:
        raise ValueError("not an R8 raw result")
    if raw.get("run_id") != req["run_id"] or raw.get("arm") != req["arm"]:
        raise ValueError("raw result belongs to another run or arm")
    if raw.get("status") not in ("ok", "failed"):
        raise ValueError(f"raw status {raw.get('status')!r}")


def _check_calibration(cal, cids: list[str]) -> tuple[list[str], list[int]]:
    """The persisted calibration record: protocol, the workload's ids in order, n distinct 64-hex
    digests and n positive lengths."""
    n = len(cids)
    if not isinstance(cal, dict) or cal.get("protocol") != PROTOCOL or cal.get("conv_ids") != cids:
        raise ValueError("calibration record missing or not for this workload")
    shas, lens = cal.get("token_sha256"), cal.get("lengths")
    if not isinstance(shas, list) or not isinstance(lens, list) or len(shas) != n or len(lens) != n:
        raise ValueError("calibration record is incomplete")
    hexd = set("0123456789abcdef")
    if any(not isinstance(h, str) or len(h) != 64 or set(h) - hexd for h in shas):
        raise ValueError("calibration digests are malformed")
    if len(set(shas)) != n or cal.get("distinct") != n:
        raise ValueError("calibration digests are not distinct")
    if any(isinstance(x, bool) or not isinstance(x, int) or x < 1 for x in lens):
        raise ValueError("calibration lengths are invalid")
    return shas, lens


def inspect_raw(raw: dict) -> dict:
    """A read-only summary of any R8 raw result (protocol v1 included), for diagnosis only. It does not
    validate, and it never makes a result scoreable."""
    err = raw.get("error") or {}
    return {
        "schema": raw.get("schema"),
        "run_id": raw.get("run_id"),
        "arm": raw.get("arm"),
        "status": raw.get("status"),
        "scoreable_schema": raw.get("schema") == R8_RAW_SCHEMA,
        "legacy": raw.get("schema") in LEGACY_RAW_SCHEMAS,
        "error": {
            "type": err.get("type"),
            "message": err.get("message"),
            "diagnostics": err.get("diagnostics"),
        },
        "engine_init_s": raw.get("engine_init_s"),
        "passes": len(raw.get("passes") or []),
        "versions": raw.get("versions"),
        "device": (raw.get("nvml") or {}).get("device"),
    }


def validate_raw(raw: dict, req: dict, expected: dict | None = None) -> dict:
    """Strict checks of a successful raw result before adoption, scoring or comparison.

    Identity, pins, plan and workload equal the request and the trusted constants. The calibration
    record lists the workload's conversations in order with 143 distinct provider-token digests and
    positive lengths, and every reply of every pass carries exactly its conversation's digest and
    length. There are exactly 14 ordered passes with the expected labels, batch sizes, exclusion flags,
    call ranges (partial last batches) and reply conversation ids (the first singleton's included).
    Token totals add up. Timing is finite and ordered (engine init, then passes, calls without
    overlap), and each provider duration lies within its call."""
    from eval.r8_bench import Call, _check_timing, conversation_id

    validate_request(req, req["run_id"], expected)
    validate_raw_identity(raw, req)
    if raw["status"] != "ok":
        raise ValueError(f"run {req['run_id']} did not finish ({(raw.get('error') or {}).get('message')})")
    exp = _trusted(expected)
    if raw.get("spec") != ARMS[req["arm"]] or raw.get("plan") != PLAN:
        raise ValueError("raw pins or plan differ from the frozen ones")
    if raw.get("workload") != {"n": exp["unique"], "sha256": exp["sha256"]}:
        raise ValueError("raw workload differs from the trusted workload")
    if not isinstance(raw.get("synthetic"), bool):
        raise ValueError("raw synthetic flag missing")
    cids = [conversation_id(c) for c in req["conversations"]]
    shas, lens = _check_calibration(raw.get("calibration"), cids)
    want = expected_passes(len(cids))
    passes = raw.get("passes")
    if not isinstance(passes, list) or [p.get("label") for p in passes] != [w[0] for w in want]:
        raise ValueError(
            f"passes are not the 14 expected ones in order: {[p.get('label') for p in passes or []]}"
        )
    t0, t1 = (_num(x, "engine_init_window") for x in raw.get("engine_init_window") or [None, None])
    if t1 < t0 or abs(_num(raw.get("engine_init_s"), "engine_init_s") - (t1 - t0)) > 1e-6:
        raise ValueError("engine init timing is inconsistent")
    prev_end = t1
    for p, (label, bs, excluded, size) in zip(passes, want, strict=True):
        if p.get("batch_size") != bs or p.get("warmup") is not excluded:
            raise ValueError(f"{label}: batch size or exclusion flag differs")
        ranges = [(i, min(bs, size - i)) for i in range(0, size, bs)]
        calls = p.get("calls") or []
        if [(c.get("first"), c.get("n")) for c in calls] != ranges:
            raise ValueError(f"{label}: call ranges differ from the plan")
        replies = p.get("replies") or []
        ids = cids[:1] if label == "first-singleton" else cids
        if len(replies) != size or [r.get("conv_id") for r in replies] != ids:
            raise ValueError(f"{label}: replies are not aligned with the workload")
        for i, r in enumerate(replies):
            if not isinstance(r.get("text"), str) or not isinstance(r.get("finish"), str | type(None)):
                raise ValueError(f"{label}: reply {i} malformed")
            if r.get("prompt_token_sha256") != shas[i] or r.get("prompt_tokens") != lens[i]:
                raise ValueError(f"{label}: reply {i} token evidence differs from the calibration record")
            for k in ("prompt_tokens", "completion_tokens"):
                v = r.get(k)
                if isinstance(v, bool) or not isinstance(v, int) or v < 0:
                    raise ValueError(f"{label}: reply {i} {k} invalid")
        objs = []
        for c in calls:
            seg = replies[c["first"] : c["first"] + c["n"]]
            for k in ("prompt_tokens", "completion_tokens"):
                if c.get(k) != sum(r[k] for r in seg):
                    raise ValueError(f"{label}: call at {c['first']} {k} total differs from its replies")
            start, end = _num(c.get("start"), f"{label} start"), _num(c.get("end"), f"{label} end")
            ps = _num(c.get("provider_s"), f"{label} provider_s")
            if ps < 0 or ps > (end - start) * (1 + 1e-9) + 1e-9:
                raise ValueError(f"{label}: provider time outside its call")
            objs.append(Call(c["first"], c["n"], start, end, c["prompt_tokens"], c["completion_tokens"]))
        _check_timing(objs)
        if objs[0].start < prev_end:
            raise ValueError(f"{label}: starts before the previous pass (or engine init) ended")
        prev_end = objs[-1].end
    return raw


# ------------------------------------------------------------------ one arm
def _pass_record(p, provider_s: Sequence[float]) -> dict:
    return {
        "label": p.label,
        "batch_size": p.batch_size,
        "warmup": p.warmup,
        "calls": [
            {"first": c.first, "n": c.n, "start": c.start, "end": c.end, "prompt_tokens": c.prompt_tokens,
             "completion_tokens": c.completion_tokens, "provider_s": ps}
            for c, ps in zip(p.calls, provider_s, strict=True)
        ],
        "replies": p.replies,
    }  # fmt: skip


def run_arm(
    arm: str,
    run_id: str,
    conversations: Sequence,
    expected_sha256: str,
    expected_n: int,
    make_engine: Callable[[dict], tuple[object, object]],
    root: Path,
    commit: Callable[[], None] | None = None,
    nvml=None,
    clock: Callable[[], float] = time.perf_counter,
    synthetic: bool = False,
) -> dict:
    """Run one arm under protocol v2 and persist its raw result (also on failure). ``make_engine(spec)``
    returns ``(llm, sampling_params)``. The run directory is claimed (``claim.json``, committed) and the
    workload validated before the engine is built. Binding failures persist bounded diagnostics."""
    from eval.r8_bench import run_pass

    if arm not in ARMS:
        raise ValueError(f"unknown arm {arm!r}")
    spec = ARMS[arm]
    raw: dict = {
        "schema": R8_RAW_SCHEMA, "run_id": run_id, "arm": arm, "spec": spec, "synthetic": synthetic,
        "plan": PLAN, "notes": {"warmup": WARMUP_NOTE, "measured": MEASURED_NOTE, "timing": TIMING_NOTE},
        "status": "started", "started_unix": time.time(),
    }  # fmt: skip
    claim_run(root, run_id, arm, commit)  # persisted and committed before any expensive work
    sampler = NvmlSampler(nvml=nvml, clock=clock)
    chat = None
    try:
        raw["workload"] = {
            "n": expected_n,
            "sha256": check_workload(conversations, expected_sha256, expected_n),
        }
        with sampler:
            t0 = clock()
            llm, params = make_engine(spec)
            t1 = clock()
            raw["engine_init_s"] = t1 - t0
            raw["engine_init_window"] = [t0, t1]
            raw["settings"] = effective_settings(llm)
            raw["versions"] = versions() if not synthetic else {"synthetic": True}
            chat = VLLMChat(llm, params, conversations, clock=clock)
            passes = []
            chat.stage = "first-singleton"  # calibrates conversation 0; reported alone, excluded
            first = [conversations[PLAN["first_singleton_index"]]]
            passes.append(run_pass(first, chat, clock, 1, "first-singleton", warmup=True))
            chat.stage = "warmup"  # 143 isolated singleton calls: calibration, excluded
            passes.append(
                run_pass(conversations, chat, clock, PLAN["warmup_batch_size"], "warmup", warmup=True)
            )
            chat.stage = "freeze"
            chat.freeze()
            raw["calibration"] = chat.calibration_record()
            for r in range(1, PLAN["repeats"] + 1):
                for bs in PLAN["batch_sizes"]:
                    chat.stage = f"bs{bs}-rep{r}"
                    passes.append(run_pass(conversations, chat, clock, bs, chat.stage))
            records, k = [], 0
            for p in passes:
                records.append(_pass_record(p, chat.provider_s[k : k + len(p.calls)]))
                k += len(p.calls)
            if k != len(chat.provider_s):
                raise RuntimeError("provider timing count does not match the calls")
            raw["passes"] = records
            raw["nvml_windows"] = {
                "engine_init": sampler.window(t0, t1),
                **{
                    r["label"]: sampler.window(r["calls"][0]["start"], r["calls"][-1]["end"]) for r in records
                },
            }
        raw["nvml"] = sampler.report()
        raw["status"] = "ok"
        raw["finished_unix"] = time.time()
        payload = to_plain_json(raw)  # what is persisted is exactly what is returned
    except Exception as e:  # noqa: BLE001 - persist what happened, then re-raise (no retry)
        raw["status"] = "failed"
        raw["error"] = {
            "type": type(e).__name__,
            "message": str(e)[:500],
            "traceback": traceback.format_exc()[-4000:],
        }
        if isinstance(e, BindingError):
            raw["error"]["diagnostics"] = e.diag
        if chat is not None:
            raw["error"]["calibrated"] = len(chat.tokens)
            raw["error"]["frozen"] = chat.frozen
        raw["nvml"] = sampler.report()
        raw["finished_unix"] = time.time()
        persist_raw(_failure_payload(raw), root, commit)
        raise
    persist_raw(payload, root, commit)
    return payload


def _finite(obj):
    """Replace NaN/inf (never expected) with None so the raw file is strict JSON."""
    if isinstance(obj, float) and not math.isfinite(obj):
        return None
    if isinstance(obj, dict):
        return {k: _finite(v) for k, v in obj.items()}
    if isinstance(obj, list | tuple):
        return [_finite(v) for v in obj]
    return obj


# ------------------------------------------------------------------ result transport
PLAIN_JSON_TYPES = (dict, list, str, int, float, bool, type(None))


def to_plain_json(obj):
    """Normalize a payload once through strict JSON: encode (no ``default``, so an unknown object raises
    ``TypeError`` instead of being stringified; non-finite floats become None first) and decode again.

    The result holds only exact built-in JSON types. A ``str``/``int``/``float`` subclass from a
    container-only module (for example a version object) becomes its plain value, so the payload can be
    unpickled by a client that lacks that module, and it equals what ``persist_raw`` writes."""
    out = json.loads(json.dumps(_finite(obj), allow_nan=False))
    assert_plain_json(out)
    return out


def assert_plain_json(obj, path: str = "$") -> None:
    """Raise ``TypeError`` unless every value has an exact built-in JSON type (no subclasses) and every
    dict key is an exact ``str``."""
    if type(obj) not in PLAIN_JSON_TYPES:
        raise TypeError(f"{path}: {type(obj).__module__}.{type(obj).__qualname__} is not a plain JSON type")
    if type(obj) is dict:
        for k, v in obj.items():
            if type(k) is not str:
                raise TypeError(f"{path}: key {k!r} is not a plain str")
            assert_plain_json(v, f"{path}.{k}")
    elif type(obj) is list:
        for i, v in enumerate(obj):
            assert_plain_json(v, f"{path}[{i}]")


_FAILURE_FALLBACK_KEYS = ("schema", "run_id", "arm", "spec", "synthetic", "plan", "notes", "status",
                          "started_unix", "finished_unix")  # fmt: skip


def _failure_payload(raw: dict) -> dict:
    """The failed raw result, normalized like a successful one. If the partial result itself cannot be
    encoded, keep only the fixed identity fields and the error, and record why."""
    try:
        return to_plain_json(raw)
    except (TypeError, ValueError) as e:
        keep = {k: raw[k] for k in _FAILURE_FALLBACK_KEYS if k in raw}
        err = raw.get("error") or {}
        keep["error"] = {
            "type": str(err.get("type")),
            "message": str(err.get("message")),
            "traceback": str(err.get("traceback")),
            "serialization": f"{type(e).__name__}: {str(e)[:300]}",
        }
        return to_plain_json(keep)
