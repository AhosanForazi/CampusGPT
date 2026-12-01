-- ============================================================================
-- Migration 002: User Profiles, Conversation Ownership & Row Level Security (RLS)
-- CampusGPT (NSTU) — Run in Supabase SQL Editor.
-- Safe & non-destructive: archives any pre-auth unowned conversations instead
-- of deleting user data, then enforces NOT NULL owner_user_id + strict RLS.
-- ============================================================================

-- 1. User Profiles Table (1-to-1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  student_id TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);

-- Auto-create profile whenever a new Supabase Auth user registers
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', '')
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill profiles for any already-registered auth.users
INSERT INTO public.profiles (id, email, full_name)
SELECT
  u.id,
  COALESCE(u.email, ''),
  COALESCE(u.raw_user_meta_data->>'full_name', '')
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

-- 2. Conversation Ownership Column & Safe Legacy Archive
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- Archive any pre-authentication conversations (owner_user_id IS NULL) safely without data loss
CREATE TABLE IF NOT EXISTS public.legacy_conversations_archive (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.legacy_messages_archive (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  sources_json JSONB DEFAULT '[]'::jsonb,
  retrieval_json JSONB DEFAULT '{}'::jsonb,
  feedback INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.conversations WHERE owner_user_id IS NULL) THEN
    INSERT INTO public.legacy_messages_archive (id, conversation_id, role, content, sources_json, retrieval_json, feedback, created_at)
    SELECT m.id, m.conversation_id, m.role, m.content, m.sources_json, m.retrieval_json, m.feedback, m.created_at
    FROM public.messages m
    INNER JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.owner_user_id IS NULL
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.legacy_conversations_archive (id, title, created_at, updated_at)
    SELECT c.id, c.title, c.created_at, c.updated_at
    FROM public.conversations c
    WHERE c.owner_user_id IS NULL
    ON CONFLICT (id) DO NOTHING;

    DELETE FROM public.conversations WHERE owner_user_id IS NULL;
  END IF;
END $$;

-- Enforce strict NOT NULL owner_user_id on all active conversations
ALTER TABLE public.conversations
  ALTER COLUMN owner_user_id SET NOT NULL;

-- Ensure messages.conversation_id FK with cascade delete exists
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE constraint_schema = 'public'
      AND table_name = 'messages'
      AND constraint_type = 'FOREIGN KEY'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT fk_messages_conversation
      FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Performance & Ownership Indexes
CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated
  ON public.conversations(owner_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created
  ON public.messages(conversation_id, created_at ASC);

-- 3. Enable Row Level Security (RLS) on All Private Tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legacy_conversations_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legacy_messages_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.query_embedding_cache ENABLE ROW LEVEL SECURITY;

-- Public NSTU Knowledge Base Tables: allow read-only SELECT, deny client writes via RLS
ALTER TABLE public.nstu_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read access for shared NSTU chunks" ON public.nstu_chunks;
CREATE POLICY "Public read access for shared NSTU chunks"
  ON public.nstu_chunks
  FOR SELECT
  TO authenticated, anon
  USING (true);

DROP POLICY IF EXISTS "Public read access for shared NSTU documents" ON public.documents;
CREATE POLICY "Public read access for shared NSTU documents"
  ON public.documents
  FOR SELECT
  TO authenticated, anon
  USING (true);

-- Profiles RLS Policies
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
CREATE POLICY "Users can read own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can delete own profile" ON public.profiles;
CREATE POLICY "Users can delete own profile"
  ON public.profiles
  FOR DELETE
  TO authenticated
  USING (auth.uid() = id);

-- Conversations RLS Policies
DROP POLICY IF EXISTS "Users can read own conversations" ON public.conversations;
CREATE POLICY "Users can read own conversations"
  ON public.conversations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "Users can create own conversations" ON public.conversations;
CREATE POLICY "Users can create own conversations"
  ON public.conversations
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "Users can update own conversations" ON public.conversations;
CREATE POLICY "Users can update own conversations"
  ON public.conversations
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "Users can delete own conversations" ON public.conversations;
CREATE POLICY "Users can delete own conversations"
  ON public.conversations
  FOR DELETE
  TO authenticated
  USING (auth.uid() = owner_user_id);

-- Messages RLS Policies (strictly gated through owning conversation)
DROP POLICY IF EXISTS "Users can read own conversation messages" ON public.messages;
CREATE POLICY "Users can read own conversation messages"
  ON public.messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can insert into own conversations" ON public.messages;
CREATE POLICY "Users can insert into own conversations"
  ON public.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can update own conversation messages" ON public.messages;
CREATE POLICY "Users can update own conversation messages"
  ON public.messages
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can delete own conversation messages" ON public.messages;
CREATE POLICY "Users can delete own conversation messages"
  ON public.messages
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_user_id = auth.uid()
    )
  );
