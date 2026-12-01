import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { config } from '../config/env.js';
import { PersistentEmbeddingCacheStore } from './embeddingCacheStore.js';

export const EXPECTED_EMBEDDING_MODEL = 'gemini-embedding-001';
export const EXPECTED_EMBEDDING_DIMENSIONS = 768;

const DEFAULT_CACHE_MAX_SIZE = 500;
const DEFAULT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days for normalized query vectors
const DEFAULT_429_COOLDOWN_SECONDS = 60;
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export class EmbeddingQuotaError extends Error {
  constructor(message, {
    retryAfterSeconds = DEFAULT_429_COOLDOWN_SECONDS,
    quotaMetric = null,
    reportedModel = null
  } = {}) {
    super(message);
    this.name = 'EmbeddingQuotaError';
    this.statusCode = 429;
    this.isQuotaError = true;
    this.retryAfterSeconds = retryAfterSeconds;
    this.quotaMetric = quotaMetric;
    this.reportedModel = reportedModel;
  }
}

export class EmbeddingConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmbeddingConfigError';
    this.statusCode = 500;
  }
}

/**
 * Normalizes a user question for deterministic cache keys without losing semantic content
 * across English and Bengali/Unicode queries.
 */
export function normalizeQuestion(question) {
  return String(question ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[?!.।]+$/g, '')
    .trim()
    .toLowerCase();
}

export function buildQueryCacheKey(normalizedQuestion, model = EXPECTED_EMBEDDING_MODEL, dimensions = EXPECTED_EMBEDDING_DIMENSIONS) {
  const digest = crypto
    .createHash('sha256')
    .update(`${model}:${dimensions}:${normalizedQuestion}`, 'utf8')
    .digest('hex');
  return `${model}:${dimensions}:${digest}`;
}

function shortHash(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
}

/**
 * Extracts error details from Google GenAI SDK exceptions, nested objects, or JSON payloads.
 */
export function extractErrorMessage(err) {
  if (!err) return '';
  const parts = [];
  if (typeof err === 'string') parts.push(err);
  if (err.message) parts.push(String(err.message));
  if (err.details) {
    parts.push(typeof err.details === 'string' ? err.details : JSON.stringify(err.details));
  }
  if (err.error) {
    parts.push(typeof err.error === 'string' ? err.error : JSON.stringify(err.error));
  }
  if (err.response?.data) {
    parts.push(typeof err.response.data === 'string' ? err.response.data : JSON.stringify(err.response.data));
  }
  return parts.join(' ');
}

export function isQuotaOrRateLimitError(err) {
  if (!err) return false;
  if (err.isQuotaError) return true;
  const code = Number(err.status ?? err.statusCode ?? err.code ?? err.response?.status ?? 0);
  if (code === 429) return true;
  const text = extractErrorMessage(err).toUpperCase();
  return (
    text.includes('429') ||
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('EMBED_CONTENT_FREE_TIER') ||
    text.includes('QUOTA') ||
    text.includes('RATE_LIMIT')
  );
}

/**
 * Parses Google Gemini RetryInfo (`retryDelay`), `Retry-After` HTTP headers, or human-readable
 * durations (`"retry in 41.2s"`, `"approximately 20 hours"`, `"72000s"`) into seconds.
 */
export function parseRetryDelaySeconds(err) {
  const retryAfterHeader =
    err?.response?.headers?.['retry-after'] ??
    err?.response?.headers?.['Retry-After'] ??
    err?.headers?.['retry-after'];
  if (retryAfterHeader !== undefined && retryAfterHeader !== null) {
    const numeric = Number(String(retryAfterHeader).trim());
    if (Number.isFinite(numeric) && numeric >= 0) {
      return numeric;
    }
  }

  const raw = extractErrorMessage(err);

  const jsonSeconds = raw.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i);
  if (jsonSeconds) {
    return Number(jsonSeconds[1]);
  }

  const retryHours = raw.match(/retry(?:\s+delay)?(?:\s+in)?\s*(?:approximately|approx\.?|about|~)?\s*(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i);
  if (retryHours) {
    return Math.round(Number(retryHours[1]) * 3600);
  }

  const retryMinutes = raw.match(/retry(?:\s+delay)?(?:\s+in)?\s*(?:approximately|approx\.?|about|~)?\s*(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i);
  if (retryMinutes) {
    return Math.round(Number(retryMinutes[1]) * 60);
  }

  const retrySeconds = raw.match(/retry(?:\s+delay)?(?:\s+in)?\s*(?:approximately|approx\.?|about|~)?\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/i);
  if (retrySeconds) {
    return Number(retrySeconds[1]);
  }

  return null;
}

export function extractQuotaMetadata(err) {
  const raw = extractErrorMessage(err);
  const metricMatch = raw.match(/(embed_content_[a-z0-9_]+|generativelanguage\.googleapis\.com\/[a-z0-9_]+)/i);
  const modelMatch = raw.match(/(?:model|quota_metric_model|gemini-embedding)[":=\s/]*((?:models\/)?gemini-embedding-[a-z0-9.-]+)/i);

  return {
    quotaMetric: metricMatch ? metricMatch[1] : null,
    reportedModel: modelMatch ? modelMatch[1].replace(/^models\//, '') : null
  };
}

export function formatRetryDuration(seconds) {
  const safe = Math.max(1, Math.ceil(Number(seconds) || DEFAULT_429_COOLDOWN_SECONDS));
  if (safe >= 3600) {
    const hours = Math.floor(safe / 3600);
    const mins = Math.round((safe % 3600) / 60);
    return mins > 0
      ? `${hours} hour${hours > 1 ? 's' : ''} ${mins} minute${mins > 1 ? 's' : ''}`
      : `${hours} hour${hours > 1 ? 's' : ''}`;
  }
  if (safe >= 60) {
    const mins = Math.ceil(safe / 60);
    return `${mins} minute${mins > 1 ? 's' : ''}`;
  }
  return `${safe} second${safe > 1 ? 's' : ''}`;
}

export function validateEmbeddingModelConsistency(configuredModel, { allowModelOverride = false } = {}) {
  const model = String(configuredModel || '').trim().replace(/^models\//, '');
  if (!model) {
    throw new EmbeddingConfigError(
      `GEMINI_EMBEDDING_MODEL is empty; expected '${EXPECTED_EMBEDDING_MODEL}' to match existing 768-dimensional Supabase vectors.`
    );
  }
  if (model !== EXPECTED_EMBEDDING_MODEL && !allowModelOverride) {
    throw new EmbeddingConfigError(
      `Embedding model mismatch: configured '${model}', but existing Supabase vectors require '${EXPECTED_EMBEDDING_MODEL}' (${EXPECTED_EMBEDDING_DIMENSIONS}-dim). ` +
      'Do not silently switch models without verifying compatibility and re-embedding the corpus.'
    );
  }
  return model;
}

export class QueryEmbeddingService {
  constructor({
    aiClient = null,
    persistentStore = null,
    model = config.geminiEmbeddingModel,
    dimensions = EXPECTED_EMBEDDING_DIMENSIONS,
    maxCacheSize = DEFAULT_CACHE_MAX_SIZE,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    allowModelOverride = false,
    nowFn = () => Date.now(),
    logger = console
  } = {}) {
    this._aiClient = aiClient;
    this._persistentStore = persistentStore || new PersistentEmbeddingCacheStore({ logger });
    this.model = validateEmbeddingModelConsistency(model, { allowModelOverride });
    if (Number(dimensions) !== EXPECTED_EMBEDDING_DIMENSIONS) {
      throw new EmbeddingConfigError(
        `Invalid embedding dimensions (${dimensions}); Supabase pgvector schema requires ${EXPECTED_EMBEDDING_DIMENSIONS}.`
      );
    }
    this.dimensions = EXPECTED_EMBEDDING_DIMENSIONS;
    this.maxCacheSize = maxCacheSize;
    this.cacheTtlMs = cacheTtlMs;
    this._now = nowFn;
    this._logger = logger;

    this._cache = new Map();
    this._inFlight = new Map();
    this._cooldownUntilMs = 0;
    this._lastQuotaMeta = null;
    this._lastQuotaErrorAt = null;

    this.stats = {
      requestsTotal: 0,
      l1CacheHits: 0,
      l2CacheHits: 0,
      cacheHits: 0,
      cacheMisses: 0,
      inflightCoalesced: 0,
      apiCalls: 0,
      rateLimitErrors: 0,
      cooldownBlockedCalls: 0,
      fallbackGeneralUnverified: 0,
      fallbackRetrievalUnavailable: 0
    };
  }

  _logEvent(level, payload) {
    const line = `[EmbeddingMonitor] ${JSON.stringify({
      ts: new Date(this._now()).toISOString(),
      model: this.model,
      dimensions: this.dimensions,
      ...payload
    })}`;
    if (level === 'warn') this._logger.warn(line);
    else if (level === 'error') this._logger.error(line);
    else this._logger.info(line);
  }

  _getClient() {
    if (this._aiClient) return this._aiClient;
    if (!config.geminiApiKey) {
      throw new EmbeddingConfigError('GEMINI_API_KEY is not configured.');
    }
    this._aiClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
    return this._aiClient;
  }

  _getL1Cached(cacheKey) {
    const entry = this._cache.get(cacheKey);
    if (!entry) return null;
    if (this._now() >= entry.expiresAt) {
      this._cache.delete(cacheKey);
      return null;
    }
    this._cache.delete(cacheKey);
    this._cache.set(cacheKey, entry);
    return entry.vector;
  }

  _setL1Cached(cacheKey, vector) {
    if (this.maxCacheSize <= 0) return;
    if (this._cache.has(cacheKey)) {
      this._cache.delete(cacheKey);
    } else if (this._cache.size >= this.maxCacheSize) {
      const oldestKey = this._cache.keys().next().value;
      if (oldestKey !== undefined) {
        this._cache.delete(oldestKey);
      }
    }
    this._cache.set(cacheKey, {
      vector,
      expiresAt: this._now() + this.cacheTtlMs
    });
  }

  recordFallbackEvent(fallbackType) {
    if (fallbackType === 'general_unverified') {
      this.stats.fallbackGeneralUnverified += 1;
    } else {
      this.stats.fallbackRetrievalUnavailable += 1;
    }
    this._logEvent('warn', {
      event: 'rag_fallback_activated',
      fallbackType,
      cooldownRemainingSeconds: this.getCooldownRemainingSeconds()
    });
  }

  getCooldownRemainingSeconds() {
    const remainingMs = this._cooldownUntilMs - this._now();
    return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  }

  getDiagnostics() {
    const totalCacheHits = this.stats.l1CacheHits + this.stats.l2CacheHits;
    const hitRate = this.stats.requestsTotal > 0
      ? Math.round((totalCacheHits / this.stats.requestsTotal) * 10000) / 100
      : 0;
    const cooldownRemainingSeconds = this.getCooldownRemainingSeconds();

    return {
      model: this.model,
      dimensions: this.dimensions,
      persistentCacheBackend: this._persistentStore.getBackendName(),
      cacheSize: this._cache.size,
      maxCacheSize: this.maxCacheSize,
      cacheHitRatePercent: hitRate,
      cooldownActive: cooldownRemainingSeconds > 0,
      cooldownRemainingSeconds,
      cooldownUntil: cooldownRemainingSeconds > 0 ? new Date(this._cooldownUntilMs).toISOString() : null,
      lastQuotaErrorAt: this._lastQuotaErrorAt,
      lastQuotaMetric: this._lastQuotaMeta?.quotaMetric || null,
      lastReportedQuotaModel: this._lastQuotaMeta?.reportedModel || null,
      stats: { ...this.stats }
    };
  }

  clearMemoryState() {
    this._cache.clear();
    this._inFlight.clear();
    this._cooldownUntilMs = 0;
    this._lastQuotaMeta = null;
    this._lastQuotaErrorAt = null;
  }

  clearState() {
    this.clearMemoryState();
  }

  async embedQuery(question) {
    const rawQuestion = String(question ?? '').trim();
    if (!rawQuestion) {
      throw new Error('Cannot embed an empty question.');
    }

    const normalized = normalizeQuestion(rawQuestion) || rawQuestion.toLowerCase();
    const qHash = shortHash(normalized);
    const cacheKey = buildQueryCacheKey(normalized, this.model, this.dimensions);
    this.stats.requestsTotal += 1;

    // 1. L1 in-memory cache check (instant, survives quota cooldown)
    const l1Vector = this._getL1Cached(cacheKey);
    if (l1Vector) {
      this.stats.l1CacheHits += 1;
      this.stats.cacheHits += 1;
      this._logEvent('info', {
        event: 'embedding_cache_hit',
        layer: 'L1_memory',
        queryHash: qHash,
        chars: rawQuestion.length
      });
      return l1Vector;
    }

    // 2. Concurrent request deduplication BEFORE L2 lookup & Gemini API call
    if (this._inFlight.has(cacheKey)) {
      this.stats.inflightCoalesced += 1;
      this._logEvent('info', {
        event: 'embedding_inflight_dedup',
        queryHash: qHash
      });
      return this._inFlight.get(cacheKey);
    }

    const promise = (async () => {
      const startMs = this._now();

      // 3. L2 persistent cache check (PostgreSQL/Supabase or SQLite — survives restarts & quota cooldown!)
      const l2Vector = await this._persistentStore.get(cacheKey, this.model, this.dimensions, this._now());
      if (l2Vector) {
        this.stats.l2CacheHits += 1;
        this.stats.cacheHits += 1;
        this._setL1Cached(cacheKey, l2Vector);
        this._logEvent('info', {
          event: 'embedding_cache_hit',
          layer: `L2_${this._persistentStore.getBackendName()}`,
          queryHash: qHash,
          latencyMs: Math.max(0, this._now() - startMs)
        });
        return l2Vector;
      }

      // 4. Cooldown circuit breaker — never hammer Gemini continuously after HTTP 429
      const cooldownRemaining = this.getCooldownRemainingSeconds();
      if (cooldownRemaining > 0) {
        this.stats.cooldownBlockedCalls += 1;
        this._logEvent('warn', {
          event: 'embedding_cooldown_blocked',
          queryHash: qHash,
          retryAfterSeconds: cooldownRemaining,
          quotaMetric: this._lastQuotaMeta?.quotaMetric || null,
          reportedModel: this._lastQuotaMeta?.reportedModel || null
        });
        throw new EmbeddingQuotaError(
          `Gemini Embedding API quota temporarily unavailable. Please retry in approximately ${formatRetryDuration(cooldownRemaining)}.`,
          {
            retryAfterSeconds: cooldownRemaining,
            quotaMetric: this._lastQuotaMeta?.quotaMetric || null,
            reportedModel: this._lastQuotaMeta?.reportedModel || null
          }
        );
      }

      this.stats.cacheMisses += 1;
      const ai = this._getClient();
      this.stats.apiCalls += 1;

      try {
        const embedRes = await ai.models.embedContent({
          model: this.model,
          contents: rawQuestion,
          config: { outputDimensionality: this.dimensions }
        });

        const vector = embedRes?.embeddings?.[0]?.values;
        if (!Array.isArray(vector) || vector.length !== this.dimensions) {
          throw new Error(
            `Invalid query embedding dimension: expected ${this.dimensions}, got ${Array.isArray(vector) ? vector.length : 0}.`
          );
        }

        const latencyMs = Math.max(0, this._now() - startMs);
        this._setL1Cached(cacheKey, vector);
        await this._persistentStore.set({
          cacheKey,
          normalizedQuestion: normalized,
          model: this.model,
          dimensions: this.dimensions,
          vector,
          expiresAtIso: new Date(this._now() + this.cacheTtlMs).toISOString(),
          nowMs: this._now()
        });

        this._logEvent('info', {
          event: 'embedding_api_success',
          queryHash: qHash,
          latencyMs,
          l1CacheSize: this._cache.size,
          persistentBackend: this._persistentStore.getBackendName()
        });
        return vector;
      } catch (err) {
        if (isQuotaOrRateLimitError(err)) {
          this.stats.rateLimitErrors += 1;
          const parsedDelay = parseRetryDelaySeconds(err);
          const retryAfterSeconds = Math.max(1, Math.ceil(parsedDelay ?? DEFAULT_429_COOLDOWN_SECONDS));
          const cooldownMs = Math.min(MAX_COOLDOWN_MS, retryAfterSeconds * 1000);
          this._cooldownUntilMs = this._now() + cooldownMs;

          const meta = extractQuotaMetadata(err);
          this._lastQuotaMeta = meta;
          this._lastQuotaErrorAt = new Date(this._now()).toISOString();

          this._logEvent('warn', {
            event: 'embedding_quota_exhausted',
            statusCode: 429,
            queryHash: qHash,
            quotaMetric: meta.quotaMetric || 'unknown',
            reportedModel: meta.reportedModel || 'unknown',
            retryAfterSeconds,
            cooldownUntil: new Date(this._cooldownUntilMs).toISOString()
          });

          throw new EmbeddingQuotaError(
            `Gemini Embedding API daily/rate quota reached. Please retry in approximately ${formatRetryDuration(retryAfterSeconds)}.`,
            {
              retryAfterSeconds,
              quotaMetric: meta.quotaMetric,
              reportedModel: meta.reportedModel
            }
          );
        }

        this._logEvent('error', {
          event: 'embedding_api_error',
          queryHash: qHash,
          errorName: err?.name || 'Error',
          errorMessage: String(err?.message || '').slice(0, 200)
        });
        throw err;
      } finally {
        this._inFlight.delete(cacheKey);
      }
    })();

    this._inFlight.set(cacheKey, promise);
    return promise;
  }
}

export const queryEmbeddingService = new QueryEmbeddingService();
