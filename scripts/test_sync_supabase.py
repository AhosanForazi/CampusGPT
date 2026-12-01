#!/usr/bin/env python3
"""
Pre-Sync Verification Suite for `rag-service/sync_supabase.py`.

Tests:
  1. Python syntax check (`py_compile`)
  2. Explicit `.env` loading and validation (never prints secrets)
  3. Local ChromaDB connection and chunk count
  4. Supabase authentication and schema verification
  5. 429 RESOURCE_EXHAUSTED retry-delay parsing and non-retryable 4xx fail-fast (mocked, zero quota used)
  6. Resumable ID detection against existing Supabase records (mocked + live read)
  7. Idempotent document sync diffing
  8. 768-dimension vector payload validation
  9. Small 1-item Gemini embedding generation test (768d)
"""
import py_compile
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "rag-service"))

import sync_supabase as ss  # noqa: E402


class MockRateLimitError(Exception):
    def __init__(self, msg, code=429, details=None, headers=None):
        super().__init__(msg)
        self.code = code
        self.details = details
        if headers:
            self.response = MagicMock(headers=headers)


class TestSyncSupabase(unittest.TestCase):
    def test_01_syntax_compile(self):
        py_compile.compile(str(ROOT_DIR / "rag-service" / "sync_supabase.py"), doraise=True)
        py_compile.compile(str(ROOT_DIR / "rag-service" / "app" / "core" / "config.py"), doraise=True)

    def test_02_env_loading_no_secrets(self):
        cfg = ss.load_sync_config()
        self.assertTrue(cfg["supabase_url"].startswith("https://"))
        self.assertTrue(len(cfg["supabase_key"]) > 10)
        self.assertTrue(len(cfg["gemini_key"]) > 10)
        self.assertEqual(cfg["embed_model"], "gemini-embedding-001")
        self.assertTrue(cfg["sqlite_db_path"].exists())

    def test_03_local_chromadb_connection(self):
        data = ss.vector_store.collection.get(include=[])
        self.assertEqual(len(data["ids"]), 2334)

    def test_04_supabase_auth_and_schema(self):
        cfg = ss.load_sync_config()
        headers = {"apikey": cfg["supabase_key"], "Authorization": f"Bearer {cfg['supabase_key']}"}
        for table in ("nstu_chunks", "documents", "conversations", "messages"):
            r = ss.supabase_request_with_retry("GET", f"{cfg['supabase_url']}/rest/v1/{table}?select=id&limit=1", headers=headers)
            self.assertIn(r.status_code, (200, 206))

    def test_05_retry_delay_parsing(self):
        e1 = MockRateLimitError("429 RESOURCE_EXHAUSTED. Please retry in 41.25s.")
        self.assertAlmostEqual(ss.parse_retry_delay_seconds(e1), 41.25, places=2)

        e2 = MockRateLimitError("429 RESOURCE_EXHAUSTED", details={"retryDelay": "28s"})
        self.assertAlmostEqual(ss.parse_retry_delay_seconds(e2), 28.0, places=2)

        e3 = MockRateLimitError("Rate limited", headers={"Retry-After": "17"})
        self.assertAlmostEqual(ss.parse_retry_delay_seconds(e3), 17.0, places=2)

    def test_06_429_retry_and_permanent_error_failfast(self):
        limiter = ss.TokenRateLimiter(target_tpm=30000, min_interval=0.0)
        fake_client = MagicMock()

        # First call throws 429 with retryDelay: 0.05s, second succeeds with 768d vector
        good_emb = MagicMock(values=[0.1] * 768)
        fake_client.models.embed_content.side_effect = [
            MockRateLimitError("429 RESOURCE_EXHAUSTED Please retry in 0.05s", code=429),
            MagicMock(embeddings=[good_emb]),
        ]

        with patch("sync_supabase.time.sleep", return_value=None) as mocked_sleep:
            vecs = ss.embed_with_rate_limit(
                client=fake_client,
                embed_model="gemini-embedding-001",
                texts=["Test chunk"],
                rate_limiter=limiter,
                max_retries=3,
                max_retry_delay=10.0,
            )
            self.assertEqual(len(vecs), 1)
            self.assertEqual(len(vecs[0]), 768)
            self.assertTrue(mocked_sleep.called)

        # Permanent 403 must NOT retry
        fake_client_auth = MagicMock()
        fake_client_auth.models.embed_content.side_effect = MockRateLimitError("403 PERMISSION_DENIED", code=403)
        with self.assertRaises(ss.PermanentAPIError):
            ss.embed_with_rate_limit(
                client=fake_client_auth,
                embed_model="gemini-embedding-001",
                texts=["Test chunk"],
                rate_limiter=limiter,
                max_retries=5,
            )
        self.assertEqual(fake_client_auth.models.embed_content.call_count, 1)

        # Daily RPD quota must fail fast without sleeping
        fake_client_rpd = MagicMock()
        fake_client_rpd.models.embed_content.side_effect = MockRateLimitError(
            "429 RESOURCE_EXHAUSTED EmbedContentRequestsPerDayPerProjectPerModel-FreeTier retryDelay: 78095s",
            code=429,
        )
        with patch("sync_supabase.time.sleep", return_value=None) as rpd_sleep:
            with self.assertRaises(ss.QuotaExhaustedError):
                ss.embed_with_rate_limit(
                    client=fake_client_rpd,
                    embed_model="gemini-embedding-001",
                    texts=["Test chunk"],
                    rate_limiter=limiter,
                    max_retries=5,
                )
            self.assertEqual(fake_client_rpd.models.embed_content.call_count, 1)
            self.assertFalse(rpd_sleep.called)

    def test_07_resume_and_idempotency(self):
        cfg = ss.load_sync_config()
        existing = ss.fetch_existing_chunk_ids(cfg["supabase_url"], cfg["supabase_key"])
        self.assertGreaterEqual(len(existing), 50)
        local_ids = ss.vector_store.collection.get(include=[])["ids"]
        remaining = [cid for cid in local_ids if cid not in existing]
        self.assertEqual(len(existing) + len(remaining), len(local_ids))

        # Verify existing 478 docs require 0 redundant upserts
        local_count, upserted = ss.sync_documents_idempotent(
            cfg["sqlite_db_path"], cfg["supabase_url"], cfg["supabase_key"]
        )
        self.assertEqual(local_count, 478)
        self.assertEqual(upserted, 0)

    def test_08_dimension_validation(self):
        with self.assertRaises(ValueError):
            ss.build_chunk_payloads(["id1"], ["text"], [{}], [[0.1] * 384])

        ok = ss.build_chunk_payloads(["id1"], ["text"], [{"document_id": "d1", "document_name": "N"}], [[0.2] * 768])
        self.assertEqual(len(ok), 1)
        self.assertTrue(ok[0]["embedding"].startswith("["))

    def test_09_small_live_gemini_embedding(self):
        cfg = ss.load_sync_config()
        client = ss.genai.Client(api_key=cfg["gemini_key"])
        limiter = ss.TokenRateLimiter(target_tpm=cfg["target_tpm"], min_interval=0.0)
        vecs = ss.embed_with_rate_limit(
            client=client,
            embed_model=cfg["embed_model"],
            texts=["Noakhali Science and Technology University"],
            rate_limiter=limiter,
            max_retries=3,
        )
        self.assertEqual(len(vecs), 1)
        self.assertEqual(len(vecs[0]), 768)


if __name__ == "__main__":
    unittest.main(verbosity=2)
