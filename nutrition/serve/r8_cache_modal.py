"""R8 prefix-caching study on Modal (N12): one condition, one L40S container, one fresh engine.

Never deployed and never run in N12. It would run only as an ephemeral app through
``modal run --detach``, and only with ``--execute``; without it the entrypoint stops after local
validation, before any remote call. ``modal run`` itself contacts Modal, so for a free dry run use the
local driver (``python -m eval.r8_cache_driver prepare --condition on|off``).

    python -m eval.r8_cache_driver prepare --condition on                         # local, free
    modal run --detach serve/r8_cache_modal.py --run-id <run_id> --execute         # paid; needs approval
    python -m eval.r8_cache_driver score --run-id <run_id>                         # local, free

The container persists, on the existing ``nutrition-runs`` Volume (``/runs`` inside):
``/r8-cache/envelopes/<run_id>/condition.json`` (before any engine), the inner protocol-v2 result
``/r8-cache/r8-bench/<run_id>/raw.json`` and ``/r8-cache/envelopes/<run_id>/envelope.json``, each
committed before the function returns, also on failure. If the client is lost, fetch those three
files and run ``python -m eval.r8_cache_driver recover``; never relaunch.
"""

from __future__ import annotations

from pathlib import Path

import modal

from serve.bakeoff_modal import GPU_LARGE, MODELS, VLLM_VERSION, VOLUMES, runs_vol
from serve.bakeoff_modal import image as bakeoff_image

APP_NAME = "fitcore-nutrition-r8-cache"
app = modal.App(APP_NAME)
image = bakeoff_image.add_local_python_source("eval", "serve")


@app.function(image=image, gpu=GPU_LARGE, volumes=VOLUMES, timeout=40 * 60, retries=0)
def bench_cache(cache_request: dict) -> dict:
    """Run one condition. The request is validated against the trusted constants only (no override is
    possible here) before the manifest is written and before any engine exists."""
    from serve import r8_bench_core as core
    from serve import r8_cache_core as cc

    creq = cc.validate_cache_request(cache_request)  # trusted constants only
    spec = core.ARMS[cc.ARM]
    if MODELS[spec["alias"]] != (spec["repo"], spec["revision"]) or VLLM_VERSION != core.VLLM_VERSION:
        raise RuntimeError("arm pins differ from serve/bakeoff_modal.py")
    if spec["gpu"] != GPU_LARGE:
        raise RuntimeError(f"the cache study expects {spec['gpu']}, this function runs on {GPU_LARGE}")

    def build(spec: dict, engine_kwargs: dict):
        from vllm import LLM, SamplingParams

        llm = LLM(model=spec["repo"], revision=spec["revision"], **engine_kwargs)
        return llm, SamplingParams(**core.SAMPLING)

    return cc.run_condition(creq, build, Path("/runs"), commit=runs_vol.commit)


@app.local_entrypoint()
def main(run_id: str, execute: bool = False):
    """Validates locally; with --execute, claims the local dispatch marker (refusing a second launch from
    this checkout) and calls the remote function once. Never passes test overrides."""
    from eval import r8_cache_driver

    r8_cache_driver.dispatch(run_id, bench_cache.remote, execute=execute)
