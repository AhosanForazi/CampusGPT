import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root or local
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config(); // fallback

const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
const supabaseServiceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

export const config = {
  port: parseInt(process.env.PORT || '5000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  ragServiceUrl: process.env.RAG_SERVICE_URL || 'http://localhost:8000',
  sqliteDbPath: process.env.SQLITE_DB_PATH || './data/database/campusgpt.db',
  uploadDir: process.env.UPLOAD_DIR || './data/uploads',
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
  hasGeminiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
  supabaseUrl,
  supabaseServiceKey,
  useSupabase: Boolean(supabaseUrl && supabaseServiceKey),
  topK: parseInt(process.env.TOP_K || '6', 10),
  supabaseSimilarityThreshold: parseFloat(process.env.SUPABASE_SIMILARITY_THRESHOLD || '0.45')
};
