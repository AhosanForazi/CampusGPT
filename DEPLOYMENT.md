# CampusGPT Security & Production Deployment Guide

## 1. Supabase SQL Migrations (Run in Order in Supabase SQL Editor)

> **Non-destructive guarantee:** Existing NSTU vectors (`nstu_chunks`, `documents`) are never deleted. Any pre-authentication legacy `conversations` lacking `owner_user_id` are archived into `legacy_conversations_archive` / `legacy_messages_archive` before enforcing `NOT NULL`.

1. Run [`supabase/migrations/001_query_embedding_cache.sql`](./supabase/migrations/001_query_embedding_cache.sql) — creates `query_embedding_cache` (768-dim persistent RAG query cache).
2. Run [`supabase/migrations/002_auth_profiles_and_rls.sql`](./supabase/migrations/002_auth_profiles_and_rls.sql) — creates `profiles` + `auth.users` signup trigger, enforces `conversations.owner_user_id NOT NULL`, adds ownership indexes, and enables Row Level Security (RLS) on `profiles`, `conversations`, `messages`, `query_embedding_cache`, `nstu_chunks`, and `documents`.
3. Rollback (only if needed for maintenance): [`supabase/migrations/002_auth_profiles_and_rls.rollback.sql`](./supabase/migrations/002_auth_profiles_and_rls.rollback.sql).

---

## 2. Supabase Authentication Configuration

In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL**: `https://campus-gpt-delta.vercel.app`
- **Redirect URLs**:
  - `https://campus-gpt-delta.vercel.app/**`
  - `http://localhost:5173/**`

Copy from **Supabase Dashboard → Project Settings → API**:
- **Project URL** (`SUPABASE_URL` / `VITE_SUPABASE_URL`)
- **`anon` `public` key** (`VITE_SUPABASE_ANON_KEY` — frontend only)
- **`service_role` key** (`SUPABASE_SERVICE_ROLE_KEY` — backend Render ONLY; **never** expose in frontend or Git)

---

## 3. Vercel Frontend Environment Variables

Set in **Vercel → Project Settings → Environment Variables**:
- `VITE_API_BASE_URL=https://campusgpt-backend-q4cm.onrender.com/api`
- `VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co`
- `VITE_SUPABASE_ANON_KEY=<your-supabase-anon-public-key>`

---

## 4. Render Backend Environment Variables

Set in **Render → Web Service → Environment**:
- `NODE_ENV=production`
- `SUPABASE_URL=https://<your-project-ref>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY=<your-supabase-service-role-key>`
- `GEMINI_API_KEY=<your-gemini-api-key>`
- `GEMINI_MODEL=gemini-3.5-flash-lite`
- `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`
- `CLIENT_URL=https://campus-gpt-delta.vercel.app`
- `ALLOWED_ORIGINS=https://campus-gpt-delta.vercel.app,http://localhost:5173`

---

## 5. Verification Commands

Run locally before deploying:
```powershell
node scripts/test_security_isolation.mjs
node scripts/test_embedding_quota_and_cache.mjs
node scripts/test_api_url_resolution.mjs
.venv\Scripts\python.exe scripts/test_python_embeddings.py
.\frontend\node_modules\.bin\tsc.cmd -p frontend/tsconfig.json --noEmit
npm --prefix frontend run build
```

After running `002_auth_profiles_and_rls.sql` and adding `SUPABASE_ANON_KEY` to `.env`, run live Supabase RLS verification:
```powershell
node scripts/test_supabase_rls_live.mjs
```
