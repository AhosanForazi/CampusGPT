import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const embeddingMod = await import(
  pathToFileURL(path.join(rootDir, 'backend/src/services/embeddingService.js')).href
);
const cacheStoreMod = await import(
  pathToFileURL(path.join(rootDir, 'backend/src/services/embeddingCacheStore.js')).href
);
const supabaseRagMod = await import(
  pathToFileURL(path.join(rootDir, 'backend/src/services/supabaseRag.js')).href
);

const {
  EXPECTED_EMBEDDING_DIMENSIONS,
  EXPECTED_EMBEDDING_MODEL,
  EmbeddingConfigError,
  EmbeddingQuotaError,
  QueryEmbeddingService,
  formatRetryDuration,
  normalizeQuestion,
  parseRetryDelaySeconds
} = embeddingMod;
const { PersistentEmbeddingCacheStore } = cacheStoreMod;
const { isSourceSpecificQuestion, supabaseRag } = supabaseRagMod;

function makeVector(dim = 768, fill = 0.05) {
  return Array.from({ length: dim }, (_, idx) => Number((fill + (idx % 5) * 0.001).toFixed(6)));
}

function makeCapturingLogger() {
  const logs = [];
  return {
    logs,
    info: (msg) => logs.push({ level: 'info', msg: String(msg) }),
    warn: (msg) => logs.push({ level: 'warn', msg: String(msg) }),
    error: (msg) => logs.push({ level: 'error', msg: String(msg) })
  };
}

/**
 * In-memory Supabase PostgREST mock implementing `query_embedding_cache` table semantics.
 */
function createMockSupabaseCacheClient() {
  const rows = new Map();
  let reads = 0;
  let upserts = 0;

  return {
    rows,
    getCounts: () => ({ reads, upserts }),
    from(table) {
      assert.equal(table, 'query_embedding_cache');
      return {
        select() {
          const filters = {};
          return {
            eq(col, val) {
              filters[col] = val;
              return this;
            },
            async maybeSingle() {
              reads += 1;
              const row = rows.get(filters.cache_key) || null;
              return { data: row ? { ...row } : null, error: null };
            }
          };
        },
        async upsert(record) {
          upserts += 1;
          rows.set(record.cache_key, { ...record });
          return { data: [record], error: null };
        },
        update(patch) {
          return {
            eq(col, val) {
              const target = col === 'cache_key' ? rows.get(val) : null;
              if (target) {
                rows.set(val, { ...target, ...patch });
              }
              return Promise.resolve({ data: null, error: null });
            }
          };
        }
      };
    }
  };
}

// 1. Question normalization (English + Bengali)
assert.equal(normalizeQuestion('  What   is   NSTU??? '), 'what is nstu');
assert.equal(normalizeQuestion('What is NSTU!'), normalizeQuestion('what is nstu'));
assert.equal(
  normalizeQuestion('  এনএসটিইউ   সমাবর্তন কবে?? '),
  normalizeQuestion('এনএসটিইউ সমাবর্তন কবে')
);

// 2. Question classifier: source-specific vs general questions
assert.equal(isSourceSpecificQuestion('What is NSTU?'), false);
assert.equal(isSourceSpecificQuestion('Tell me briefly about Noakhali Science and Technology University'), false);
assert.equal(isSourceSpecificQuestion('When is NSTU 3rd Convocation?'), true);
assert.equal(isSourceSpecificQuestion('What are the Research Cell grant policies?'), true);
assert.equal(isSourceSpecificQuestion('এনএসটিইউ ভর্তি নোটিশ কবে প্রকাশিত হয়েছে?'), true);

// 3. Model consistency & 768-dim enforcement (no silent switching)
assert.equal(EXPECTED_EMBEDDING_MODEL, 'gemini-embedding-001');
assert.equal(EXPECTED_EMBEDDING_DIMENSIONS, 768);
assert.throws(() => new QueryEmbeddingService({ model: 'text-embedding-004' }), EmbeddingConfigError);
assert.throws(() => new QueryEmbeddingService({ model: 'gemini-embedding-1.0' }), EmbeddingConfigError);
assert.throws(() => new QueryEmbeddingService({ model: 'gemini-embedding-001', dimensions: 384 }), EmbeddingConfigError);

// 4. Persistent L2 Supabase cache + L1 memory cache + restart survival (0 Gemini calls on cached queries)
{
  const mockSb = createMockSupabaseCacheClient();
  const logger1 = makeCapturingLogger();
  let geminiApiCalls = 0;

  const geminiClient = {
    models: {
      embedContent: async ({ model, contents, config }) => {
        geminiApiCalls += 1;
        assert.equal(model, 'gemini-embedding-001');
        assert.equal(config.outputDimensionality, 768);
        assert.equal(typeof contents, 'string');
        return { embeddings: [{ values: makeVector(768, 0.11) }] };
      }
    }
  };

  const store1 = new PersistentEmbeddingCacheStore({
    supabaseClient: mockSb,
    useSupabase: true,
    logger: logger1
  });
  const svc1 = new QueryEmbeddingService({
    aiClient: geminiClient,
    persistentStore: store1,
    model: 'gemini-embedding-001',
    logger: logger1
  });

  // First call: cache miss -> calls Gemini once & persists to Supabase cache
  const vMiss = await svc1.embedQuery('What is NSTU?');
  assert.equal(vMiss.length, 768);
  assert.equal(geminiApiCalls, 1);
  assert.equal(svc1.stats.cacheMisses, 1);
  assert.equal(mockSb.getCounts().upserts, 1);

  // Second call (normalized variant): hits L1 -> 0 DB reads, 0 Gemini calls
  const vL1Hit = await svc1.embedQuery('  what   is  nstu??? ');
  assert.deepEqual(vL1Hit, vMiss);
  assert.equal(geminiApiCalls, 1);
  assert.equal(svc1.stats.l1CacheHits, 1);
  assert.equal(mockSb.getCounts().reads, 1, 'L1 hit must not re-query persistent DB');

  // Simulated server restart / cold Render instance (empty L1, Gemini rigged to fail 429!)
  const logger2 = makeCapturingLogger();
  const store2 = new PersistentEmbeddingCacheStore({
    supabaseClient: mockSb,
    useSupabase: true,
    logger: logger2
  });
  const failingGeminiClient = {
    models: {
      embedContent: async () => {
        geminiApiCalls += 1;
        throw new Error('429 RESOURCE_EXHAUSTED: Gemini should NOT be called for persisted cached query!');
      }
    }
  };
  const svc2AfterRestart = new QueryEmbeddingService({
    aiClient: failingGeminiClient,
    persistentStore: store2,
    model: 'gemini-embedding-001',
    logger: logger2
  });

  const vL2Hit = await svc2AfterRestart.embedQuery('WHAT IS NSTU!');
  assert.deepEqual(vL2Hit, vMiss);
  assert.equal(geminiApiCalls, 1, 'Cached query after server restart must NOT call Gemini again');
  assert.equal(svc2AfterRestart.stats.l2CacheHits, 1);
  assert.equal(svc2AfterRestart.stats.apiCalls, 0);

  const l2LogText = logger2.logs.map((l) => l.msg).join('\n');
  assert.ok(l2LogText.includes('"event":"embedding_cache_hit"'));
  assert.ok(l2LogText.includes('"layer":"L2_supabase-postgres"'));
  assert.ok(!l2LogText.includes('WHAT IS NSTU'), 'Logs must not print raw user queries');
}

// 5. Real SQLite persistent cache test across two service instances (zero mocks on persistence)
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusgpt-cache-'));
  const tmpDbPath = path.join(tmpDir, 'test.db');
  try {
    const db = new DatabaseSync(tmpDbPath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS query_embedding_cache (
        cache_key TEXT PRIMARY KEY,
        normalized_question TEXT NOT NULL,
        embedding_model TEXT NOT NULL,
        dimensions INTEGER NOT NULL DEFAULT 768,
        embedding_json TEXT NOT NULL,
        hit_count INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        last_accessed_at TEXT NOT NULL,
        expires_at TEXT
      );
    `);

    let calls = 0;
    const svcA = new QueryEmbeddingService({
      aiClient: {
        models: {
          embedContent: async () => {
            calls += 1;
            return { embeddings: [{ values: makeVector(768, 0.22) }] };
          }
        }
      },
      persistentStore: new PersistentEmbeddingCacheStore({ sqliteDb: db, useSupabase: false }),
      logger: makeCapturingLogger()
    });

    const vecA = await svcA.embedQuery('Where is NSTU campus located?');
    assert.equal(calls, 1);

    const svcB = new QueryEmbeddingService({
      aiClient: {
        models: {
          embedContent: async () => {
            calls += 1;
            throw new Error('Should not be invoked on persistent SQLite cache hit');
          }
        }
      },
      persistentStore: new PersistentEmbeddingCacheStore({ sqliteDb: db, useSupabase: false }),
      logger: makeCapturingLogger()
    });

    const vecB = await svcB.embedQuery('where is   nstu campus located??');
    assert.deepEqual(vecB, vecA);
    assert.equal(calls, 1, 'Real SQLite persistent cache must serve repeat normalized query with 0 Gemini calls');
    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// 6. Concurrent request deduplication across L2 + Gemini
{
  const mockSb = createMockSupabaseCacheClient();
  let calls = 0;
  const svc = new QueryEmbeddingService({
    aiClient: {
      models: {
        embedContent: async () => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 20));
          return { embeddings: [{ values: makeVector(768, 0.33) }] };
        }
      }
    },
    persistentStore: new PersistentEmbeddingCacheStore({ supabaseClient: mockSb, useSupabase: true }),
    logger: makeCapturingLogger()
  });

  const results = await Promise.all([
    svc.embedQuery('Where is NSTU library?'),
    svc.embedQuery('where is   nstu library?!'),
    svc.embedQuery('WHERE IS NSTU LIBRARY'),
    svc.embedQuery('where is nstu library')
  ]);
  assert.equal(calls, 1, 'Concurrent identical normalized queries must trigger only 1 Gemini call');
  assert.equal(svc.stats.inflightCoalesced, 3);
  for (const vec of results) {
    assert.equal(vec.length, 768);
    assert.deepEqual(vec, results[0]);
  }
}

// 7. Missing Supabase migration degrades cleanly without crashing
{
  const logger = makeCapturingLogger();
  const missingTableSb = {
    from() {
      return {
        select() {
          return {
            eq() { return this; },
            async maybeSingle() {
              return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.query_embedding_cache'" } };
            }
          };
        },
        async upsert() {
          return { data: null, error: { code: '42P01', message: 'relation "query_embedding_cache" does not exist' } };
        }
      };
    }
  };
  let calls = 0;
  const svc = new QueryEmbeddingService({
    aiClient: {
      models: {
        embedContent: async () => {
          calls += 1;
          return { embeddings: [{ values: makeVector(768) }] };
        }
      }
    },
    persistentStore: new PersistentEmbeddingCacheStore({ supabaseClient: missingTableSb, useSupabase: true, logger }),
    logger
  });
  const vec = await svc.embedQuery('Test graceful degradation');
  assert.equal(vec.length, 768);
  assert.equal(calls, 1);
  assert.ok(svc.getDiagnostics().persistentCacheBackend.includes('migration-pending'));
}

// 8. HTTP 429 handling + controlled general fallback vs source-specific unavailable response
{
  assert.equal(
    parseRetryDelaySeconds({
      status: 429,
      message: '429 RESOURCE_EXHAUSTED embed_content_free_tier_requests limit 1000 model gemini-embedding-1.0 retryDelay: "72000s"'
    }),
    72000
  );
  assert.equal(formatRetryDuration(72000), '20 hours');

  const mockSb = createMockSupabaseCacheClient();
  const logger = makeCapturingLogger();
  let embedCalls = 0;
  const rateLimitedClient = {
    models: {
      embedContent: async ({ contents }) => {
        embedCalls += 1;
        if (contents.includes('Convocation')) {
          return { embeddings: [{ values: makeVector(768, 0.44) }] };
        }
        const err = new Error(
          JSON.stringify({
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Quota exceeded for embed_content_free_tier_requests, model: gemini-embedding-1.0',
              details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '72000s' }]
            }
          })
        );
        err.status = 429;
        throw err;
      }
    }
  };

  const svc = new QueryEmbeddingService({
    aiClient: rateLimitedClient,
    persistentStore: new PersistentEmbeddingCacheStore({ supabaseClient: mockSb, useSupabase: true, logger }),
    logger
  });

  // First convocation query succeeds & gets cached persistently
  await svc.embedQuery('When is NSTU 3rd Convocation?');
  assert.equal(embedCalls, 1);

  // Subsequent general query ("What is NSTU?") hits 429 during embedding -> triggers controlled general fallback
  let llmCalls = 0;
  const mockLlmClient = {
    models: {
      generateContent: async () => {
        llmCalls += 1;
        return {
          text: 'Noakhali Science and Technology University (NSTU) is a public university located in Noakhali, Bangladesh.'
        };
      }
    }
  };

  const generalRes = await supabaseRag.query({
    question: 'What is NSTU?',
    conversationId: 'conv-general-fallback',
    embeddingService: svc,
    supabaseClient: { rpc: () => { throw new Error('Should not query pgvector when embedding fails'); } },
    genAiClient: mockLlmClient
  });

  assert.equal(embedCalls, 2, 'Must NOT retry continuously on 429');
  assert.equal(llmCalls, 1, 'General question should use controlled fallback generation');
  assert.equal(generalRes.success, true);
  assert.equal(generalRes.isFallback, true);
  assert.equal(generalRes.quotaExhausted, true);
  assert.equal(generalRes.fallbackType, 'general_unverified');
  assert.deepEqual(generalRes.sources, [], 'General fallback must NEVER attach verified citations');
  assert.ok(generalRes.answer.includes('Unverified General Fallback Notice'));
  assert.ok(generalRes.answer.includes('not** verified'));

  // Source-specific uncached query during cooldown -> must NOT call Gemini embedding or general LLM fallback!
  const sourceRes = await supabaseRag.query({
    question: 'What are the latest NSTU Research Cell grant deadlines and official policy?',
    conversationId: 'conv-source-unavailable',
    embeddingService: svc,
    supabaseClient: { rpc: () => { throw new Error('Should not query pgvector during cooldown'); } },
    genAiClient: mockLlmClient
  });

  assert.equal(embedCalls, 2, 'Cooldown circuit breaker must block extra Gemini embedding calls');
  assert.equal(llmCalls, 1, 'Source-specific question must NOT invent answers via unverified LLM fallback');
  assert.equal(sourceRes.success, true);
  assert.equal(sourceRes.isFallback, true);
  assert.equal(sourceRes.quotaExhausted, true);
  assert.equal(sourceRes.fallbackType, 'retrieval_unavailable');
  assert.deepEqual(sourceRes.sources, []);
  assert.ok(sourceRes.answer.includes('Official Source Retrieval Temporarily Unavailable'));
  assert.ok(sourceRes.answer.includes('20 hours'));
  assert.ok(!sourceRes.answer.includes('RESOURCE_EXHAUSTED'));

  // Meanwhile, the ALREADY CACHED convocation question continues working normally with RAG even during 429 cooldown!
  const cachedConvocationRes = await supabaseRag.query({
    question: 'when is nstu 3rd convocation???',
    conversationId: 'conv-cached-ok',
    embeddingService: svc,
    supabaseClient: {
      rpc: async (fn, params) => {
        assert.equal(fn, 'match_nstu_chunks');
        assert.equal(params.query_embedding.length, 768);
        return {
          data: [{
            id: 'conv-1',
            document_id: 'doc-conv',
            document_name: 'NSTU Convocations',
            page_number: 1,
            similarity: 0.91,
            content: 'The 3rd Convocation will be held on 24 January 2027.',
            source_url: 'https://convocation.nstu.edu.bd/',
            source_type: 'webpage',
            category: 'Convocation'
          }],
          error: null
        };
      }
    },
    genAiClient: {
      models: {
        generateContent: async () => ({
          text: 'The 3rd Convocation will be held on **24 January 2027** [Source 1].<followups>["Where is the venue?"]</followups>'
        })
      }
    }
  });

  assert.equal(embedCalls, 2, 'Cached convocation query must NOT call Gemini embedding during cooldown');
  assert.equal(cachedConvocationRes.isFallback, false);
  assert.equal(cachedConvocationRes.sources.length, 1);

  // Verify structured quota monitoring metrics & logs
  const diag = svc.getDiagnostics();
  assert.equal(diag.stats.rateLimitErrors, 1);
  assert.equal(diag.stats.cooldownBlockedCalls, 1);
  assert.equal(diag.stats.fallbackGeneralUnverified, 1);
  assert.equal(diag.stats.fallbackRetrievalUnavailable, 1);
  assert.equal(diag.lastReportedQuotaModel, 'gemini-embedding-1.0');
  assert.equal(diag.lastQuotaMetric, 'embed_content_free_tier_requests');
}

// 9. Verify no corpus sync or bulk embedding during chat requests
{
  const chatFiles = [
    'backend/src/controllers/chatController.js',
    'backend/src/services/supabaseRag.js',
    'backend/src/services/embeddingService.js',
    'backend/src/services/embeddingCacheStore.js',
    'rag-service/app/routes/query.py',
    'rag-service/app/services/pipeline.py'
  ];
  for (const relPath of chatFiles) {
    const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
    assert.ok(!content.includes('sync_supabase'), `${relPath} must never import or call sync_supabase`);
  }
}

console.log('ALL PERSISTENT CACHE, DEDUP, 429 HANDLING, AND CONTROLLED FALLBACK TESTS PASSED');
