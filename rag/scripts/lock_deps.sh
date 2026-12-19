#!/usr/bin/env bash
# Generate reproducible Python 3.11 Linux (linux/amd64) constraints files, with
# hashes, inside the Dockerfile's pinned base image, so production and CI pins
# never come from a Windows/macOS local venv or expose local .env files.
#
# uv resolves against PyPI as it stood at LOCK_CUTOFF (--exclude-newer), so the
# same cutoff always yields the same files. The dev file is resolved with the
# prod file as a constraint, so CI tests exactly the versions production installs.
#
# Usage (from rag/):
#   bash scripts/lock_deps.sh                                   # reproduce the committed files
#   LOCK_CUTOFF=2027-01-15T00:00:00Z bash scripts/lock_deps.sh  # move to a newer cutoff (must be in the past)
#
# Outputs (published only after both resolutions and clean installs pass):
#   rag/constraints-prod.txt
#   rag/constraints-dev.txt
set -euo pipefail

# Keep LOCK_CUTOFF's default equal to the --exclude-newer value in the committed files' headers.
LOCK_CUTOFF="${LOCK_CUTOFF:-2026-12-18T05:00:00Z}"
UV_VERSION="0.14.0"
# Must match the pip version pinned in the Dockerfile and .github/workflows/rag-ci.yml.
PIP_VERSION="26.3.1"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAG_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is required to resolve Linux linux/amd64 dependencies in the Dockerfile base image." >&2
  exit 1
fi

# Resolve and verify in exactly the image the Dockerfile builds from.
BASE_IMAGE="$(sed -n 's/^FROM[[:space:]]\{1,\}\([^[:space:]]\{1,\}\).*/\1/p' "${RAG_DIR}/Dockerfile" | head -n 1)"
if [[ -z "${BASE_IMAGE}" ]]; then
  echo "Error: could not read the FROM image from ${RAG_DIR}/Dockerfile" >&2
  exit 1
fi

STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGE_DIR}"' EXIT

cp "${RAG_DIR}/requirements-prod.txt" "${STAGE_DIR}/requirements-prod.txt"
cp "${RAG_DIR}/requirements-dev.txt" "${STAGE_DIR}/requirements-dev.txt"

echo "[lock] Image ${BASE_IMAGE}, cutoff ${LOCK_CUTOFF}, uv ${UV_VERSION}, pip ${PIP_VERSION}"
docker run --rm \
  --platform linux/amd64 \
  -v "${STAGE_DIR}:/work" \
  -w /work \
  -e LOCK_CUTOFF="${LOCK_CUTOFF}" \
  -e UV_VERSION="${UV_VERSION}" \
  -e PIP_VERSION="${PIP_VERSION}" \
  "${BASE_IMAGE}" \
  bash -euo pipefail -c '
    if [ "$(date -u -d "${LOCK_CUTOFF}" +%s)" -gt "$(date -u +%s)" ]; then
      echo "Error: LOCK_CUTOFF ${LOCK_CUTOFF} is in the future; the result would not be reproducible yet." >&2
      exit 1
    fi

    apt-get update && apt-get install -y --no-install-recommends \
      build-essential \
      && rm -rf /var/lib/apt/lists/*

    python -m pip install --no-cache-dir --quiet "uv==${UV_VERSION}"
    TARGET_PYTHON="$(python -c "import platform; print(platform.python_version())")"
    COMMON=(
      --python-version "${TARGET_PYTHON}"
      --python-platform x86_64-manylinux_2_28
      --index-url https://pypi.org/simple
      --no-config
      --strip-extras
      --exclude-newer "${LOCK_CUTOFF}"
      --generate-hashes
    )

    echo "[lock] Resolving requirements-prod.txt -> constraints-prod.txt (Python ${TARGET_PYTHON})"
    uv pip compile requirements-prod.txt "${COMMON[@]}" -o constraints-prod.txt --quiet

    echo "[lock] Resolving requirements-dev.txt -> constraints-dev.txt (constrained by constraints-prod.txt)"
    uv pip compile requirements-dev.txt "${COMMON[@]}" -c constraints-prod.txt -o constraints-dev.txt --quiet

    echo "[lock] Guardrail: ensuring torch/sentence-transformers/accelerate are absent from constraints-prod.txt"
    if grep -Eqi "^(torch|sentence-transformers|accelerate)==" constraints-prod.txt; then
      echo "Error: GPU/reranker training packages leaked into constraints-prod.txt" >&2
      exit 1
    fi

    echo "[lock] Guardrail: ensuring constraints-dev.txt carries every constraints-prod.txt pin"
    missing="$(comm -23 \
      <(grep -E "^[A-Za-z0-9]" constraints-prod.txt | cut -d" " -f1 | sort) \
      <(grep -E "^[A-Za-z0-9]" constraints-dev.txt | cut -d" " -f1 | sort))"
    if [ -n "${missing}" ]; then
      echo "Error: constraints-dev.txt lacks these production pins:" >&2
      echo "${missing}" >&2
      exit 1
    fi

    echo "[lock] Verifying clean isolated install + pip check for production"
    python -m venv /tmp/verify-prod
    /tmp/verify-prod/bin/python -m pip install --no-cache-dir --quiet "pip==${PIP_VERSION}"
    /tmp/verify-prod/bin/pip install --no-cache-dir --quiet -r requirements-prod.txt -c constraints-prod.txt
    /tmp/verify-prod/bin/pip check

    echo "[lock] Verifying clean isolated install + pip check for dev"
    python -m venv /tmp/verify-dev
    /tmp/verify-dev/bin/python -m pip install --no-cache-dir --quiet "pip==${PIP_VERSION}"
    /tmp/verify-dev/bin/pip install --no-cache-dir --quiet -r requirements-dev.txt -c constraints-dev.txt
    /tmp/verify-dev/bin/pip check
  '

# Publish only after both resolutions and clean installs succeed.
cp "${STAGE_DIR}/constraints-prod.txt" "${RAG_DIR}/constraints-prod.txt"
cp "${STAGE_DIR}/constraints-dev.txt" "${RAG_DIR}/constraints-dev.txt"
echo "[lock] Published constraints-prod.txt and constraints-dev.txt"
