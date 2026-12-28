"""
Sets safe env vars before anything reads the settings, so that no test reaches
Gemini or Supabase. Settings is lru_cached and keeps the values of its first read.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# Put RAG root on sys.path before any `app.*` import.
RAG_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAG_ROOT))

# Test env: set BEFORE importing anything that builds Settings.
os.environ["GOOGLE_AI_STUDIO_API_KEY"] = "test-key"
os.environ["VECTOR_BACKEND"] = "chroma"
os.environ["RERANKER_ENABLED"] = "false"
# Pre-clear in case a real .env was loaded earlier in this process:
os.environ.pop("SUPABASE_URL", None)
os.environ.pop("SUPABASE_SERVICE_ROLE_KEY", None)
