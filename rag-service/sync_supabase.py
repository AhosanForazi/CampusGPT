#!/usr/bin/env python3
"""
CampusGPT — Resumable, Rate-Limit-Aware Supabase + pgvector Synchronization

Synchronizes all NSTU knowledge chunks from local ChromaDB and document metadata
from local SQLite into Supabase PostgreSQL + pgvector (`nstu_chunks` & `documents`).

Features:
  - Explicit absolute-path root `.env` loading and strict validation (never logs secrets)
  - Idempotent, resumable chunk sync (fetches existing IDs in paginated batches and skips them)
  - Intelligent Gemini Free-Tier rate-limit handling (TPM sliding-window pacing + RetryInfo/Retry-After parser + exponential backoff with jitter)
  - Fault-tolerant Supabase PostgREST upserts with proper 4xx/5xx error handling
  - Idempotent document metadata sync preserving existing/user-uploaded records
  - Independent post-sync data integrity verification & vector RPC validation

Usage:
  .venv\\Scripts\\python.exe -u rag-service/sync_supabase.py
"""
import os
import re
import sys
import time
import random
import sqlite3
import logging
from collections import deque
from pathlib import Path
from typing import List, Dict, Any, Optional, Set, Tuple

import requests
from dotenv import load_dotenv
from google import genai
from google.genai import types

# Ensure root `.env` is explicitly loaded via its absolute path before importing app modules
ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = (ROOT_DIR / ".env").resolve()
load_dotenv(dotenv_path=ENV_PATH, override=True)

sys.path.insert(0, str(ROOT_DIR / "rag-service"))

from app.core.config import get_absolute_path  # noqa: E402
from app.services.vectorstore import vector_store  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("sync-supabase")

EXPECTED_EMBEDDING_DIM = 768
NON_RETRYABLE_STATUS_CODES = {400, 401, 403, 404, 422}


class SyncConfigError(RuntimeError):
    """Raised when required environment variables or configuration are missing/invalid."""


class PermanentAPIError(RuntimeError):
    """Raised on non-retryable 4xx errors (auth, schema, invalid payload)."""


class QuotaExhaustedError(RuntimeError):
    """Raised when retries are exhausted due to persistent API quota limits."""


def load_sync_config() -> Dict[str, Any]:
    """Loads and validates environment configuration without exposing any secret values."""
    if not ENV_PATH.exists():
        raise SyncConfigError(f"Root .env file not found at: {ENV_PATH}")

    load_dotenv(dotenv_path=ENV_PATH, override=True)

    required_vars = [
        "SUPABASE_URL",
        "SUPABASE_SERVICE_ROLE_KEY",
        "GEMINI_API_KEY",
        "GEMINI_EMBEDDING_MODEL",
        "SQLITE_DB_PATH",
    ]
    missing = [k for k in required_vars if not os.getenv(k, "").strip()]
    if missing:
        raise SyncConfigError(f"Missing required environment variable(s) in .env: {', '.join(missing)}")

    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    if not supabase_url.startswith(("https://", "http://")):
        raise SyncConfigError("SUPABASE_URL must be a valid http(s) URL.")

    batch_size = max(1, int(os.getenv("GEMINI_EMBEDDING_BATCH_SIZE", "5")))
    max_retries = max(1, int(os.getenv("GEMINI_EMBEDDING_MAX_RETRIES", "8")))
    min_interval = max(0.0, float(os.getenv("GEMINI_EMBEDDING_MIN_INTERVAL_SECONDS", "2")))
    max_retry_delay = max(5.0, float(os.getenv("GEMINI_EMBEDDING_MAX_RETRY_DELAY_SECONDS", "120")))
    target_tpm = max(1000, int(os.getenv("GEMINI_EMBEDDING_TARGET_TPM", "24000")))
    upload_batch_size = max(1, int(os.getenv("SUPABASE_UPLOAD_BATCH_SIZE", "25")))

    return {
        "supabase_url": supabase_url,
        "supabase_key": os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip(),
        "gemini_key": os.getenv("GEMINI_API_KEY", "").strip(),
        "embed_model": os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001").strip(),
        "sqlite_db_path": get_absolute_path(os.getenv("SQLITE_DB_PATH", "./data/database/campusgpt.db")),
        "batch_size": batch_size,
        "max_retries": max_retries,
        "min_interval": min_interval,
        "max_retry_delay": max_retry_delay,
        "target_tpm": target_tpm,
        "upload_batch_size": upload_batch_size,
    }


def estimate_tokens(texts: List[str]) -> int:
    """
    Calibrated token estimate for mixed English + Bengali (UTF-8) text.
    Empirically verified against Gemini `count_tokens` for NSTU Bengali+English text:
    ~4.0 UTF-8 bytes per token (~3.5 chars per token for English).
    """
    total = 0
    for text in texts:
        chars = len(text)
        utf8_bytes = len(text.encode("utf-8"))
        est = max(int(chars / 3.5), int(utf8_bytes / 4.0), 1)
        total += est
    return total


def is_rate_limit_error(exc: Exception) -> bool:
    """Detects HTTP 429 / RESOURCE_EXHAUSTED errors from google-genai or requests."""
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code == 429:
        return True
    msg = str(exc).upper()
    return "429" in msg or "RESOURCE_EXHAUSTED" in msg or "RATE_LIMIT" in msg or "QUOTA" in msg


def is_non_retryable_gemini_error(exc: Exception) -> bool:
    """Returns True for permanent client/auth/config errors that should not be retried."""
    if is_rate_limit_error(exc):
        return False
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(code, int) and code in NON_RETRYABLE_STATUS_CODES:
        return True
    msg = str(exc).upper()
    permanent_markers = (
        "API_KEY_INVALID",
        "INVALID_ARGUMENT",
        "PERMISSION_DENIED",
        "UNAUTHENTICATED",
        "NOT_FOUND",
        "400 BAD_REQUEST",
        "401 UNAUTHORIZED",
        "403 FORBIDDEN",
        "404 NOT_FOUND",
    )
    return any(m in msg for m in permanent_markers)


def parse_retry_delay_seconds(exc: Exception) -> Optional[float]:
    """
    Extracts server-requested retry delay (seconds) from Gemini exceptions or HTTP headers.
    Supports:
      - HTTP Retry-After header (numeric seconds)
      - JSON RetryInfo: 'retryDelay': '42s', '72000s', or '42.5s'
      - Message text: 'Please retry in 41.234s', 'retry in 41s', or 'retry in 20 hours'
    """
    # 1. Check response headers if attached
    resp = getattr(exc, "response", None)
    if resp is not None and hasattr(resp, "headers"):
        retry_after = resp.headers.get("Retry-After") or resp.headers.get("retry-after")
        if retry_after:
            try:
                return max(0.0, float(retry_after))
            except ValueError:
                pass

    # 2. Check structured details or string representation
    raw = f"{getattr(exc, 'details', '')} {str(exc)}"

    # Pattern A: 'retryDelay': '42s' or "retryDelay": "72000s"
    m_json = re.search(r"retryDelay['\"]?\s*[:=]\s*['\"]?(\d+(?:\.\d+)?)s", raw, flags=re.IGNORECASE)
    if m_json:
        return float(m_json.group(1))

    # Pattern B: "Please retry in 41.89423s" or "retry in 41s"
    m_msg = re.search(r"retry\s+in\s+(\d+(?:\.\d+)?)\s*s\b", raw, flags=re.IGNORECASE)
    if m_msg:
        return float(m_msg.group(1))

    # Pattern C: "retry in 20 hours" / "20h"
    m_hours = re.search(r"retry(?:\s+delay)?(?:\s+in)?\s*(?:approximately|approx\.?|about|~)?\s*(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b", raw, flags=re.IGNORECASE)
    if m_hours:
        return float(m_hours.group(1)) * 3600.0

    # Pattern D: "retry in 15m" / "15 minutes"
    m_mins = re.search(r"retry(?:\s+delay)?(?:\s+in)?\s*(?:approximately|approx\.?|about|~)?\s*(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b", raw, flags=re.IGNORECASE)
    if m_mins:
        return float(m_mins.group(1)) * 60.0

    return None


def is_daily_quota_error(exc: Exception) -> bool:
    """
    Detects daily (RPD) / long-window quota exhaustion as opposed to short per-minute (TPM/RPM) limits.
    Recognizes `embed_content_free_tier_requests`, `PerDay`/`RequestsPerDay` markers, and
    server retry delays >= 300s (e.g. 20h / 72000s).
    """
    msg = f"{getattr(exc, 'details', '')} {str(exc)}"
    if ("PerDay" in msg or "RequestsPerDay" in msg) and "PerMinute" not in msg:
        return True
    parsed_delay = parse_retry_delay_seconds(exc)
    if "embed_content_free_tier_requests" in msg and (parsed_delay is None or parsed_delay >= 300.0):
        return True
    if parsed_delay is not None and parsed_delay >= 300.0:
        return True
    return False


class TokenRateLimiter:
    """Sliding 60-second TPM + minimum-interval pacer to stay under Gemini Free-Tier quotas."""

    def __init__(self, target_tpm: int = 24000, min_interval: float = 2.0):
        self.target_tpm = target_tpm
        self.min_interval = min_interval
        self.history: deque[Tuple[float, int]] = deque()
        self.last_request_at: float = 0.0

    def _prune(self, now: float):
        cutoff = now - 60.0
        while self.history and self.history[0][0] < cutoff:
            self.history.popleft()

    def current_window_tokens(self, now: Optional[float] = None) -> int:
        t = now if now is not None else time.monotonic()
        self._prune(t)
        return sum(tok for _, tok in self.history)

    def wait_if_needed(self, estimated_tokens: int):
        while True:
            now = time.monotonic()
            self._prune(now)

            # Enforce minimum spacing between requests
            since_last = now - self.last_request_at
            if self.last_request_at > 0 and since_last < self.min_interval:
                sleep_for = self.min_interval - since_last
                time.sleep(sleep_for)
                continue

            # Enforce 60s token budget
            used = sum(tok for _, tok in self.history)
            if used + estimated_tokens > self.target_tpm and self.history:
                oldest_ts = self.history[0][0]
                wait_for = max(0.5, (oldest_ts + 60.5) - now)
                print(
                    f"[INFO] TPM pacer: {used} + {estimated_tokens} > {self.target_tpm} TPM. "
                    f"Pacing for {wait_for:.1f}s...",
                    flush=True,
                )
                time.sleep(wait_for)
                continue

            break

    def record_usage(self, tokens: int):
        now = time.monotonic()
        self.last_request_at = now
        self.history.append((now, tokens))

    def record_cooldown(self, delay_seconds: float):
        """Updates last_request_at and clears expired window state after a 429 cooldown."""
        now = time.monotonic()
        self.last_request_at = now
        self._prune(now)


def supabase_request_with_retry(
    method: str,
    url: str,
    headers: Dict[str, str],
    json_body: Any = None,
    timeout: int = 45,
    max_retries: int = 5,
) -> requests.Response:
    """Executes a Supabase REST request with clean error classification and transient retries."""
    for attempt in range(max_retries):
        try:
            resp = requests.request(method, url, headers=headers, json=json_body, timeout=timeout)

            if resp.status_code in (200, 201, 204, 206):
                return resp

            if resp.status_code in (400, 401, 403, 404, 409):
                raise PermanentAPIError(
                    f"Supabase HTTP {resp.status_code} ({method} {url}): {resp.text[:300]}"
                )

            if resp.status_code == 429 or 500 <= resp.status_code < 600:
                retry_after = resp.headers.get("Retry-After")
                delay = float(retry_after) if retry_after and retry_after.isdigit() else min(30.0, (2 ** attempt) + random.uniform(0.2, 1.0))
                if attempt + 1 >= max_retries:
                    raise RuntimeError(f"Supabase HTTP {resp.status_code} after {max_retries} attempts: {resp.text[:300]}")
                logger.warning(f"Supabase transient HTTP {resp.status_code}; retrying in {delay:.1f}s...")
                time.sleep(delay)
                continue

            raise PermanentAPIError(f"Unexpected Supabase HTTP {resp.status_code}: {resp.text[:300]}")

        except (requests.ConnectionError, requests.Timeout) as net_err:
            if attempt + 1 >= max_retries:
                raise RuntimeError(f"Supabase network failure after {max_retries} attempts: {net_err}") from net_err
            delay = min(30.0, (2 ** attempt) + random.uniform(0.2, 1.0))
            logger.warning(f"Supabase network error ({type(net_err).__name__}); retrying in {delay:.1f}s...")
            time.sleep(delay)

    raise RuntimeError("Supabase request failed unexpectedly.")


def fetch_existing_chunk_ids(supabase_url: str, supabase_key: str, page_size: int = 1000) -> Set[str]:
    """Fetches all already-synchronized chunk IDs from Supabase `nstu_chunks` via pagination."""
    existing_ids: Set[str] = set()
    offset = 0
    base_headers = {
        "apikey": supabase_key,
        "Authorization": f"Bearer {supabase_key}",
    }

    while True:
        headers = {**base_headers, "Range": f"{offset}-{offset + page_size - 1}"}
        resp = supabase_request_with_retry(
            "GET",
            f"{supabase_url}/rest/v1/nstu_chunks?select=id&order=id.asc",
            headers=headers,
        )
        rows = resp.json()
        if not rows:
            break
        for row in rows:
            if "id" in row:
                existing_ids.add(row["id"])
        if len(rows) < page_size:
            break
        offset += page_size

    return existing_ids


def fetch_existing_documents(supabase_url: str, supabase_key: str, page_size: int = 1000) -> Dict[str, Dict[str, Any]]:
    """Fetches existing document metadata rows from Supabase `documents` to ensure idempotent diffing."""
    docs_map: Dict[str, Dict[str, Any]] = {}
    offset = 0
    base_headers = {
        "apikey": supabase_key,
        "Authorization": f"Bearer {supabase_key}",
    }

    while True:
        headers = {**base_headers, "Range": f"{offset}-{offset + page_size - 1}"}
        resp = supabase_request_with_retry(
            "GET",
            f"{supabase_url}/rest/v1/documents?select=id,name,file_path,file_size,page_count,chunks_count,status,error_message,source_type,source_url,category&order=id.asc",
            headers=headers,
        )
        rows = resp.json()
        if not rows:
            break
        for r in rows:
            docs_map[r["id"]] = r
        if len(rows) < page_size:
            break
        offset += page_size

    return docs_map


def sync_documents_idempotent(
    sqlite_db_path: Path,
    supabase_url: str,
    supabase_key: str,
    upload_batch_size: int = 50,
) -> Tuple[int, int]:
    """
    Idempotently synchronizes local NSTU document records from SQLite to Supabase `documents`.
    Preserves existing unchanged records and never deletes user-uploaded Supabase documents.
    Returns (local_doc_count, upserted_doc_count).
    """
    if not sqlite_db_path.exists():
        logger.warning(f"Local SQLite database not found at {sqlite_db_path}; skipping document sync.")
        return 0, 0

    conn = sqlite3.connect(str(sqlite_db_path))
    conn.row_factory = sqlite3.Row
    rows = conn.execute("SELECT * FROM documents WHERE is_demo = 0 AND id NOT LIKE 'demo-%'").fetchall()
    conn.close()

    existing_docs = fetch_existing_documents(supabase_url, supabase_key)
    to_upsert: List[Dict[str, Any]] = []

    for r in rows:
        candidate = {
            "id": r["id"],
            "name": r["name"],
            "file_path": r["file_path"],
            "file_size": int(r["file_size"] or 0),
            "page_count": int(r["page_count"] or 1),
            "chunks_count": int(r["chunks_count"] or 0),
            "status": r["status"] or "completed",
            "error_message": r["error_message"],
            "upload_date": r["upload_date"],
            "is_demo": 0,
            "source_type": r["source_type"] or "webpage",
            "source_url": r["source_url"],
            "category": r["category"],
        }

        prev = existing_docs.get(candidate["id"])
        if prev is not None:
            unchanged = (
                prev.get("name") == candidate["name"]
                and prev.get("file_path") == candidate["file_path"]
                and int(prev.get("file_size") or 0) == candidate["file_size"]
                and int(prev.get("page_count") or 1) == candidate["page_count"]
                and int(prev.get("chunks_count") or 0) == candidate["chunks_count"]
                and prev.get("status") == candidate["status"]
                and prev.get("error_message") == candidate["error_message"]
                and prev.get("source_type") == candidate["source_type"]
                and prev.get("source_url") == candidate["source_url"]
                and prev.get("category") == candidate["category"]
            )
            if unchanged:
                continue

        to_upsert.append(candidate)

    if to_upsert:
        upsert_headers = {
            "apikey": supabase_key,
            "Authorization": f"Bearer {supabase_key}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal",
        }
        for start in range(0, len(to_upsert), upload_batch_size):
            batch = to_upsert[start:start + upload_batch_size]
            supabase_request_with_retry(
                "POST",
                f"{supabase_url}/rest/v1/documents?on_conflict=id",
                headers=upsert_headers,
                json_body=batch,
            )

    return len(rows), len(to_upsert)


def embed_with_rate_limit(
    client: genai.Client,
    embed_model: str,
    texts: List[str],
    rate_limiter: TokenRateLimiter,
    max_retries: int = 8,
    max_retry_delay: float = 120.0,
) -> List[List[float]]:
    """
    Generates 768-dimensional embeddings using Gemini API with:
      - Sliding-window TPM pacing before sending
      - Exact retryDelay parsing on 429 RESOURCE_EXHAUSTED
      - Exponential backoff with jitter fallback
      - Immediate failure on permanent 4xx errors
    """
    est_tokens = estimate_tokens(texts)

    for attempt in range(max_retries + 1):
        rate_limiter.wait_if_needed(est_tokens)
        req_start = time.monotonic()
        try:
            res = client.models.embed_content(
                model=embed_model,
                contents=texts,
                config=types.EmbedContentConfig(output_dimensionality=EXPECTED_EMBEDDING_DIM),
            )
            vectors = [list(e.values) for e in res.embeddings]
            if len(vectors) != len(texts):
                raise ValueError(f"Embedding count mismatch: expected {len(texts)}, got {len(vectors)}")
            for idx, vec in enumerate(vectors):
                if not vec or len(vec) != EXPECTED_EMBEDDING_DIM:
                    raise ValueError(
                        f"Invalid embedding dimension at batch index {idx}: "
                        f"expected {EXPECTED_EMBEDDING_DIM}, got {len(vec) if vec else 0}"
                    )
            rate_limiter.record_usage(est_tokens)
            latency_ms = round((time.monotonic() - req_start) * 1000, 1)
            logger.info(
                f"[GeminiSyncEmbedding] model={embed_model} items={len(texts)} dim={EXPECTED_EMBEDDING_DIM} "
                f"est_tokens={est_tokens} latency_ms={latency_ms}"
            )
            return vectors

        except ValueError:
            raise
        except Exception as exc:
            if is_non_retryable_gemini_error(exc):
                raise PermanentAPIError(f"Non-retryable Gemini API error: {exc}") from exc

            if not is_rate_limit_error(exc) and attempt >= max_retries:
                raise

            if is_daily_quota_error(exc):
                raise QuotaExhaustedError(
                    f"Gemini daily embedding quota exhausted. Progress has been saved; resume later. Detail: {exc}"
                ) from exc

            if attempt >= max_retries:
                raise QuotaExhaustedError(
                    f"Exceeded max retries ({max_retries}) due to Gemini rate limiting. Last error: {exc}"
                ) from exc

            parsed_delay = parse_retry_delay_seconds(exc)
            if parsed_delay is not None:
                # Add small safety margin so bucket window finishes resetting
                wait_seconds = min(max_retry_delay, parsed_delay + 2.0)
                print(
                    f"[INFO] Gemini quota reached (attempt {attempt + 1}/{max_retries}). "
                    f"Waiting {wait_seconds:.1f}s per server retry delay...",
                    flush=True,
                )
            else:
                base = min(max_retry_delay, (2 ** (attempt + 2)))
                jitter = random.uniform(0.5, 3.0)
                wait_seconds = min(max_retry_delay, base + jitter)
                print(
                    f"[INFO] Gemini transient/rate-limit error (attempt {attempt + 1}/{max_retries}). "
                    f"Backing off for {wait_seconds:.1f}s...",
                    flush=True,
                )

            time.sleep(wait_seconds)
            rate_limiter.record_cooldown(wait_seconds)

    raise QuotaExhaustedError("Unexpected termination of embedding retry loop.")


def build_chunk_payloads(
    batch_ids: List[str],
    batch_texts: List[str],
    batch_metas: List[Dict[str, Any]],
    embeddings: List[List[float]],
) -> List[Dict[str, Any]]:
    """Constructs Supabase `nstu_chunks` payload rows with validated 768-dim vectors."""
    rows: List[Dict[str, Any]] = []
    for idx, cid in enumerate(batch_ids):
        vec = embeddings[idx]
        if len(vec) != EXPECTED_EMBEDDING_DIM:
            raise ValueError(f"Chunk {cid} has invalid embedding dimension {len(vec)}")
        m = batch_metas[idx] or {}
        vec_str = "[" + ",".join(f"{float(v):.6f}" for v in vec) + "]"
        rows.append({
            "id": cid,
            "document_id": str(m.get("document_id") or "unknown"),
            "document_name": str(m.get("document_name") or "NSTU Document"),
            "chunk_index": int(m.get("chunk_index", 0)),
            "page_number": int(m.get("page_number", 1)),
            "source_type": str(m.get("source_type") or "webpage"),
            "source_url": m.get("source_url") or None,
            "category": m.get("category") or None,
            "content": batch_texts[idx],
            "embedding": vec_str,
        })
    return rows


def upsert_chunks_batch(
    supabase_url: str,
    supabase_key: str,
    rows_to_upsert: List[Dict[str, Any]],
    upload_batch_size: int = 25,
) -> int:
    """Upserts embedded chunks into Supabase `nstu_chunks` with conflict key `id`."""
    headers = {
        "apikey": supabase_key,
        "Authorization": f"Bearer {supabase_key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal",
    }
    uploaded = 0
    for start in range(0, len(rows_to_upsert), upload_batch_size):
        sub = rows_to_upsert[start:start + upload_batch_size]
        supabase_request_with_retry(
            "POST",
            f"{supabase_url}/rest/v1/nstu_chunks?on_conflict=id",
            headers=headers,
            json_body=sub,
            timeout=60,
        )
        uploaded += len(sub)
    return uploaded


def verify_supabase_sync(
    supabase_url: str,
    supabase_key: str,
    local_chunk_ids: List[str],
    local_doc_ids: Set[str],
    client: Optional[genai.Client] = None,
    embed_model: str = "gemini-embedding-001",
    test_rpc_vector: Optional[List[float]] = None,
) -> Dict[str, Any]:
    """
    Independently verifies synchronized data integrity in Supabase:
      - Exact chunk count and missing chunk IDs
      - Duplicate IDs check
      - Null embeddings check
      - Vector dimensionality == 768
      - Document metadata completeness
      - Vector search RPC (`match_nstu_chunks`) availability
    """
    base_headers = {
        "apikey": supabase_key,
        "Authorization": f"Bearer {supabase_key}",
    }

    # 1. Fetch all chunk IDs via pagination and detect missing/duplicate IDs
    remote_ids_list: List[str] = []
    offset = 0
    page_size = 1000
    while True:
        resp = supabase_request_with_retry(
            "GET",
            f"{supabase_url}/rest/v1/nstu_chunks?select=id&order=id.asc",
            headers={**base_headers, "Range": f"{offset}-{offset + page_size - 1}"},
        )
        rows = resp.json()
        if not rows:
            break
        remote_ids_list.extend(r["id"] for r in rows if "id" in r)
        if len(rows) < page_size:
            break
        offset += page_size

    remote_id_set = set(remote_ids_list)
    duplicate_chunks = len(remote_ids_list) - len(remote_id_set)
    missing_chunks = len([cid for cid in local_chunk_ids if cid not in remote_id_set])

    # 2. Check for null embeddings
    null_resp = supabase_request_with_retry(
        "GET",
        f"{supabase_url}/rest/v1/nstu_chunks?select=id&embedding=is.null&limit=1",
        headers={**base_headers, "Prefer": "count=exact"},
    )
    null_range = null_resp.headers.get("content-range", "*/0")
    null_count = int(null_range.split("/")[-1]) if "/" in null_range and null_range.split("/")[-1].isdigit() else len(null_resp.json())

    # 3. Verify dimensionality of stored embeddings (sample rows)
    dim_resp = supabase_request_with_retry(
        "GET",
        f"{supabase_url}/rest/v1/nstu_chunks?select=id,embedding&limit=5",
        headers=base_headers,
    )
    sample_rows = dim_resp.json()
    invalid_dim_count = 0
    detected_dim = 0
    first_stored_vec: Optional[List[float]] = None
    for sr in sample_rows:
        emb = sr.get("embedding")
        if isinstance(emb, str):
            import json
            vec = json.loads(emb)
        elif isinstance(emb, list):
            vec = emb
        else:
            vec = []
        detected_dim = len(vec)
        if first_stored_vec is None and detected_dim == EXPECTED_EMBEDDING_DIM:
            first_stored_vec = vec
        if detected_dim != EXPECTED_EMBEDDING_DIM:
            invalid_dim_count += 1

    # 4. Verify documents integrity
    remote_docs = fetch_existing_documents(supabase_url, supabase_key)
    missing_docs = len([did for did in local_doc_ids if did not in remote_docs])

    # 5. Verify match_nstu_chunks RPC availability
    query_vec = test_rpc_vector
    if query_vec is None and client is not None:
        try:
            r_emb = client.models.embed_content(
                model=embed_model,
                contents="Noakhali Science and Technology University",
                config=types.EmbedContentConfig(output_dimensionality=EXPECTED_EMBEDDING_DIM),
            )
            query_vec = list(r_emb.embeddings[0].values)
        except Exception:
            query_vec = first_stored_vec or [0.01] * EXPECTED_EMBEDDING_DIM
    elif query_vec is None:
        query_vec = first_stored_vec or [0.01] * EXPECTED_EMBEDDING_DIM

    rpc_resp = supabase_request_with_retry(
        "POST",
        f"{supabase_url}/rest/v1/rpc/match_nstu_chunks",
        headers={**base_headers, "Content-Type": "application/json"},
        json_body={
            "query_embedding": query_vec,
            "match_threshold": 0.1,
            "match_count": 3,
        },
    )
    rpc_results = rpc_resp.json()
    rpc_ok = isinstance(rpc_results, list) and len(rpc_results) > 0

    passed = (
        missing_chunks == 0
        and duplicate_chunks == 0
        and null_count == 0
        and invalid_dim_count == 0
        and detected_dim == EXPECTED_EMBEDDING_DIM
        and missing_docs == 0
        and rpc_ok
    )

    return {
        "passed": passed,
        "local_chunks": len(local_chunk_ids),
        "supabase_chunks": len(remote_ids_list),
        "missing_chunks": missing_chunks,
        "duplicate_chunks": duplicate_chunks,
        "invalid_embeddings": null_count + invalid_dim_count,
        "embedding_dimensions": detected_dim,
        "local_documents": len(local_doc_ids),
        "supabase_documents": len(remote_docs),
        "missing_documents": missing_docs,
        "rpc_available": rpc_ok,
        "rpc_sample_hits": len(rpc_results) if isinstance(rpc_results, list) else 0,
    }


def main():
    print("=" * 50, flush=True)
    print("CAMPUSGPT SUPABASE RAG SYNCHRONIZATION", flush=True)
    print("=" * 50, flush=True)

    # [1/6] Loading & validating environment configuration
    print("\n[1/6] Loading environment configuration...", flush=True)
    try:
        cfg = load_sync_config()
    except SyncConfigError as exc:
        print(f"[ERROR] {exc}", flush=True)
        sys.exit(1)
    print(
        f"[OK] Environment configuration loaded (model={cfg['embed_model']}, "
        f"batch_size={cfg['batch_size']}, target_tpm={cfg['target_tpm']}).",
        flush=True,
    )

    # [2/6] Loading local ChromaDB
    print("\n[2/6] Loading local ChromaDB...", flush=True)
    data = vector_store.collection.get(include=["documents", "metadatas"])
    ids: List[str] = data["ids"]
    docs: List[str] = data["documents"]
    metas: List[Dict[str, Any]] = data["metadatas"]
    total_local = len(ids)

    if total_local == 0:
        print("[ERROR] Local ChromaDB is empty! Run rag-service/ingest_nstu.py first.", flush=True)
        sys.exit(1)
    print(f"[OK] Total local chunks: {total_local}", flush=True)

    # [3/6] Checking existing Supabase records for resume
    print("\n[3/6] Checking existing Supabase records...", flush=True)
    existing_ids = fetch_existing_chunk_ids(cfg["supabase_url"], cfg["supabase_key"])
    missing_indices = [i for i, cid in enumerate(ids) if cid not in existing_ids]
    already_synced = total_local - len(missing_indices)
    print(f"[OK] Existing chunks in Supabase: {len(existing_ids)} (matched locally: {already_synced})", flush=True)
    print(f"[INFO] Remaining chunks to synchronize: {len(missing_indices)}", flush=True)

    # [4/6] Synchronizing document metadata idempotently
    print("\n[4/6] Synchronizing document metadata...", flush=True)
    local_doc_count, docs_upserted = sync_documents_idempotent(
        cfg["sqlite_db_path"],
        cfg["supabase_url"],
        cfg["supabase_key"],
        upload_batch_size=max(50, cfg["upload_batch_size"]),
    )
    print(f"[OK] Local documents: {local_doc_count} (new/updated upserted: {docs_upserted})", flush=True)

    # Load local doc IDs for final verification
    local_doc_ids: Set[str] = set()
    if cfg["sqlite_db_path"].exists():
        conn = sqlite3.connect(str(cfg["sqlite_db_path"]))
        local_doc_ids = {
            row[0]
            for row in conn.execute("SELECT id FROM documents WHERE is_demo = 0 AND id NOT LIKE 'demo-%'").fetchall()
        }
        conn.close()

    # [5/6] Generating embeddings and uploading remaining chunks
    print("\n[5/6] Generating embeddings and uploading chunks...", flush=True)
    client = genai.Client(api_key=cfg["gemini_key"])
    rate_limiter = TokenRateLimiter(
        target_tpm=cfg["target_tpm"],
        min_interval=cfg["min_interval"],
    )

    last_sample_vec: Optional[List[float]] = None
    completed_count = already_synced
    last_logged_count = already_synced

    if not missing_indices:
        print("[OK] All chunks are already synchronized in Supabase. Skipping embedding phase.", flush=True)
    else:
        batch_size = cfg["batch_size"]
        try:
            for start in range(0, len(missing_indices), batch_size):
                idx_slice = missing_indices[start:start + batch_size]
                batch_ids = [ids[i] for i in idx_slice]
                batch_texts = [docs[i] for i in idx_slice]
                batch_metas = [metas[i] for i in idx_slice]

                embeddings = embed_with_rate_limit(
                    client=client,
                    embed_model=cfg["embed_model"],
                    texts=batch_texts,
                    rate_limiter=rate_limiter,
                    max_retries=cfg["max_retries"],
                    max_retry_delay=cfg["max_retry_delay"],
                )
                last_sample_vec = embeddings[0]

                rows_to_upsert = build_chunk_payloads(batch_ids, batch_texts, batch_metas, embeddings)
                uploaded = upsert_chunks_batch(
                    cfg["supabase_url"],
                    cfg["supabase_key"],
                    rows_to_upsert,
                    upload_batch_size=cfg["upload_batch_size"],
                )
                completed_count += uploaded

                if completed_count - last_logged_count >= 50 or start + batch_size >= len(missing_indices):
                    print(f"Progress: {completed_count}/{total_local}", flush=True)
                    last_logged_count = completed_count

        except KeyboardInterrupt:
            print(
                f"\n[WARN] Synchronization interrupted by user at {completed_count}/{total_local}. "
                "Previously uploaded chunks are safely preserved. Re-run `npm run sync:supabase` to resume.",
                flush=True,
            )
            sys.exit(130)
        except (QuotaExhaustedError, PermanentAPIError) as exc:
            print(f"\n[ERROR] {exc}", flush=True)
            print(
                f"[INFO] Progress preserved ({completed_count}/{total_local}). "
                "Re-run `npm run sync:supabase` to resume from missing chunks.",
                flush=True,
            )
            sys.exit(1)

    # [6/6] Final independent verification
    print("\n[6/6] Final verification...", flush=True)
    report = verify_supabase_sync(
        supabase_url=cfg["supabase_url"],
        supabase_key=cfg["supabase_key"],
        local_chunk_ids=ids,
        local_doc_ids=local_doc_ids,
        client=client,
        embed_model=cfg["embed_model"],
        test_rpc_vector=last_sample_vec,
    )

    print("\n" + "=" * 50, flush=True)
    print("SYNCHRONIZATION COMPLETED" if report["passed"] else "SYNCHRONIZATION VERIFICATION FAILED", flush=True)
    print("=" * 50, flush=True)
    print(f"\nTotal local chunks: {report['local_chunks']}", flush=True)
    print(f"Total Supabase chunks: {report['supabase_chunks']}", flush=True)
    print(f"Missing chunks: {report['missing_chunks']}", flush=True)
    print(f"Duplicate chunks: {report['duplicate_chunks']}", flush=True)
    print(f"Invalid embeddings: {report['invalid_embeddings']}", flush=True)
    print(f"Documents synchronized: {report['supabase_documents']} (local: {report['local_documents']})", flush=True)
    print(f"Embedding dimensions: {report['embedding_dimensions']}", flush=True)
    print(f"Vector RPC available: {report['rpc_available']} (hits: {report['rpc_sample_hits']})", flush=True)
    print(f"\nSTATUS: {'SUCCESS' if report['passed'] else 'FAILED'}", flush=True)
    print("=" * 50, flush=True)

    if not report["passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
