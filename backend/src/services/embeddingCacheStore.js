import { config } from '../config/env.js';
import { getSupabase } from '../database/store.js';

export const EXPECTED_CACHE_DIMENSIONS = 768;

export function parseVectorValue(raw) {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number);
    return nums.every(Number.isFinite) ? nums : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const nums = parsed.map(Number);
        return nums.every(Number.isFinite) ? nums : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function formatVectorValue(vec) {
  if (!Array.isArray(vec) || vec.length !== EXPECTED_CACHE_DIMENSIONS) {
    throw new Error(
      `Invalid vector dimension for persistent cache: expected ${EXPECTED_CACHE_DIMENSIONS}, got ${Array.isArray(vec) ? vec.length : 0}`
    );
  }
  return `[${vec.map((n) => Number(n)).join(',')}]`;
}

function isMissingTableError(err) {
  const msg = String(err?.message || err?.details || err || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('query_embedding_cache') && (msg.includes('does not exist') || msg.includes('could not find'))
  );
}

/**
 * Persistent L2 query embedding cache backed by Supabase PostgreSQL (`query_embedding_cache`)
 * in production or SQLite in local mode. Degrades safely to L1-only if migration has not run.
 */
export class PersistentEmbeddingCacheStore {
  constructor({
    supabaseClient = null,
    sqliteDb = null,
    useSupabase = config.useSupabase,
    logger = console
  } = {}) {
    this._supabaseClient = supabaseClient;
    this._sqliteDb = sqliteDb;
    this._useSupabase = useSupabase;
    this._logger = logger;
    this._supabaseTableMissing = false;
    this._warnedMissingTable = false;
  }

  getBackendName() {
    if (this._useSupabase || this._supabaseClient) {
      return this._supabaseTableMissing ? 'memory-only (migration-pending)' : 'supabase-postgres';
    }
    return 'sqlite';
  }

  _getSupabase() {
    if (this._supabaseClient) return this._supabaseClient;
    return getSupabase();
  }

  async _getSqlite() {
    if (this._sqliteDb) return this._sqliteDb;
    const mod = await import('../database/db.js');
    this._sqliteDb = mod.db;
    return this._sqliteDb;
  }

  _handleMissingTable(err) {
    if (!isMissingTableError(err)) return false;
    this._supabaseTableMissing = true;
    if (!this._warnedMissingTable) {
      this._warnedMissingTable = true;
      this._logger.warn(
        JSON.stringify({
          event: 'embedding_cache_migration_pending',
          table: 'query_embedding_cache',
          action: 'Run supabase/migrations/001_query_embedding_cache.sql in Supabase SQL Editor to enable persistent cross-restart caching.'
        })
      );
    }
    return true;
  }

  async get(cacheKey, expectedModel, expectedDimensions = EXPECTED_CACHE_DIMENSIONS, nowMs = Date.now()) {
    try {
      if (this._useSupabase || this._supabaseClient) {
        if (this._supabaseTableMissing) return null;
        const sb = this._getSupabase();
        if (!sb) return null;

        const { data, error } = await sb
          .from('query_embedding_cache')
          .select('cache_key, embedding_model, dimensions, embedding, expires_at, hit_count')
          .eq('cache_key', cacheKey)
          .maybeSingle();

        if (error) {
          if (this._handleMissingTable(error)) return null;
          throw error;
        }
        if (!data) return null;
        if (data.embedding_model !== expectedModel || Number(data.dimensions) !== expectedDimensions) {
          return null;
        }
        if (data.expires_at && Date.parse(data.expires_at) <= nowMs) {
          return null;
        }

        const vector = parseVectorValue(data.embedding);
        if (!vector || vector.length !== expectedDimensions) {
          return null;
        }

        // Best-effort access counter update (non-blocking)
        sb.from('query_embedding_cache')
          .update({
            hit_count: Number(data.hit_count || 1) + 1,
            last_accessed_at: new Date(nowMs).toISOString()
          })
          .eq('cache_key', cacheKey)
          .then(() => {}, () => {});

        return vector;
      }

      const db = await this._getSqlite();
      const row = db
        .prepare(
          `SELECT embedding_model, dimensions, embedding_json, expires_at, hit_count
           FROM query_embedding_cache WHERE cache_key = ?`
        )
        .get(cacheKey);
      if (!row) return null;
      if (row.embedding_model !== expectedModel || Number(row.dimensions) !== expectedDimensions) {
        return null;
      }
      if (row.expires_at && Date.parse(row.expires_at) <= nowMs) {
        db.prepare('DELETE FROM query_embedding_cache WHERE cache_key = ?').run(cacheKey);
        return null;
      }
      const vector = parseVectorValue(row.embedding_json);
      if (!vector || vector.length !== expectedDimensions) {
        return null;
      }

      db.prepare(
        'UPDATE query_embedding_cache SET hit_count = ?, last_accessed_at = ? WHERE cache_key = ?'
      ).run(Number(row.hit_count || 1) + 1, new Date(nowMs).toISOString(), cacheKey);

      return vector;
    } catch (err) {
      this._logger.warn(
        JSON.stringify({
          event: 'embedding_cache_read_error',
          backend: this.getBackendName(),
          error: err?.message || 'Unknown error'
        })
      );
      return null;
    }
  }

  async set({ cacheKey, normalizedQuestion, model, dimensions = EXPECTED_CACHE_DIMENSIONS, vector, expiresAtIso = null, nowMs = Date.now() }) {
    try {
      const vecStr = formatVectorValue(vector);
      const nowIso = new Date(nowMs).toISOString();

      if (this._useSupabase || this._supabaseClient) {
        if (this._supabaseTableMissing) return false;
        const sb = this._getSupabase();
        if (!sb) return false;

        const { error } = await sb
          .from('query_embedding_cache')
          .upsert(
            {
              cache_key: cacheKey,
              normalized_question: normalizedQuestion,
              embedding_model: model,
              dimensions,
              embedding: vecStr,
              hit_count: 1,
              created_at: nowIso,
              last_accessed_at: nowIso,
              expires_at: expiresAtIso
            },
            { onConflict: 'cache_key' }
          );

        if (error) {
          if (this._handleMissingTable(error)) return false;
          throw error;
        }
        return true;
      }

      const db = await this._getSqlite();
      db.prepare(
        `INSERT INTO query_embedding_cache
          (cache_key, normalized_question, embedding_model, dimensions, embedding_json, hit_count, created_at, last_accessed_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
          embedding_json = excluded.embedding_json,
          last_accessed_at = excluded.last_accessed_at,
          expires_at = excluded.expires_at`
      ).run(cacheKey, normalizedQuestion, model, dimensions, vecStr, nowIso, nowIso, expiresAtIso);

      return true;
    } catch (err) {
      this._logger.warn(
        JSON.stringify({
          event: 'embedding_cache_write_error',
          backend: this.getBackendName(),
          error: err?.message || 'Unknown error'
        })
      );
      return false;
    }
  }
}
