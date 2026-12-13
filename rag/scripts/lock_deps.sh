#!/usr/bin/env bash
# Generate reproducible Python 3.11 Linux (linux/amd64) constraints files using
# the exact Docker base image (python:3.11-slim) and build prerequisites so
# production and CI pins never come from a Windows/macOS local venv or expose
# local .env files.
#
# Usage (from rag/):
#   bash scripts/lock_deps.sh
#
# Outputs (published only after both resolutions and clean installs pass):
#   rag/constraints-prod.txt
#   rag/constraints-dev.txt
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAG_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is required to resolve Linux linux/amd64 python:3.11-slim dependencies." >&2
  exit 1
fi

STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGE_DIR}"' EXIT

cp "${RAG_DIR}/requirements-prod.txt" "${STAGE_DIR}/requirements-prod.txt"
cp "${RAG_DIR}/requirements-dev.txt" "${STAGE_DIR}/requirements-dev.txt"

docker run --rm \
  --platform linux/amd64 \
  -v "${STAGE_DIR}:/work" \
  -w /work \
  python:3.11-slim \
  bash -euo pipefail -c '
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential \
      && rm -rf /var/lib/apt/lists/*

    python -m pip install --no-cache-dir --quiet pip-tools

    echo "[lock] Resolving requirements-prod.txt -> constraints-prod.txt"
    pip-compile \
      --no-header \
      --strip-extras \
      --output-file=constraints-prod.txt \
      requirements-prod.txt

    echo "[lock] Resolving requirements-dev.txt -> constraints-dev.txt"
    pip-compile \
      --no-header \
      --strip-extras \
      --output-file=constraints-dev.txt \
      requirements-dev.txt

    echo "[lock] Guardrail: ensuring torch/sentence-transformers/accelerate are absent from constraints-prod.txt"
    if grep -Eqi "^(torch|sentence-transformers|accelerate)==" constraints-prod.txt; then
      echo "Error: GPU/reranker training packages leaked into constraints-prod.txt" >&2
      exit 1
    fi

    echo "[lock] Verifying clean isolated install + pip check for production"
    python -m venv /tmp/verify-prod
    /tmp/verify-prod/bin/pip install --no-cache-dir --quiet -r requirements-prod.txt -c constraints-prod.txt
    /tmp/verify-prod/bin/pip check

    echo "[lock] Verifying clean isolated install + pip check for dev"
    python -m venv /tmp/verify-dev
    /tmp/verify-dev/bin/pip install --no-cache-dir --quiet -r requirements-dev.txt -c constraints-dev.txt
    /tmp/verify-dev/bin/pip check
  '

# Publish only after both resolutions and clean installs succeed.
cp "${STAGE_DIR}/constraints-prod.txt" "${RAG_DIR}/constraints-prod.txt"
cp "${STAGE_DIR}/constraints-dev.txt" "${RAG_DIR}/constraints-dev.txt"
echo "[lock] Published constraints-prod.txt and constraints-dev.txt"
