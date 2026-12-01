import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config } from '../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.isAbsolute(config.sqliteDbPath)
  ? config.sqliteDbPath
  : path.resolve(__dirname, '../../../', config.sqliteDbPath);

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    full_name TEXT NOT NULL DEFAULT '',
    department TEXT NOT NULL DEFAULT '',
    student_id TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    sources_json TEXT,
    retrieval_json TEXT,
    feedback INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER DEFAULT 0,
    page_count INTEGER DEFAULT 0,
    chunks_count INTEGER DEFAULT 0,
    status TEXT NOT NULL,
    error_message TEXT,
    upload_date TEXT NOT NULL,
    is_demo INTEGER DEFAULT 0,
    source_type TEXT DEFAULT 'pdf',
    source_url TEXT,
    category TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conv_id ON messages(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);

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

  CREATE INDEX IF NOT EXISTS idx_query_embedding_cache_last_accessed
    ON query_embedding_cache(last_accessed_at DESC);
`);

// Safe migration for existing SQLite databases
const existingCols = new Set(db.prepare('PRAGMA table_info(documents)').all().map(r => r.name));
for (const [col, def] of [
  ['source_type', "TEXT DEFAULT 'pdf'"],
  ['source_url', 'TEXT'],
  ['category', 'TEXT']
]) {
  if (!existingCols.has(col)) {
    db.exec(`ALTER TABLE documents ADD COLUMN ${col} ${def}`);
  }
}

const existingConvCols = new Set(db.prepare('PRAGMA table_info(conversations)').all().map(r => r.name));
if (!existingConvCols.has('owner_user_id')) {
  db.exec('ALTER TABLE conversations ADD COLUMN owner_user_id TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated ON conversations(owner_user_id, updated_at DESC)');

console.log(`[Database] SQLite connected and initialized at: ${dbPath}`);
