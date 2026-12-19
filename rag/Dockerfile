# Exact Python patch release and multi-arch image digest, so rebuilds are reproducible.
# Bump deliberately, together with python-version in .github/workflows/rag-ci.yml,
# then re-run scripts/lock_deps.sh (it reads this line).
FROM python:3.11.18-slim-trixie@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34

WORKDIR /app

# build-essential is required to compile chromadb
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Copy the dependency files first to leverage Docker layer caching (skip reinstall when deps are unchanged).
# constraints-prod.txt pins every transitive dependency with hashes; regenerate it with
# scripts/lock_deps.sh, never with pip freeze. pip is pinned because it enforces those hashes.
COPY requirements-prod.txt constraints-prod.txt ./
RUN pip install --no-cache-dir pip==26.3.1 \
    && pip install --no-cache-dir -r requirements-prod.txt -c constraints-prod.txt \
    && pip check

# Copy the source code (excluding what's in .dockerignore)
COPY . .

ENV PYTHONUNBUFFERED=1
ENV RERANKER_ENABLED=false
ENV VECTOR_BACKEND=supabase

EXPOSE 10000

# Render assigns the port dynamically via $PORT; locally it falls back to 8000
CMD ["sh", "-c", "uvicorn backend_api:app --host 0.0.0.0 --port ${PORT:-8000}"]
