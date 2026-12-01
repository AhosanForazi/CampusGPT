import { config } from '../config/env.js';

const DEFAULT_PRODUCTION_ORIGINS = [
  'https://campus-gpt-delta.vercel.app'
];

const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173'
];

export function sanitizeText(value, maxLength = 2000) {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function isValidIdentifier(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(id.trim());
}

export function getAllowedOrigins(envConfig = config) {
  const origins = new Set(DEFAULT_PRODUCTION_ORIGINS);
  if (envConfig.clientUrl) {
    origins.add(envConfig.clientUrl.replace(/\/+$/, ''));
  }
  for (const extra of envConfig.allowedOrigins || []) {
    if (extra) origins.add(extra.replace(/\/+$/, ''));
  }
  if (envConfig.nodeEnv !== 'production') {
    for (const dev of DEV_ORIGINS) {
      origins.add(dev);
    }
  } else {
    // Also allow explicit localhost testing only if configured as CLIENT_URL/ALLOWED_ORIGINS,
    // plus keep standard local Vite port if explicitly enabled
    for (const dev of ['http://localhost:5173']) {
      origins.add(dev);
    }
  }
  return origins;
}

export function buildCorsOptions(envConfig = config) {
  const allowed = getAllowedOrigins(envConfig);
  return {
    origin(origin, callback) {
      // Allow requests without Origin header (server health checks, CLI/native requests)
      if (!origin) {
        return callback(null, true);
      }
      const normalized = origin.replace(/\/+$/, '');
      if (allowed.has(normalized)) {
        return callback(null, true);
      }
      const err = new Error('Origin not allowed by CORS policy.');
      err.statusCode = 403;
      return callback(err, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 600
  };
}

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

  if (config.nodeEnv === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (req.path.startsWith('/api/chat') || req.path.startsWith('/api/profile')) {
    res.setHeader('Cache-Control', 'no-store');
  }

  next();
}

export function createRateLimiter({
  windowMs = 60_000,
  max = 60,
  keyPrefix = 'rl',
  message = 'Too many requests. Please slow down and try again shortly.'
} = {}) {
  const hits = new Map();

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const subject = req.user?.id || req.ip || req.headers['x-forwarded-for'] || 'anonymous';
    const key = `${keyPrefix}:${subject}`;

    let bucket = hits.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      hits.set(key, bucket);
    }

    bucket.count += 1;

    // Periodic pruning to avoid unbounded memory growth
    if (hits.size > 5000) {
      for (const [k, b] of hits.entries()) {
        if (now >= b.resetAt) hits.delete(k);
      }
    }

    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: message,
        retryAfterSeconds: retryAfterSec
      });
    }

    return next();
  };
}
