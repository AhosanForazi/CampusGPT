#!/usr/bin/env python3
"""
Automated unit tests for Python RAG embedding caching, safe logging,
daily quota (429 / 20h retryDelay) handling, model consistency, and 768-dim vectors.
Runs offline with mocks so it consumes zero Gemini API quota.
"""
import logging
import py_compile
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "rag-service"))

import numpy as np  # noqa: E402
from app.core.embeddings import embedding_service, normalize_query  # noqa: E402
import sync_supabase as ss  # noqa: E402


class MockRateLimitError(Exception):
    def __init__(self, msg, code=429, details=None, headers=None):
        super().__init__(msg)
        self.code = code
        self.details = details
        if headers:
            self.response = MagicMock(headers=headers)


class TestPythonEmbeddingsAndQuota(unittest.TestCase):
    def test_01_syntax_compile(self):
        py_compile.compile(str(ROOT_DIR / "rag-service" / "app" / "core" / "embeddings.py"), doraise=True)
        py_compile.compile(str(ROOT_DIR / "rag-service" / "sync_supabase.py"), doraise=True)

    def test_02_local_query_normalization_and_caching(self):
        self.assertEqual(normalize_query("  What   is  NSTU??? "), "what is nstu")
        self.assertEqual(normalize_query("এনএসটিইউ নোটিশ!! "), normalize_query("এনএসটিইউ নোটিশ"))

        encode_calls = {"count": 0}

        def fake_encode(text, convert_to_numpy=True, normalize_embeddings=True):
            encode_calls["count"] += 1
            return np.full((384,), 0.02, dtype=float)

        fake_model = MagicMock()
        fake_model.encode.side_effect = fake_encode

        orig_model = embedding_service._model
        with embedding_service._cache_lock:
            embedding_service._query_cache.clear()
            embedding_service._stats = {"requests_total": 0, "cache_hits": 0, "cache_misses": 0}
        embedding_service._model = fake_model

        try:
            with self.assertLogs("app.core.embeddings", level=logging.INFO) as cm:
                v1 = embedding_service.encode_query("When is NSTU 3rd Convocation?")
                v2 = embedding_service.encode_query("  when is   nstu 3rd convocation??? ")
            self.assertEqual(len(v1), 384)
            self.assertEqual(v1, v2)
            self.assertEqual(encode_calls["count"], 1)
            stats = embedding_service.get_cache_stats()
            self.assertEqual(stats["cache_hits"], 1)
            self.assertEqual(stats["cache_misses"], 1)

            joined = "\n".join(cm.output)
            self.assertIn("status=ENCODED", joined)
            self.assertIn("status=CACHE_HIT", joined)
            self.assertNotIn("Convocation", joined)
        finally:
            embedding_service._model = orig_model
            with embedding_service._cache_lock:
                embedding_service._query_cache.clear()

    def test_03_parse_20h_and_72000s_retry_delay_and_daily_quota(self):
        err_72000 = MockRateLimitError(
            "429 RESOURCE_EXHAUSTED quota metric embed_content_free_tier_requests model gemini-embedding-1.0",
            code=429,
            details={"retryDelay": "72000s"},
        )
        self.assertAlmostEqual(ss.parse_retry_delay_seconds(err_72000), 72000.0, places=1)
        self.assertTrue(ss.is_daily_quota_error(err_72000))

        err_20h = MockRateLimitError(
            "429 RESOURCE_EXHAUSTED embed_content_free_tier_requests retry in approximately 20 hours",
            code=429,
        )
        self.assertAlmostEqual(ss.parse_retry_delay_seconds(err_20h), 72000.0, places=1)
        self.assertTrue(ss.is_daily_quota_error(err_20h))

        limiter = ss.TokenRateLimiter(target_tpm=24000, min_interval=0.0)
        fake_client = MagicMock()
        fake_client.models.embed_content.side_effect = err_72000

        with patch("sync_supabase.time.sleep", return_value=None) as mocked_sleep:
            with self.assertRaises(ss.QuotaExhaustedError):
                ss.embed_with_rate_limit(
                    client=fake_client,
                    embed_model="gemini-embedding-001",
                    texts=["Sample chunk"],
                    rate_limiter=limiter,
                    max_retries=8,
                )
            self.assertEqual(fake_client.models.embed_content.call_count, 1)
            self.assertFalse(mocked_sleep.called)

    def test_04_model_consistency_and_768_dimensions(self):
        cfg = ss.load_sync_config()
        self.assertEqual(cfg["embed_model"], "gemini-embedding-001")
        self.assertEqual(ss.EXPECTED_EMBEDDING_DIM, 768)

        # Reject non-768 vector returned from API
        limiter = ss.TokenRateLimiter(target_tpm=24000, min_interval=0.0)
        fake_client = MagicMock()
        fake_client.models.embed_content.return_value = MagicMock(
            embeddings=[MagicMock(values=[0.1] * 384)]
        )
        with self.assertRaises(ValueError):
            ss.embed_with_rate_limit(
                client=fake_client,
                embed_model="gemini-embedding-001",
                texts=["Chunk"],
                rate_limiter=limiter,
            )

        # Accept valid 768-dim vector and verify output_dimensionality=768 passed
        fake_client.models.embed_content.return_value = MagicMock(
            embeddings=[MagicMock(values=[0.25] * 768)]
        )
        vecs = ss.embed_with_rate_limit(
            client=fake_client,
            embed_model="gemini-embedding-001",
            texts=["Chunk"],
            rate_limiter=limiter,
        )
        self.assertEqual(len(vecs), 1)
        self.assertEqual(len(vecs[0]), 768)
        _, kwargs = fake_client.models.embed_content.call_args
        self.assertEqual(kwargs["model"], "gemini-embedding-001")
        self.assertEqual(kwargs["config"].output_dimensionality, 768)


if __name__ == "__main__":
    unittest.main(verbosity=2)
