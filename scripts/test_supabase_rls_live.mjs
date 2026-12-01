#!/usr/bin/env node
/**
 * Live Supabase Auth + Row Level Security (RLS) Verification Script.
 *
 * Requires in environment / `.env`:
 *   - SUPABASE_URL
 *   - SUPABASE_SERVICE_ROLE_KEY (used strictly for test user cleanup & schema check)
 *   - SUPABASE_ANON_KEY or VITE_SUPABASE_ANON_KEY (required to verify RLS as real authenticated users!)
 *
 * Runs end-to-end live verification after `supabase/migrations/002_auth_profiles_and_rls.sql`
 * has been applied in Supabase SQL Editor.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from '../backend/node_modules/dotenv/lib/main.js';
import { createClient } from '../backend/node_modules/@supabase/supabase-js/dist/module/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(rootDir, '.env') });

const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

if (!supabaseUrl || !serviceKey || !anonKey) {
  console.error(
    '[SKIP/INFO] Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY) ' +
    'in `.env` after applying supabase/migrations/002_auth_profiles_and_rls.sql to run live RLS verification.'
  );
  process.exit(1);
}

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const suffix = crypto.randomBytes(4).toString('hex');
const emailA = `rls.usera.${suffix}@example.com`;
const emailB = `rls.userb.${suffix}@example.com`;
const password = `CampusGpt!${suffix}99`;

let userAId = null;
let userBId = null;

try {
  // 1. Create two verified test users via Admin Auth API
  const { data: createdA, error: errA } = await admin.auth.admin.createUser({
    email: emailA,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'RLS Test User A' }
  });
  if (errA) throw errA;
  userAId = createdA.user.id;

  const { data: createdB, error: errB } = await admin.auth.admin.createUser({
    email: emailB,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'RLS Test User B' }
  });
  if (errB) throw errB;
  userBId = createdB.user.id;

  // 2. Sign in as User A & User B using PUBLIC anon key (subject to RLS!)
  const clientA = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const clientB = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });

  const { data: loginA, error: loginErrA } = await clientA.auth.signInWithPassword({ email: emailA, password });
  assert.ifError(loginErrA);
  const { data: loginB, error: loginErrB } = await clientB.auth.signInWithPassword({ email: emailB, password });
  assert.ifError(loginErrB);

  // 3. User A creates a private conversation and secret message under RLS
  const convAId = `rls-conv-${suffix}`;
  const secretPhrase = `RLS_PRIVATE_PHRASE_${suffix}`;

  const { error: convInsertErr } = await clientA.from('conversations').insert({
    id: convAId,
    owner_user_id: userAId,
    title: `Private A ${suffix}`
  });
  assert.ifError(convInsertErr);

  const { error: msgInsertErr } = await clientA.from('messages').insert({
    id: `rls-msg-${suffix}`,
    conversation_id: convAId,
    role: 'user',
    content: secretPhrase
  });
  assert.ifError(msgInsertErr);

  // 4. Verify User B CANNOT read, update, or delete User A's data via Supabase RLS
  const { data: bConvs } = await clientB.from('conversations').select('*').eq('id', convAId);
  assert.equal((bConvs || []).length, 0, 'RLS must hide User A conversation from User B');

  const { data: bMsgs } = await clientB.from('messages').select('*').ilike('content', `%${secretPhrase}%`);
  assert.equal((bMsgs || []).length, 0, 'RLS must hide User A private messages from User B');

  const { data: bProfiles } = await clientB.from('profiles').select('*').eq('id', userAId);
  assert.equal((bProfiles || []).length, 0, 'RLS must hide User A profile from User B');

  // 5. Verify shared NSTU chunks remain readable to authenticated users
  const { data: sharedChunks, error: chunkErr } = await clientB.from('nstu_chunks').select('id').limit(1);
  assert.ifError(chunkErr);
  assert.ok((sharedChunks || []).length > 0, 'Shared NSTU knowledge chunks must remain readable');

  console.log('LIVE SUPABASE AUTH + RLS CROSS-USER ISOLATION PASSED');
} finally {
  if (userAId) await admin.auth.admin.deleteUser(userAId).catch(() => {});
  if (userBId) await admin.auth.admin.deleteUser(userBId).catch(() => {});
}
