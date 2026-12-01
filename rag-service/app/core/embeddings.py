import hashlib
import logging
import re
import time
import unicodedata
from collections import OrderedDict
from threading import Lock
from typing import Dict, List
from sentence_transformers import SentenceTransformer
from app.core.config import settings

logger = logging.getLogger(__name__)

QUERY_CACHE_MAX_SIZE = 500
QUERY_CACHE_TTL_SECONDS = 24 * 60 * 60


def normalize_query(query: str) -> str:
    """Normalizes whitespace, Unicode NFC form, ASCII case, and trailing punctuation."""
    text = unicodedata.normalize("NFC", str(query or "")).strip()
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"[?!.।]+$", "", text).strip()
    return text.lower()


def _hash_query(normalized_query: str) -> str:
    return hashlib.sha256(normalized_query.encode("utf-8")).hexdigest()[:12]


class EmbeddingService:
    _instance = None
    _model = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(EmbeddingService, cls).__new__(cls)
            cls._instance._query_cache = OrderedDict()
            cls._instance._cache_lock = Lock()
            cls._instance._stats = {
                "requests_total": 0,
                "cache_hits": 0,
                "cache_misses": 0,
            }
        return cls._instance

    def get_model(self) -> SentenceTransformer:
        if self._model is None:
            logger.info(f"Loading embedding model: {settings.EMBEDDING_MODEL}")
            self._model = SentenceTransformer(settings.EMBEDDING_MODEL)
            logger.info("Embedding model loaded successfully.")
        return self._model

    def encode(self, texts: List[str]) -> List[List[float]]:
        start = time.monotonic()
        model = self.get_model()
        embeddings = model.encode(texts, convert_to_numpy=True, normalize_embeddings=True)
        vectors = embeddings.tolist()
        elapsed_ms = round((time.monotonic() - start) * 1000, 1)
        dim = len(vectors[0]) if vectors else 0
        logger.info(
            f"[LocalEmbedding] batch_encode count={len(vectors)} model={settings.EMBEDDING_MODEL} dim={dim} latency_ms={elapsed_ms}"
        )
        return vectors

    def encode_query(self, query: str) -> List[float]:
        norm = normalize_query(query) or str(query or "").strip().lower()
        q_hash = _hash_query(norm)
        cache_key = f"{settings.EMBEDDING_MODEL}:{norm}"
        now = time.monotonic()

        with self._cache_lock:
            self._stats["requests_total"] += 1
            cached = self._query_cache.get(cache_key)
            if cached is not None:
                vec, expires_at = cached
                if now < expires_at:
                    self._query_cache.move_to_end(cache_key)
                    self._stats["cache_hits"] += 1
                    logger.info(
                        f"[LocalEmbedding] query_hash={q_hash} status=CACHE_HIT model={settings.EMBEDDING_MODEL} dim={len(vec)}"
                    )
                    return vec
                del self._query_cache[cache_key]
            self._stats["cache_misses"] += 1

        start = time.monotonic()
        model = self.get_model()
        embedding = model.encode(query, convert_to_numpy=True, normalize_embeddings=True)
        vec = embedding.tolist()
        elapsed_ms = round((time.monotonic() - start) * 1000, 1)

        with self._cache_lock:
            if len(self._query_cache) >= QUERY_CACHE_MAX_SIZE:
                self._query_cache.popitem(last=False)
            self._query_cache[cache_key] = (vec, now + QUERY_CACHE_TTL_SECONDS)

        logger.info(
            f"[LocalEmbedding] query_hash={q_hash} status=ENCODED model={settings.EMBEDDING_MODEL} dim={len(vec)} latency_ms={elapsed_ms}"
        )
        return vec

    def get_cache_stats(self) -> Dict[str, int]:
        with self._cache_lock:
            return {
                **self._stats,
                "cache_size": len(self._query_cache),
                "max_cache_size": QUERY_CACHE_MAX_SIZE,
            }


embedding_service = EmbeddingService()
