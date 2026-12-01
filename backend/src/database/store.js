import { createClient } from '@supabase/supabase-js';
import { config } from '../config/env.js';

let supabaseClient = null;
let sqliteDb = null;

export function getSupabase() {
  if (!config.useSupabase) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(config.supabaseUrl, config.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supabaseClient;
}

async function getSqlite() {
  if (!sqliteDb) {
    const mod = await import('./db.js');
    sqliteDb = mod.db;
  }
  return sqliteDb;
}

export const store = {
  async checkHealth() {
    if (config.useSupabase) {
      try {
        const sb = getSupabase();
        const { error } = await sb.from('conversations').select('id').limit(1);
        if (error) throw error;
        return { status: 'healthy', engine: 'supabase-postgres' };
      } catch (err) {
        return { status: 'unhealthy', engine: 'supabase-postgres', error: err.message };
      }
    }
    try {
      const db = await getSqlite();
      db.prepare('SELECT 1').get();
      return { status: 'healthy', engine: 'sqlite' };
    } catch (err) {
      return { status: 'unhealthy', engine: 'sqlite', error: err.message };
    }
  },

  async getConversation(id) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('conversations')
        .select('id, title, created_at, updated_at')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data;
    }
    const db = await getSqlite();
    return db.prepare('SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?').get(id);
  },

  async createConversation(id, title, now) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { error } = await sb
        .from('conversations')
        .insert({ id, title, created_at: now, updated_at: now });
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, title, now, now);
  },

  async getPriorMessages(conversationId, limit = 10) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('messages')
        .select('role, content')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return data || [];
    }
    const db = await getSqlite();
    return db.prepare(`
      SELECT role, content FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
      LIMIT ?
    `).all(conversationId, limit);
  },

  async saveMessage({ id, conversationId, role, content, sources = null, retrieval = null, createdAt }) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { error } = await sb.from('messages').insert({
        id,
        conversation_id: conversationId,
        role,
        content,
        sources_json: sources || [],
        retrieval_json: retrieval || {},
        created_at: createdAt
      });
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, sources_json, retrieval_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      conversationId,
      role,
      content,
      sources ? JSON.stringify(sources) : null,
      retrieval ? JSON.stringify(retrieval) : null,
      createdAt
    );
  },

  async updateConversationTimestamp(id, updatedAt) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { error } = await sb.from('conversations').update({ updated_at: updatedAt }).eq('id', id);
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(updatedAt, id);
  },

  async listConversations() {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('conversations')
        .select('id, title, created_at, updated_at')
        .order('updated_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data || []).map(c => ({
        id: c.id,
        title: c.title,
        createdAt: c.created_at,
        updatedAt: c.updated_at
      }));
    }
    const db = await getSqlite();
    return db.prepare(`
      SELECT
        c.id,
        c.title,
        c.created_at as createdAt,
        c.updated_at as updatedAt,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) as messageCount,
        (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as lastMessage
      FROM conversations c
      ORDER BY c.updated_at DESC
    `).all();
  },

  async getConversationMessages(id) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('messages')
        .select('id, role, content, sources_json, retrieval_json, feedback, created_at')
        .eq('conversation_id', id)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data || []).map(m => {
        const retrieval = m.retrieval_json || null;
        return {
          id: m.id,
          role: m.role,
          content: m.content,
          sources: Array.isArray(m.sources_json) ? m.sources_json : [],
          followUps: retrieval?.followUps || [],
          retrieval,
          feedback: m.feedback || 0,
          createdAt: m.created_at
        };
      });
    }
    const db = await getSqlite();
    const rawMessages = db.prepare(`
      SELECT id, role, content, sources_json, retrieval_json, feedback, created_at as createdAt
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
    `).all(id);
    return rawMessages.map(m => {
      const retrieval = m.retrieval_json ? JSON.parse(m.retrieval_json) : null;
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        sources: m.sources_json ? JSON.parse(m.sources_json) : [],
        followUps: retrieval?.followUps || [],
        retrieval,
        feedback: m.feedback,
        createdAt: m.createdAt
      };
    });
  },

  async deleteConversation(id) {
    if (config.useSupabase) {
      const sb = getSupabase();
      await sb.from('messages').delete().eq('conversation_id', id);
      const { error } = await sb.from('conversations').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  },

  async recordFeedback(messageId, feedback) {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { error } = await sb.from('messages').update({ feedback }).eq('id', messageId);
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare('UPDATE messages SET feedback = ? WHERE id = ?').run(feedback, messageId);
  },

  async clearAllChats() {
    if (config.useSupabase) {
      const sb = getSupabase();
      await sb.from('messages').delete().neq('id', '');
      await sb.from('conversations').delete().neq('id', '');
      return;
    }
    const db = await getSqlite();
    db.prepare('DELETE FROM messages').run();
    db.prepare('DELETE FROM conversations').run();
  },

  async listDocuments() {
    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('documents')
        .select('id, name, file_size, page_count, chunks_count, status, error_message, upload_date, source_type, source_url, category')
        .order('upload_date', { ascending: false });
      if (error) throw error;
      return (data || []).map(d => ({
        id: d.id,
        name: d.name,
        fileSize: d.file_size,
        pageCount: d.page_count,
        chunksCount: d.chunks_count,
        status: d.status,
        errorMessage: d.error_message,
        uploadDate: d.upload_date,
        sourceType: d.source_type,
        sourceUrl: d.source_url,
        category: d.category
      }));
    }
    const db = await getSqlite();
    return db.prepare(`
      SELECT
        id,
        name,
        file_size as fileSize,
        page_count as pageCount,
        chunks_count as chunksCount,
        status,
        error_message as errorMessage,
        upload_date as uploadDate,
        source_type as sourceType,
        source_url as sourceUrl,
        category
      FROM documents
      WHERE is_demo = 0 AND id NOT LIKE 'demo-%'
      ORDER BY upload_date DESC, name ASC
    `).all();
  }
};
