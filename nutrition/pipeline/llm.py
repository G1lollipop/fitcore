"""Batch chat clients for the pipeline's model steps, with a reply cache under eval/cache/.

``Gemini`` calls Google AI Studio one conversation at a time (temperature 0, JSON output).
``VLLM`` sends a whole batch to the Phase 2 vLLM app on Modal (serve/bakeoff_modal.py), greedy.
Both cache each reply by a hash of the full conversation, so re-runs and resumed runs are free.
"""

from __future__ import annotations

import hashlib
import json
import sys
import time
from pathlib import Path

import httpx

CACHE_DIR = Path(__file__).resolve().parents[1] / "eval" / "cache"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


def _key(conv: list[dict]) -> str:
    return hashlib.sha256(json.dumps(conv, sort_keys=True).encode()).hexdigest()[:20]


class Cached:
    name = "base"

    def __init__(self, model: str):
        self.model = model
        CACHE_DIR.mkdir(exist_ok=True)
        self.path = CACHE_DIR / f"pipeline__{self.name}__{model.replace(':', '-').replace('/', '_')}.jsonl"
        self.cache: dict[str, dict] = {}
        if self.path.exists():
            for line in self.path.read_text(encoding="utf-8").splitlines():
                row = json.loads(line)
                self.cache[row["key"]] = row
        self.stats = {"cached": 0, "called": 0, "failed": 0}
        self.batch_info: list[dict] = []

    def _store(self, conv: list[dict], reply: dict) -> None:
        row = {"key": _key(conv), **reply}
        self.cache[row["key"]] = row
        with self.path.open("a", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    def batch(self, convs: list[list[dict]]) -> list[str | None]:
        """Reply text per conversation (None where the provider failed; a re-run retries it)."""
        todo = [c for c in {_key(c): c for c in convs if _key(c) not in self.cache}.values()]
        self.stats["cached"] += len(convs) - len(todo)
        if todo:
            self._fill(todo)
        return [self.cache.get(_key(c), {}).get("text") for c in convs]

    def _fill(self, convs: list[list[dict]]) -> None:
        raise NotImplementedError


class Gemini(Cached):
    name = "gemini"

    def __init__(self, model: str, api_key: str, sleep_s: float = 0.4):
        super().__init__(model)
        self.client = httpx.Client(timeout=60.0, headers={"x-goog-api-key": api_key})
        self.sleep_s = sleep_s

    def _fill(self, convs):
        for conv in convs:
            system = "\n".join(m["content"] for m in conv if m["role"] == "system")
            contents = [
                {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
                for m in conv
                if m["role"] != "system"
            ]
            payload = {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": contents,
                "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
            }
            for attempt in range(3):
                t0 = time.perf_counter()
                try:
                    resp = self.client.post(GEMINI_URL.format(model=self.model), json=payload)
                except httpx.TimeoutException:
                    resp = None
                if resp is not None and resp.status_code == 200:
                    data = resp.json()
                    parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
                    self._store(
                        conv,
                        {
                            "text": "".join(p.get("text", "") for p in parts),
                            "latency_ms": round(1000 * (time.perf_counter() - t0)),
                        },
                    )
                    self.stats["called"] += 1
                    break
                code = resp.status_code if resp is not None else "timeout"
                print(f"  gemini {code} (attempt {attempt + 1})", file=sys.stderr)
                if resp is not None and resp.status_code == 429 and "PerDay" in resp.text:
                    self.stats["failed"] += 1
                    return  # daily quota: stop, a later run resumes from the cache
                if resp is not None and resp.status_code not in (429, 500, 502, 503, 504):
                    raise RuntimeError(f"Gemini HTTP {resp.status_code}: {resp.text[:300]}")
                time.sleep(5 * (attempt + 1))
            else:
                self.stats["failed"] += 1
            time.sleep(self.sleep_s)


class VLLM(Cached):
    name = "vllm"

    def _fill(self, convs):
        import modal

        from serve.bakeoff_modal import function_name

        generate = modal.Function.from_name("fitcore-nutrition-bakeoff", function_name(self.model))
        t0 = time.perf_counter()
        out = generate.remote(self.model, convs, max_tokens=200)
        info = {k: v for k, v in out.items() if k != "replies"}
        info.update(n=len(convs), wall_s=round(time.perf_counter() - t0, 1))
        self.batch_info.append(info)
        share = round(1000 * out["generate_s"] / len(convs))
        for conv, reply in zip(convs, out["replies"], strict=True):
            self._store(conv, {"text": reply["text"], "latency_ms": share, "finish": reply["finish"]})
        self.stats["called"] += len(convs)
