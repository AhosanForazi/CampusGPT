import express from 'express';
import cors from 'cors';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config } from './config/env.js';
import { createChatRouter } from './routes/chatRoutes.js';
import { createDocumentRouter } from './routes/documentRoutes.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createProfileRouter } from './routes/profileRoutes.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createAuthMiddleware, verifySupabaseAccessToken } from './middleware/auth.js';
import { buildCorsOptions, createRateLimiter, securityHeaders } from './middleware/security.js';

export function createApp({
  verifyTokenFn = verifySupabaseAccessToken,
  chatRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyPrefix: 'chat',
    message: 'Too many chat requests. Please wait a minute and try again.'
  }),
  authActionRateLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 20,
    keyPrefix: 'auth-action',
    message: 'Too many account requests. Please try again later.'
  }),
  apiRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    keyPrefix: 'api',
    message: 'Too many API requests. Please slow down.'
  }),
  ragOverride = null,
  authProxy = undefined
} = {}) {
  const app = express();
  const requireAuth = createAuthMiddleware({ verifyTokenFn });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  if (!config.useSupabase) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  }

  app.use(securityHeaders);
  app.use(cors(buildCorsOptions(config)));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use('/api', apiRateLimiter);

  app.get('/', (req, res) => {
    res.json({
      service: 'CampusGPT Backend API',
      status: 'online',
      version: '2.0.0',
      authRequired: true,
      endpoints: ['/api/chat', '/api/chat/history', '/api/profile', '/api/documents', '/api/health']
    });
  });

  app.use('/api', createAuthRouter({ requireAuth, authActionRateLimiter, authProxy }));
  app.use('/api', createChatRouter({ requireAuth, chatRateLimiter, ragOverride }));
  app.use('/api', createProfileRouter({ requireAuth, authActionRateLimiter }));
  app.use('/api', createDocumentRouter({ requireAuth }));
  app.use('/api', createHealthRouter({ requireAuth }));

  app.use((req, res) => {
    res.status(404).json({ success: false, error: 'Endpoint not found.' });
  });

  app.use(errorHandler);
  return app;
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectExecution) {
  const app = createApp();
  app.listen(config.port, () => {
    console.log('======================================================');
    console.log(` CampusGPT Backend Server running on port ${config.port}`);
    console.log(` Storage/RAG Mode: ${config.useSupabase ? 'Supabase pgvector + Auth' : 'Local SQLite + FastAPI RAG'}`);
    console.log(` Environment: ${config.nodeEnv}`);
    console.log('======================================================');
  });
}
