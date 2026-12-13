"""R8 A/B inference benchmark on Modal: one arm, one L40S container, one engine per invocation.

Never deployed: it runs only as an ephemeral app through ``modal run --detach``, and only with
``--execute``. Without it the entrypoint stops before any remote call. Note that ``modal run`` itself
contacts Modal, so for a free dry run use the local driver, ``python -m eval.r8_driver prepare``.

    python -m eval.r8_driver prepare --arm A                                   # local, free
    modal run --detach serve/r8_bench_modal.py --run-id <run_id> --execute     # paid: one L40S container
    python -m eval.r8_driver score --run-id <run_id>                           # local, free

The container writes its raw result to the existing ``nutrition-runs`` Volume at
``/r8-bench/<run_id>/raw.json`` (``/runs/...`` inside the container) before returning, also on failure.
If the detached client is lost, recover it without another inference:
``modal volume get nutrition-runs /r8-bench/<run_id>/raw.json <file>``, then
``python -m eval.r8_driver recover --run-id <run_id> --raw <file>``.
"""

from __future__ import annotations

from pathlib import Path

import modal

from serve.bakeoff_modal import GPU_LARGE, MODELS, VLLM_VERSION, VOLUMES, runs_vol
from serve.bakeoff_modal import image as bakeoff_image

APP_NAME = "fitcore-nutrition-r8-bench"
app = modal.App(APP_NAME)
# The bakeoff image (pinned vLLM, HF cache env) plus the local R8 code; .py files only.
image = bakeoff_image.add_local_python_source("eval", "serve")


@app.function(image=image, gpu=GPU_LARGE, volumes=VOLUMES, timeout=40 * 60, retries=0)
def bench(request: dict) -> dict:
    """Run one arm on the L40S and persist the raw result on the Volume (see serve/r8_bench_core.py).

    The request is validated against the trusted constants (no override is possible here) before the
    run directory is claimed and before any engine exists."""
    from eval.r8_bench import R8_EXPECTED
    from serve import r8_bench_core as core

    core.validate_request(request)  # trusted constants only
    spec = core.ARMS[request["arm"]]
    if MODELS[spec["alias"]] != (spec["repo"], spec["revision"]) or VLLM_VERSION != core.VLLM_VERSION:
        raise RuntimeError("arm pins differ from serve/bakeoff_modal.py")
    if spec["gpu"] != GPU_LARGE:
        raise RuntimeError(f"arm {request['arm']} expects {spec['gpu']}, this function runs on {GPU_LARGE}")

    def make_engine(spec: dict):
        from vllm import LLM, SamplingParams

        llm = LLM(model=spec["repo"], revision=spec["revision"], **core.ENGINE_KW)
        return llm, SamplingParams(**core.SAMPLING)  # binding learns provider tokens (protocol v2)

    return core.run_arm(
        request["arm"],
        request["run_id"],
        request["conversations"],
        R8_EXPECTED["sha256"],
        R8_EXPECTED["unique"],
        make_engine,
        Path("/runs"),
        commit=runs_vol.commit,
    )


@app.local_entrypoint()
def main(run_id: str, execute: bool = False):
    """Validates the request locally; with --execute, claims the local dispatch marker (refusing a second
    launch from this checkout) and calls the remote function once. Never passes test overrides."""
    from eval import r8_driver

    r8_driver.dispatch(run_id, bench.remote, execute=execute)
