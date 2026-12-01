import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusgpt-sec-'));
const tmpDbPath = path.join(tmpDir, 'security-test.db');

// Force isolated local SQLite store before importing backend modules
process.env.CAMPUSGPT_NO_LISTEN = '1';
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.SQLITE_DB_PATH = tmpDbPath;
process.env.CLIENT_URL = 'https://campus-gpt-delta.vercel.app';

const { createApp } = await import(pathToFileURL(path.join(rootDir, 'backend/src/app.js')).href);
const { createRateLimiter } = await import(pathToFileURL(path.join(rootDir, 'backend/src/middleware/security.js')).href);

// Simulated Supabase Auth token registry (supports valid, expired, invalid, and revoked sessions)
const TOKENS = new Map([
  ['token-user-a', { id: '11111111-1111-4111-8111-111111111111', email: 'usera@nstu.edu.bd', fullName: 'User A', emailVerified: true, exp: Date.now() + 3600_000 }],
  ['token-user-b', { id: '22222222-2222-4222-8222-222222222222', email: 'userb@nstu.edu.bd', fullName: 'User B', emailVerified: true, exp: Date.now() + 3600_000 }],
  ['token-expired', { id: '11111111-1111-4111-8111-111111111111', email: 'usera@nstu.edu.bd', fullName: 'User A', emailVerified: true, exp: Date.now() - 10_000 }]
]);
const REVOKED_TOKENS = new Set();

async function verifyTestToken(token) {
  if (REVOKED_TOKENS.has(token)) {
    const err = new Error('Session revoked on logout');
    err.statusCode = 401;
    throw err;
  }
  const record = TOKENS.get(token);
  if (!record) {
    const err = new Error('Invalid JWT token');
    err.statusCode = 401;
    throw err;
  }
  if (record.exp <= Date.now()) {
    const err = new Error('JWT expired');
    err.statusCode = 401;
    throw err;
  }
  return record;
}

const capturedRagCalls = [];
const mockRag = {
  async query({ question, conversationId, conversationHistory }) {
    capturedRagCalls.push({ question, conversationId, conversationHistory });
    return {
      success: true,
      conversationId,
      answer: `Grounded NSTU response for "${question}" [Source 1].`,
      sources: [
        {
          documentId: 'nstu-public-1',
          documentName: 'NSTU 3rd Convocation Official Notice',
          page: 1,
          chunkId: 'chunk-1',
          relevanceScore: 0.92,
          excerpt: 'The 3rd Convocation of NSTU will be held on 24 January 2027.',
          sourceUrl: 'https://convocation.nstu.edu.bd/',
          sourceType: 'webpage',
          category: 'Convocation'
        }
      ],
      followUps: ['What is the convocation fee?'],
      retrieval: { chunksRetrieved: 1, topK: 6 },
      model: 'gemini-3.5-flash-lite',
      isFallback: false
    };
  }
};

const mockAuthProxy = {
  async signUp({ email, fullName }) {
    return {
      user: { id: '33333333-3333-4333-8333-333333333333', email, user_metadata: { full_name: fullName } },
      session: null,
      needsEmailVerification: true
    };
  },
  async signInWithPassword({ email }) {
    return {
      user: { id: '11111111-1111-4111-8111-111111111111', email, user_metadata: { full_name: 'User A' } },
      session: { access_token: 'token-user-a', refresh_token: 'refresh-a', expires_in: 3600 }
    };
  },
  async refreshSession() {
    return {
      user: { id: '11111111-1111-4111-8111-111111111111', email: 'usera@nstu.edu.bd' },
      session: { access_token: 'token-user-a', refresh_token: 'refresh-a', expires_in: 3600 }
    };
  },
  async resendVerification() {},
  async sendPasswordReset() {},
  async updatePassword({ bearerToken }) {
    return { id: bearerToken === 'token-user-a' ? '11111111-1111-4111-8111-111111111111' : 'unknown' };
  },
  async signOut() {}
};

const app = createApp({
  verifyTokenFn: verifyTestToken,
  chatRateLimiter: createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'test-chat' }),
  authActionRateLimiter: createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'test-auth' }),
  apiRateLimiter: createRateLimiter({ windowMs: 60_000, max: 200, keyPrefix: 'test-api' }),
  ragOverride: mockRag,
  authProxy: mockAuthProxy
});

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/api`;

async function apiReq(method, pathname, { token = null, body = null, origin = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json };
}

try {
  // 0. Backend-proxied Supabase Auth routes & diagnostic route verification
  const rawRootRes = await fetch(`http://127.0.0.1:${port}/`);
  const rawRootJson = await rawRootRes.json();
  assert.equal(rawRootRes.status, 200);
  assert.equal(rawRootRes.headers.get('x-powered-by'), null, 'x-powered-by must be disabled');
  assert.equal(rawRootJson.authEndpointsMounted, true);
  assert.ok(rawRootJson.endpoints.includes('/api/auth/signup'));

  const signupInvalid = await apiReq('POST', '/auth/signup', {
    body: { email: 'bad', password: '123', fullName: '' }
  });
  assert.equal(signupInvalid.status, 400, 'Invalid signup payload must return 400 (never 404)');

  const signupRes = await apiReq('POST', '/auth/signup', {
    body: { email: 'newuser@nstu.edu.bd', password: 'StrongPassword123', fullName: 'New Student' }
  });
  assert.equal(signupRes.status, 201);
  assert.equal(signupRes.json.needsEmailVerification, true);

  const loginRes = await apiReq('POST', '/auth/login', {
    body: { email: 'usera@nstu.edu.bd', password: 'StrongPassword123' }
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.json.session.access_token, 'token-user-a');

  const sessRes = await apiReq('GET', '/auth/session', { token: 'token-user-a' });
  assert.equal(sessRes.status, 200);
  assert.equal(sessRes.json.user.email, 'usera@nstu.edu.bd');

  const unauthSess = await apiReq('GET', '/auth/session');
  assert.equal(unauthSess.status, 401);

  // 1. Unauthenticated access rejected on all private endpoints (401)
  for (const [method, endpoint, body] of [
    ['GET', '/chat/history', null],
    ['POST', '/chat', { question: 'Hello' }],
    ['POST', '/chat/new', { title: 'Test' }],
    ['GET', '/chat/conv-12345678', null],
    ['GET', '/chat/conv-12345678/messages', null],
    ['PATCH', '/chat/conv-12345678', { title: 'Hacked' }],
    ['DELETE', '/chat/conv-12345678', null],
    ['GET', '/profile', null],
    ['PUT', '/profile', { fullName: 'Hacker' }],
    ['POST', '/settings/clear-chats', {}]
  ]) {
    const r = await apiReq(method, endpoint, { body });
    assert.equal(r.status, 401, `Unauthenticated ${method} ${endpoint} must return 401`);
  }

  // 2 & 3. Verify User A and User B profiles & invalid/expired tokens rejected
  const expiredRes = await apiReq('GET', '/chat/history', { token: 'token-expired' });
  assert.equal(expiredRes.status, 401, 'Expired token must return 401');

  const invalidRes = await apiReq('GET', '/chat/history', { token: 'malformed.invalid.jwt' });
  assert.equal(invalidRes.status, 401, 'Invalid token must return 401');

  const profA = await apiReq('GET', '/profile', { token: 'token-user-a' });
  assert.equal(profA.status, 200);
  assert.equal(profA.json.profile.email, 'usera@nstu.edu.bd');

  const profB = await apiReq('GET', '/profile', { token: 'token-user-b' });
  assert.equal(profB.status, 200);
  assert.equal(profB.json.profile.email, 'userb@nstu.edu.bd');

  // 4. User A creates a conversation with a unique confidential phrase (+ forged user_id ignored)
  const UNIQUE_SECRET_PHRASE = 'CONFIDENTIAL_NSTU_PHRASE_ALPHA_94821';
  const chatA = await apiReq('POST', '/chat', {
    token: 'token-user-a',
    body: {
      question: `When is NSTU 3rd Convocation? Note: ${UNIQUE_SECRET_PHRASE}`,
      user_id: '22222222-2222-4222-8222-222222222222' // Attempted spoofing must be ignored!
    }
  });
  assert.equal(chatA.status, 200);
  assert.equal(chatA.headers.get('cache-control'), 'no-store');
  assert.equal(chatA.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(chatA.headers.get('x-frame-options'), 'DENY');
  const convAId = chatA.json.conversationId;
  const msgAId = chatA.json.messageId;
  assert.ok(convAId && msgAId);

  // Verify User A sees it and User B cannot see it
  const histA = await apiReq('GET', '/chat/history', { token: 'token-user-a' });
  assert.equal(histA.status, 200);
  assert.equal(histA.json.conversations.length, 1);
  assert.equal(histA.json.conversations[0].id, convAId);

  // 5 & 6. Cross-User Isolation: User B searches history and tries direct IDs
  const histB = await apiReq('GET', '/chat/history', { token: 'token-user-b' });
  assert.equal(histB.status, 200);
  assert.equal(histB.json.conversations.length, 0, 'User B must see 0 of User A conversations');
  assert.ok(!JSON.stringify(histB.json).includes(UNIQUE_SECRET_PHRASE));

  const readAasB = await apiReq('GET', `/chat/${convAId}`, { token: 'token-user-b' });
  assert.equal(readAasB.status, 404, 'User B cannot retrieve User A conversation');
  assert.ok(!JSON.stringify(readAasB.json).includes(UNIQUE_SECRET_PHRASE));

  const msgsAasB = await apiReq('GET', `/chat/${convAId}/messages`, { token: 'token-user-b' });
  assert.equal(msgsAasB.status, 404, 'User B cannot retrieve User A messages');
  assert.ok(!JSON.stringify(msgsAasB.json).includes(UNIQUE_SECRET_PHRASE));

  // 7 & 8 & 10. User B cannot rename, post into, delete message in, give feedback on, or delete User A's conversation
  const renameAasB = await apiReq('PATCH', `/chat/${convAId}`, {
    token: 'token-user-b',
    body: { title: 'Hijacked Title' }
  });
  assert.equal(renameAasB.status, 404);

  const postToAasB = await apiReq('POST', '/chat', {
    token: 'token-user-b',
    body: { question: 'Inject into User A chat', conversationId: convAId }
  });
  assert.equal(postToAasB.status, 404, 'User B cannot append to User A conversation by modifying conversationId');

  const delMsgAasB = await apiReq('DELETE', `/chat/${convAId}/messages/${msgAId}`, { token: 'token-user-b' });
  assert.equal(delMsgAasB.status, 404);

  const fbAasB = await apiReq('POST', `/chat/message/${msgAId}/feedback`, {
    token: 'token-user-b',
    body: { feedback: -1 }
  });
  assert.equal(fbAasB.status, 404);

  const delAasB = await apiReq('DELETE', `/chat/${convAId}`, { token: 'token-user-b' });
  assert.equal(delAasB.status, 404);

  // User B creating own chat + clearing own chats must NEVER affect User A
  const chatB = await apiReq('POST', '/chat', {
    token: 'token-user-b',
    body: { question: 'What is NSTU Research Cell?' }
  });
  assert.equal(chatB.status, 200);
  // Ensure RAG conversationHistory passed for User B contains ZERO messages from User A
  const lastRagCall = capturedRagCalls[capturedRagCalls.length - 1];
  assert.ok(!JSON.stringify(lastRagCall.conversationHistory).includes(UNIQUE_SECRET_PHRASE));

  const clearB = await apiReq('POST', '/settings/clear-chats', { token: 'token-user-b' });
  assert.equal(clearB.status, 200);

  // 9. User A still owns & can access, rename, and manage their own conversation
  const getA = await apiReq('GET', `/chat/${convAId}`, { token: 'token-user-a' });
  assert.equal(getA.status, 200);
  assert.equal(getA.json.conversation.messages.length, 2);

  const renameA = await apiReq('PATCH', `/chat/${convAId}`, {
    token: 'token-user-a',
    body: { title: 'NSTU Convocation Inquiry' }
  });
  assert.equal(renameA.status, 200);
  assert.equal(renameA.json.conversation.title, 'NSTU Convocation Inquiry');

  // 10b. User A cannot access User B's conversation by modifying conversationId either
  const chatB2 = await apiReq('POST', '/chat', {
    token: 'token-user-b',
    body: { question: 'User B private note' }
  });
  const convBId = chatB2.json.conversationId;
  const readBasA = await apiReq('GET', `/chat/${convBId}`, { token: 'token-user-a' });
  assert.equal(readBasA.status, 404);

  // 13. Logout revokes session
  REVOKED_TOKENS.add('token-user-a');
  const afterLogoutA = await apiReq('GET', '/chat/history', { token: 'token-user-a' });
  assert.equal(afterLogoutA.status, 401, 'Revoked session after logout must return 401');

  // 14. Security hardening: CORS restriction & Rate limiter
  const badOriginRes = await apiReq('GET', '/health', { origin: 'https://evil-attacker.example' });
  assert.equal(badOriginRes.status, 403, 'Untrusted CORS origin must be rejected');

  const goodOriginRes = await apiReq('GET', '/health', { origin: 'https://campus-gpt-delta.vercel.app' });
  assert.equal(goodOriginRes.status, 200);
  assert.equal(goodOriginRes.headers.get('access-control-allow-origin'), 'https://campus-gpt-delta.vercel.app');

  // Trigger chat rate limit for User B (max 10/min; already made 2 calls)
  let hit429 = false;
  for (let i = 0; i < 12; i++) {
    const r = await apiReq('POST', '/chat', {
      token: 'token-user-b',
      body: { question: `Rate check ${i}` }
    });
    if (r.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Chat rate limiter must enforce 429 on excessive requests');

  // Account deletion requires exact confirmation
  const badDelAcct = await apiReq('DELETE', '/profile', {
    token: 'token-user-b',
    body: { confirmation: 'delete' }
  });
  assert.equal(badDelAcct.status, 400);

  const okDelAcct = await apiReq('DELETE', '/profile', {
    token: 'token-user-b',
    body: { confirmation: 'DELETE MY ACCOUNT' }
  });
  assert.equal(okDelAcct.status, 200);

  console.log('ALL 15 SECURITY, AUTHENTICATION, AND CROSS-USER ISOLATION TESTS PASSED');
} finally {
  server.close();
  try {
    const dbMod = await import(pathToFileURL(path.join(rootDir, 'backend/src/database/db.js')).href);
    dbMod.db.close();
  } catch {}
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
}
