import express from 'express';
import cors from 'cors';
import { config } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import chatRoutes from './routes/chatRoutes.js';
import documentRoutes from './routes/documentRoutes.js';
import healthRoutes from './routes/healthRoutes.js';

const app = express();

// Middleware
app.use(cors({
  origin: '*', // Allow all origins for local development
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// API Routes
app.use('/api', chatRoutes);
app.use('/api', documentRoutes);
app.use('/api', healthRoutes);

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    service: 'CampusGPT Backend API',
    status: 'online',
    version: '1.0.0',
    endpoints: [
      '/api/chat',
      '/api/chat/history',
      '/api/documents',
      '/api/health'
    ]
  });
});

// Centralized error handling
app.use(errorHandler);

// Start server
app.listen(config.port, () => {
  console.log(`========================================================`);
  console.log(`🚀 CampusGPT Backend running on port ${config.port}`);
  console.log(`🗄️  RAG & Storage Mode: ${config.useSupabase ? 'Supabase + pgvector (Production)' : `Local Python RAG (${config.ragServiceUrl}) + SQLite`}`);
  console.log(`🧠 AI Model: ${config.geminiModel} (Key configured: ${config.hasGeminiKey})`);
  console.log(`========================================================`);
});

export default app;
