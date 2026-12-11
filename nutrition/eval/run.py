"""Run a backend over an eval set and write scoreable predictions (with a resumable cache).

    python -m eval.run --backend v1 --candidates dev
    python -m eval.run --backend gemini --model gemini-3.5-flash-lite --set dev --limit 20

Backends:
  v1      the production Modal endpoint (Qwen2.5-3B fine-tune). It returns totals only and
          cannot answer "unknown". Its generation config samples (temperature 0.7, see
          MODEL_CARD.md), so it is run once per phrase and that is reported.
  vllm    an untuned open model (--model qwen3.5-0.8b | qwen3.5-2b | qwen3.5-4b | gemma-4-e2b),
          greedy, few-shot prompt common/fewshot.py (p1-fs4), run as ONE offline vLLM batch on
          Modal (serve/bakeoff_modal.py). Per-phrase latency is the batch time / n, not a
          served-latency number.
  gemini  Google AI Studio, native generateContent, temperature 0, JSON output, the shared
          prompt in common/prompt.py. The key is read from GOOGLE_AI_STUDIO_API_KEY (env, or
          web/.env.local) and never printed. Note that the free daily quota is per project
          and model, and production uses gemini-3.5-flash-lite first.

Every raw reply is cached under eval/cache/ (gitignored), keyed by backend, model, prompt
version and phrase, so re-runs cost nothing and an interrupted run resumes. Provider
failures (429, 503, timeouts) are not cached and not written as predictions; the run
reports them, and a re-run retries them. Predictions go to eval/results/predictions/.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import httpx
from pydantic import ValidationError

from common.prompt import SYSTEM_PROMPT, user_message
from common.schema import PROMPT_VERSION, SCHEMA_VERSION, Prediction
from eval.score import load_items

EVAL_DIR = Path(__file__).resolve().parent
REPO_ROOT = EVAL_DIR.parents[1]
CACHE_DIR = EVAL_DIR / "cache"
OUT_DIR = EVAL_DIR / "results" / "predictions"

V1_URL = os.environ.get(
    "NUTRITION_PARSE_API_URL", "https://g1lollipop--fitcore-nutrition-api-analyze-meal.modal.run"
)
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
RETRYABLE = {429, 500, 502, 503, 504}


class ProviderError(RuntimeError):
    """The provider didn't answer (quota, overload, timeout): not the model's mistake."""


# ---------------------------------------------------------------- backends
class Backend:
    name = "base"
    model = "-"
    prompt_version = "-"

    def call(self, phrase: str) -> dict:
        """Return the raw reply as JSON-serializable data. Raise ProviderError on outages."""
        raise NotImplementedError

    def parse(self, raw: dict) -> dict:
        """Turn a raw reply into a prediction row (without id)."""
        raise NotImplementedError


class V1Backend(Backend):
    name = "v1"
    model = "qwen2.5-3b-nutrition-final"

    def __init__(self, timeout: float = 90.0):
        self.client = httpx.Client(timeout=timeout)

    def call(self, phrase: str) -> dict:
        try:
            resp = self.client.post(V1_URL, json={"meal": phrase})
        except httpx.TimeoutException as exc:
            raise ProviderError(f"timeout: {exc}") from exc
        if resp.status_code in RETRYABLE:
            raise ProviderError(f"HTTP {resp.status_code}")
        return {"http_status": resp.status_code, "body": resp.text}

    def parse(self, raw: dict) -> dict:
        try:
            body = json.loads(raw["body"])
            vals = {
                k: float(body[src])
                for k, src in (
                    ("kcal", "calories"),
                    ("protein", "protein"),
                    ("carbs", "carbs"),
                    ("fat", "fat"),
                )
            }
        except (KeyError, TypeError, ValueError):
            return {"valid": False, "error": f"unparseable v1 reply (HTTP {raw.get('http_status')})"}
        if raw["http_status"] != 200 or any(v < 0 for v in vals.values()):
            return {"valid": False, "error": f"HTTP {raw['http_status']}"}
        return {"valid": True, "status": "ok", **vals}


class GeminiBackend(Backend):
    name = "gemini"
    prompt_version = PROMPT_VERSION

    def __init__(self, model: str, api_key: str, timeout: float = 60.0):
        self.model = model
        self.client = httpx.Client(timeout=timeout, headers={"x-goog-api-key": api_key})

    def call(self, phrase: str) -> dict:
        payload = {
            "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
            "contents": [{"role": "user", "parts": [{"text": user_message(phrase)}]}],
            "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
        }
        try:
            resp = self.client.post(GEMINI_URL.format(model=self.model), json=payload)
        except httpx.TimeoutException as exc:
            raise ProviderError(f"timeout: {exc}") from exc
        if resp.status_code in RETRYABLE:
            raise ProviderError(f"HTTP {resp.status_code}: {resp.text[:200]}")
        if resp.status_code != 200:
            raise RuntimeError(f"Gemini HTTP {resp.status_code}: {resp.text[:300]}")
        data = resp.json()
        parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
        return {
            "text": "".join(p.get("text", "") for p in parts),
            "finish": (data.get("candidates") or [{}])[0].get("finishReason"),
            "usage": data.get("usageMetadata"),
        }

    def parse(self, raw: dict) -> dict:
        return parse_prediction_text(raw.get("text", ""))


class VLLMBatchBackend(Backend):
    """Open model on Modal; answers all uncached phrases in one batch.

    ``--model qwen3.5-4b`` etc. is an untuned model with the few-shot prompt (p1-fs4);
    ``--model run:<run_name>`` is a fine-tuned run with the plain prompt it was trained on (p1)."""

    name = "vllm"

    def __init__(self, model: str):
        from common.fewshot import FEWSHOT_VERSION

        self.model = model
        self.finetuned = model.startswith("run:")
        self.prompt_version = PROMPT_VERSION if self.finetuned else FEWSHOT_VERSION
        self.batch_info: dict = {}

    def call_batch(self, phrases: list[str]) -> list[dict]:
        import modal

        from common.fewshot import messages

        def plain(phrase: str) -> list[dict]:
            return [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": user_message(phrase)},
            ]

        build = plain if self.finetuned else messages
        generate = modal.Function.from_name("fitcore-nutrition-bakeoff", "generate")
        out = generate.remote(self.model, [build(p) for p in phrases])
        self.batch_info = {k: v for k, v in out.items() if k != "replies"}
        return out["replies"]

    def parse(self, raw: dict) -> dict:
        return parse_prediction_text(raw.get("text", ""))


def parse_prediction_text(text: str) -> dict:
    """Validate a model's JSON reply against the v2 schema and reduce it to totals."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        cleaned = cleaned[cleaned.find("{") :] if "{" in cleaned else cleaned
    try:
        pred = Prediction.model_validate_json(cleaned)
    except ValidationError as exc:
        return {"valid": False, "error": f"schema: {exc.errors()[0]['msg'] if exc.errors() else exc}"}
    row = {"valid": True, "status": pred.status, "items": [i.model_dump() for i in pred.items]}
    if pred.status == "ok":
        row.update(pred.totals())
    return row


# ---------------------------------------------------------------- cache and run
def _cache_path(backend: Backend) -> Path:
    safe = f"{backend.name}__{backend.model.replace(':', '-')}__{backend.prompt_version}".replace("/", "_")
    return CACHE_DIR / f"{safe}.jsonl"


def _key(phrase: str) -> str:
    return hashlib.sha256(phrase.encode("utf-8")).hexdigest()[:16]


def load_cache(path: Path) -> dict[str, dict]:
    if not path.exists():
        return {}
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            out[row["key"]] = row
    return out


def run(
    backend: Backend, items: list[dict], *, max_calls: int | None, sleep_s: float, retries: int = 2
) -> tuple[list[dict], dict]:
    cache_path = _cache_path(backend)
    cache = load_cache(cache_path)
    CACHE_DIR.mkdir(exist_ok=True)
    preds, stats = [], {"cached": 0, "called": 0, "provider_failures": 0, "skipped_by_limit": 0}
    if hasattr(backend, "call_batch"):
        _fill_cache_in_one_batch(backend, items, cache, cache_path, max_calls, stats)
    with cache_path.open("a", encoding="utf-8", newline="\n") as cache_fh:
        for item in items:
            key = _key(item["phrase"])
            hit = cache.get(key)
            if hit is None:
                if max_calls is not None and stats["called"] >= max_calls:
                    stats["skipped_by_limit"] += 1
                    continue
                hit = _call_with_retries(backend, item["phrase"], retries, stats)
                stats["called"] += 1
                if hit is None:
                    continue
                hit["key"] = key
                cache_fh.write(json.dumps(hit, ensure_ascii=False) + "\n")
                cache_fh.flush()
                cache[key] = hit
                time.sleep(sleep_s)
            else:
                stats["cached"] += 1
            row = backend.parse(hit["raw"])
            preds.append(
                {"id": item["id"], **row, "latency_ms": hit["latency_ms"], "recorded_at": hit["recorded_at"]}
            )
    stats["cached"] -= stats.get("batch", {}).get("n", 0)  # batch replies were counted as cache hits
    return preds, stats


def _fill_cache_in_one_batch(backend, items, cache, cache_path, max_calls, stats) -> None:
    todo = list(dict.fromkeys(i["phrase"] for i in items if _key(i["phrase"]) not in cache))
    if max_calls is not None:
        todo = todo[:max_calls]
    if not todo:
        return
    start = time.perf_counter()
    replies = backend.call_batch(todo)
    elapsed = time.perf_counter() - start
    gen_s = backend.batch_info.get("generate_s", elapsed)
    now = datetime.now(UTC).isoformat(timespec="seconds")
    with cache_path.open("a", encoding="utf-8", newline="\n") as fh:
        for phrase, raw in zip(todo, replies, strict=True):
            hit = {
                "phrase": phrase,
                "raw": raw,
                "latency_ms": round(1000 * gen_s / len(todo)),  # batch share, not served latency
                "recorded_at": now,
                "key": _key(phrase),
                "batch": backend.batch_info,
            }
            fh.write(json.dumps(hit, ensure_ascii=False) + "\n")
            cache[_key(phrase)] = hit
    stats["called"] += len(todo)
    stats["batch"] = {**backend.batch_info, "wall_s": round(elapsed, 1), "n": len(todo)}


def _call_with_retries(backend: Backend, phrase: str, retries: int, stats: dict) -> dict | None:
    for attempt in range(retries + 1):
        start = time.perf_counter()
        try:
            raw = backend.call(phrase)
        except ProviderError as exc:
            stats["provider_failures"] += 1
            print(f"  provider failure ({attempt + 1}/{retries + 1}) on {phrase!r}: {exc}", file=sys.stderr)
            if "429" in str(exc) and "PerDay" in str(exc):
                return None  # daily quota: retrying today is pointless
            time.sleep(5 * (attempt + 1))
            continue
        return {
            "phrase": phrase,
            "raw": raw,
            "latency_ms": round((time.perf_counter() - start) * 1000),
            "recorded_at": datetime.now(UTC).isoformat(timespec="seconds"),
        }
    return None


def read_env_key(name: str) -> str | None:
    if os.environ.get(name):
        return os.environ[name]
    env_file = REPO_ROOT / "web" / ".env.local"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith(f"{name}="):
                return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


def make_backend(name: str, model: str | None) -> Backend:
    if name == "v1":
        return V1Backend()
    if name == "vllm":
        if not model:
            raise SystemExit("--model is required for vllm (see serve/bakeoff_modal.py MODELS)")
        return VLLMBatchBackend(model)
    if name == "gemini":
        key = read_env_key("GOOGLE_AI_STUDIO_API_KEY") or read_env_key("GEMINI_API_KEY")
        if not key:
            raise SystemExit("set GOOGLE_AI_STUDIO_API_KEY (env or web/.env.local)")
        return GeminiBackend(model or "gemini-3.5-flash-lite", key)
    raise SystemExit(f"unknown backend {name}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--backend", required=True, choices=["v1", "gemini", "vllm"])
    parser.add_argument("--model")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--set", choices=["dev", "test", "v2-test"])
    group.add_argument("--candidates", choices=["dev", "test"])
    parser.add_argument("--limit", type=int, help="only the first N items (smoke runs)")
    parser.add_argument("--max-calls", type=int, help="stop calling the API after N new calls")
    parser.add_argument("--sleep", type=float, default=0.5, help="seconds between new calls")
    args = parser.parse_args()

    split = args.set or args.candidates
    items = load_items(split, candidates=bool(args.candidates))[: args.limit]
    backend = make_backend(args.backend, args.model)
    preds, stats = run(backend, items, max_calls=args.max_calls, sleep_s=args.sleep)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    tag = "candidates-" if args.candidates else ""
    out = OUT_DIR / f"{backend.name}__{backend.model.replace(':', '-')}__{tag}{split}.jsonl"
    meta = {
        "backend": backend.name,
        "model": backend.model,
        "prompt_version": backend.prompt_version,
        "schema_version": SCHEMA_VERSION,
        "set": f"{tag}{split}",
        "n_items": len(items),
        "n_predictions": len(preds),
        **stats,
    }
    with out.open("w", encoding="utf-8", newline="\n") as fh:
        for p in preds:
            fh.write(json.dumps(p, ensure_ascii=False) + "\n")
    out.with_suffix(".meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    missing = len(items) - len(preds)
    print(json.dumps(meta))
    if missing:
        print(f"{missing} items have no prediction yet; re-run to retry them.", file=sys.stderr)
    print(f"wrote {out.relative_to(EVAL_DIR.parent)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
