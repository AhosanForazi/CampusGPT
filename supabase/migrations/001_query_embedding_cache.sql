-- ============================================================================
-- Migration 001: Persistent Query Embedding Cache for CampusGPT (Supabase)
-- Stores normalized 768-dimensional query embeddings (`gemini-embedding-001`)
-- so repeated questions across restarts/cold-starts never re-call Gemini.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS query_embedding_cache (
  cache_key TEXT PRIMARY KEY,
  normalized_question TEXT NOT NULL,
  embedding_model TEXT NOT NULL DEFAULT 'gemini-embedding-001',
  dimensions INTEGER NOT NULL DEFAULT 768,
  embedding VECTOR(768) NOT NULL,
  hit_count BIGINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_query_embedding_cache_last_accessed
  ON query_embedding_cache(last_accessed_at DESC);

CREATE INDEX IF NOT EXISTS idx_query_embedding_cache_model_dim
  ON query_embedding_cache(embedding_model, dimensions);
