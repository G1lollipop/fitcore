"""Line-oriented fastembed worker for the isolated P6 embedding virtualenv."""

from __future__ import annotations

import contextlib
import json
import math
import os
import sys

EMBED_MODEL = "BAAI/bge-small-en-v1.5"
EMBEDDING_DIMENSION = 384
FASTEMBED_CACHE_DIR = "/opt/fastembed-cache"


def main() -> None:
    # The model cache is baked during image build. Never try to fetch it at request time.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["FASTEMBED_CACHE_PATH"] = FASTEMBED_CACHE_DIR

    from fastembed import TextEmbedding

    with contextlib.redirect_stdout(sys.stderr):
        embedder = TextEmbedding(EMBED_MODEL, cache_dir=FASTEMBED_CACHE_DIR)

    for line in sys.stdin:
        response: list[float] | dict[str, bool]
        try:
            query = json.loads(line)
            if not isinstance(query, str):
                raise ValueError
            with contextlib.redirect_stdout(sys.stderr):
                raw = next(iter(embedder.query_embed([query])))
            response = [float(value) for value in raw]
            if len(response) != EMBEDDING_DIMENSION or not all(math.isfinite(value) for value in response):
                raise ValueError
        except Exception:
            response = {"error": True}
        sys.stdout.write(json.dumps(response, allow_nan=False, separators=(",", ":")) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
