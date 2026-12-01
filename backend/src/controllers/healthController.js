import { store } from '../database/store.js';
import { ragClient } from '../services/ragClient.js';
import { supabaseRag } from '../services/supabaseRag.js';
import { config } from '../config/env.js';

export const healthController = {
  async getHealth(req, res) {
    const ragHealth = config.useSupabase
      ? await supabaseRag.getHealth()
      : await ragClient.getHealth();

    const dbHealth = await store.checkHealth();
    const overallHealthy = ragHealth.status === 'healthy' && dbHealth.status === 'healthy';

    res.json({
      status: overallHealthy ? 'healthy' : 'degraded',
      version: '2.1.0',
      commitRef: process.env.RENDER_GIT_COMMIT || 'local',
      authEndpointsMounted: true,
      mode: config.useSupabase ? 'supabase-pgvector' : 'local-chroma',
      nodeBackend: {
        status: 'online',
        uptime: process.uptime(),
        environment: config.nodeEnv
      },
      sqliteDatabase: dbHealth,
      ragService: ragHealth,
      aiModel: {
        configured: config.hasGeminiKey || Boolean(ragHealth.geminiConfigured),
        modelName: config.geminiModel
      }
    });
  },

  async clearMyChats(req, res, next) {
    try {
      await store.clearUserChats(req.user.id);
      res.json({
        success: true,
        message: 'Your conversation history has been cleared.'
      });
    } catch (err) {
      next(err);
    }
  },

  async clearVectorDatabase(req, res, next) {
    try {
      if (config.useSupabase || config.nodeEnv === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Clearing vector knowledge base is disabled via API in production.'
        });
      }
      const ragRes = await ragClient.clearVectorStore();
      const { db } = await import('../database/db.js');
      db.prepare('UPDATE documents SET chunks_count = 0').run();
      res.json({
        success: true,
        message: 'Vector database cleared successfully.',
        details: ragRes
      });
    } catch (err) {
      next(err);
    }
  }
};
