-- ============================================================================
-- CampusGPT (NSTU) — Supabase + pgvector Production Schema
-- Run this SQL once in your Supabase SQL Editor before deploying / syncing.
-- ============================================================================

-- 1. Enable pgvector extension for semantic similarity search
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Vector Chunks Table (768-dim Gemini embeddings: gemini-embedding-001)
CREATE TABLE IF NOT EXISTS nstu_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  document_name TEXT NOT NULL,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  page_number INTEGER NOT NULL DEFAULT 1,
  source_type TEXT NOT NULL DEFAULT 'webpage',
  source_url TEXT,
  category TEXT,
  content TEXT NOT NULL,
  embedding VECTOR(768) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nstu_chunks_doc_id ON nstu_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_nstu_chunks_category ON nstu_chunks(category);

-- HNSW cosine similarity index for fast vector search
CREATE INDEX IF NOT EXISTS idx_nstu_chunks_embedding_hnsw
  ON nstu_chunks USING hnsw (embedding vector_cosine_ops);

-- 3. Vector Similarity Search RPC Function
CREATE OR REPLACE FUNCTION match_nstu_chunks(
  query_embedding VECTOR(768),
  match_threshold FLOAT DEFAULT 0.30,
  match_count INT DEFAULT 24
)
RETURNS TABLE (
  id TEXT,
  document_id TEXT,
  document_name TEXT,
  chunk_index INTEGER,
  page_number INTEGER,
  source_type TEXT,
  source_url TEXT,
  category TEXT,
  content TEXT,
  similarity FLOAT
)
LANGUAGE SQL STABLE
AS $$
  SELECT
    c.id,
    c.document_id,
    c.document_name,
    c.chunk_index,
    c.page_number,
    c.source_type,
    c.source_url,
    c.category,
    c.content,
    1 - (c.embedding <=> query_embedding) AS similarity
  FROM nstu_chunks c
  WHERE 1 - (c.embedding <=> query_embedding) >= match_threshold
  ORDER BY c.embedding <=> query_embedding
  LIMIT match_count;
$$;

-- 4. Application Metadata & Persistent Chat History Tables
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_size BIGINT DEFAULT 0,
  page_count INTEGER DEFAULT 1,
  chunks_count INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  error_message TEXT,
  upload_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_demo INTEGER DEFAULT 0,
  source_type TEXT DEFAULT 'webpage',
  source_url TEXT,
  category TEXT
);

CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  student_id TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  sources_json JSONB DEFAULT '[]'::jsonb,
  retrieval_json JSONB DEFAULT '{}'::jsonb,
  feedback INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);
CREATE INDEX IF NOT EXISTS idx_messages_conv_id ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated ON conversations(owner_user_id, updated_at DESC);

-- 5. Persistent Query Embedding Cache (768-dim Gemini embeddings: gemini-embedding-001)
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
