-- ============================================================================
-- Rollback for Migration 002 (Use ONLY in controlled maintenance/rollback)
-- Restores nullable owner_user_id and drops RLS policies/profiles trigger.
-- ============================================================================

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

DROP POLICY IF EXISTS "Users can read own conversation messages" ON public.messages;
DROP POLICY IF EXISTS "Users can insert into own conversations" ON public.messages;
DROP POLICY IF EXISTS "Users can update own conversation messages" ON public.messages;
DROP POLICY IF EXISTS "Users can delete own conversation messages" ON public.messages;

DROP POLICY IF EXISTS "Users can read own conversations" ON public.conversations;
DROP POLICY IF EXISTS "Users can create own conversations" ON public.conversations;
DROP POLICY IF EXISTS "Users can update own conversations" ON public.conversations;
DROP POLICY IF EXISTS "Users can delete own conversations" ON public.conversations;

DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can delete own profile" ON public.profiles;

ALTER TABLE public.conversations ALTER COLUMN owner_user_id DROP NOT NULL;

DROP INDEX IF EXISTS idx_conversations_owner_updated;
DROP INDEX IF EXISTS idx_messages_conv_created;

ALTER TABLE public.messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;
