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

function mapSupabaseProfile(row, fallbackUser = null) {
  if (!row && !fallbackUser) return null;
  if (!row) {
    return {
      id: fallbackUser.id,
      email: fallbackUser.email || '',
      fullName: fallbackUser.fullName || '',
      department: '',
      studentId: '',
      avatarUrl: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }
  return {
    id: row.id,
    email: row.email || fallbackUser?.email || '',
    fullName: row.full_name || '',
    department: row.department || '',
    studentId: row.student_id || '',
    avatarUrl: row.avatar_url || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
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

  // ---------------------------------------------------------------------------
  // User Profile Management (Strictly scoped to verified userId)
  // ---------------------------------------------------------------------------
  async getProfile(user) {
    const userId = user?.id;
    if (!userId) throw new Error('Authenticated user ID is required.');

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('profiles')
        .select('id, email, full_name, department, student_id, avatar_url, created_at, updated_at')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw error;
      if (data) return mapSupabaseProfile(data, user);

      // Initialize missing profile lazily from verified Auth identity
      const now = new Date().toISOString();
      const { data: created, error: insertErr } = await sb
        .from('profiles')
        .upsert(
          {
            id: userId,
            email: user.email || '',
            full_name: user.fullName || '',
            created_at: now,
            updated_at: now
          },
          { onConflict: 'id' }
        )
        .select('id, email, full_name, department, student_id, avatar_url, created_at, updated_at')
        .single();
      if (insertErr) throw insertErr;
      return mapSupabaseProfile(created, user);
    }

    const db = await getSqlite();
    let row = db
      .prepare('SELECT id, email, full_name, department, student_id, avatar_url, created_at, updated_at FROM profiles WHERE id = ?')
      .get(userId);
    if (!row) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO profiles (id, email, full_name, department, student_id, created_at, updated_at)
         VALUES (?, ?, ?, '', '', ?, ?)`
      ).run(userId, user.email || '', user.fullName || '', now, now);
      row = db
        .prepare('SELECT id, email, full_name, department, student_id, avatar_url, created_at, updated_at FROM profiles WHERE id = ?')
        .get(userId);
    }
    return mapSupabaseProfile(row, user);
  },

  async upsertProfile(user, { fullName, department, studentId }) {
    const userId = user?.id;
    if (!userId) throw new Error('Authenticated user ID is required.');
    const now = new Date().toISOString();

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('profiles')
        .upsert(
          {
            id: userId,
            email: user.email || '',
            full_name: fullName,
            department,
            student_id: studentId,
            updated_at: now
          },
          { onConflict: 'id' }
        )
        .select('id, email, full_name, department, student_id, avatar_url, created_at, updated_at')
        .single();
      if (error) throw error;
      return mapSupabaseProfile(data, user);
    }

    const db = await getSqlite();
    db.prepare(
      `INSERT INTO profiles (id, email, full_name, department, student_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         email = excluded.email,
         full_name = excluded.full_name,
         department = excluded.department,
         student_id = excluded.student_id,
         updated_at = excluded.updated_at`
    ).run(userId, user.email || '', fullName, department, studentId, now, now);

    const row = db
      .prepare('SELECT id, email, full_name, department, student_id, avatar_url, created_at, updated_at FROM profiles WHERE id = ?')
      .get(userId);
    return mapSupabaseProfile(row, user);
  },

  async deleteUserAccountData(userId) {
    if (!userId) throw new Error('Authenticated user ID is required.');

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data: userConvs, error: listErr } = await sb
        .from('conversations')
        .select('id')
        .eq('owner_user_id', userId);
      if (listErr) throw listErr;

      const convIds = (userConvs || []).map(c => c.id);
      if (convIds.length > 0) {
        const { error: msgErr } = await sb.from('messages').delete().in('conversation_id', convIds);
        if (msgErr) throw msgErr;
      }

      const { error: convErr } = await sb.from('conversations').delete().eq('owner_user_id', userId);
      if (convErr) throw convErr;

      const { error: profErr } = await sb.from('profiles').delete().eq('id', userId);
      if (profErr) throw profErr;

      const { error: authErr } = await sb.auth.admin.deleteUser(userId);
      if (authErr) throw authErr;
      return;
    }

    const db = await getSqlite();
    const convIds = db.prepare('SELECT id FROM conversations WHERE owner_user_id = ?').all(userId).map(r => r.id);
    for (const cid of convIds) {
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(cid);
    }
    db.prepare('DELETE FROM conversations WHERE owner_user_id = ?').run(userId);
    db.prepare('DELETE FROM profiles WHERE id = ?').run(userId);
  },

  // ---------------------------------------------------------------------------
  // Conversation & Message Operations (Strictly Enforced Ownership)
  // ---------------------------------------------------------------------------
  async getConversation(id, ownerUserId) {
    if (!id || !ownerUserId) return null;

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('conversations')
        .select('id, owner_user_id, title, created_at, updated_at')
        .eq('id', id)
        .eq('owner_user_id', ownerUserId)
        .maybeSingle();
      if (error) throw error;
      return data;
    }

    const db = await getSqlite();
    return db
      .prepare('SELECT id, owner_user_id, title, created_at, updated_at FROM conversations WHERE id = ? AND owner_user_id = ?')
      .get(id, ownerUserId);
  },

  async createConversation(id, ownerUserId, title, now) {
    if (!ownerUserId) throw new Error('ownerUserId is required to create a conversation.');

    if (config.useSupabase) {
      const sb = getSupabase();
      const { error } = await sb
        .from('conversations')
        .insert({ id, owner_user_id: ownerUserId, title, created_at: now, updated_at: now });
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare('INSERT INTO conversations (id, owner_user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, ownerUserId, title, now, now);
  },

  async renameConversation(id, ownerUserId, title, now) {
    if (!id || !ownerUserId) return null;

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('conversations')
        .update({ title, updated_at: now })
        .eq('id', id)
        .eq('owner_user_id', ownerUserId)
        .select('id, title, created_at, updated_at')
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        id: data.id,
        title: data.title,
        createdAt: data.created_at,
        updatedAt: data.updated_at
      };
    }

    const db = await getSqlite();
    const res = db
      .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?')
      .run(title, now, id, ownerUserId);
    if (!res.changes) return null;

    const updated = db
      .prepare('SELECT id, title, created_at as createdAt, updated_at as updatedAt FROM conversations WHERE id = ? AND owner_user_id = ?')
      .get(id, ownerUserId);
    return updated || null;
  },

  async getPriorMessages(conversationId, ownerUserId, limit = 10) {
    const owned = await this.getConversation(conversationId, ownerUserId);
    if (!owned) return [];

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

  async saveMessage({ id, conversationId, ownerUserId, role, content, sources = null, retrieval = null, createdAt }) {
    const owned = await this.getConversation(conversationId, ownerUserId);
    if (!owned) {
      const err = new Error('Conversation not found or access denied.');
      err.statusCode = 404;
      throw err;
    }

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

  async updateConversationTimestamp(id, ownerUserId, updatedAt) {
    if (!id || !ownerUserId) return;
    if (config.useSupabase) {
      const sb = getSupabase();
      const { error } = await sb
        .from('conversations')
        .update({ updated_at: updatedAt })
        .eq('id', id)
        .eq('owner_user_id', ownerUserId);
      if (error) throw error;
      return;
    }
    const db = await getSqlite();
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ? AND owner_user_id = ?')
      .run(updatedAt, id, ownerUserId);
  },

  async listConversations(ownerUserId) {
    if (!ownerUserId) return [];

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('conversations')
        .select('id, title, created_at, updated_at')
        .eq('owner_user_id', ownerUserId)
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
      WHERE c.owner_user_id = ?
      ORDER BY c.updated_at DESC
    `).all(ownerUserId);
  },

  async getConversationMessages(conversationId, ownerUserId) {
    const owned = await this.getConversation(conversationId, ownerUserId);
    if (!owned) return null;

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('messages')
        .select('id, role, content, sources_json, retrieval_json, feedback, created_at')
        .eq('conversation_id', conversationId)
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
    `).all(conversationId);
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

  async deleteConversation(id, ownerUserId) {
    const owned = await this.getConversation(id, ownerUserId);
    if (!owned) return false;

    if (config.useSupabase) {
      const sb = getSupabase();
      const { error: msgErr } = await sb.from('messages').delete().eq('conversation_id', id);
      if (msgErr) throw msgErr;
      const { error } = await sb
        .from('conversations')
        .delete()
        .eq('id', id)
        .eq('owner_user_id', ownerUserId);
      if (error) throw error;
      return true;
    }
    const db = await getSqlite();
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    const res = db.prepare('DELETE FROM conversations WHERE id = ? AND owner_user_id = ?').run(id, ownerUserId);
    return res.changes > 0;
  },

  async deleteMessage(conversationId, messageId, ownerUserId) {
    const owned = await this.getConversation(conversationId, ownerUserId);
    if (!owned) return false;

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('messages')
        .delete()
        .eq('id', messageId)
        .eq('conversation_id', conversationId)
        .select('id');
      if (error) throw error;
      return Array.isArray(data) && data.length > 0;
    }

    const db = await getSqlite();
    const res = db
      .prepare('DELETE FROM messages WHERE id = ? AND conversation_id = ?')
      .run(messageId, conversationId);
    return res.changes > 0;
  },

  async recordFeedback(messageId, ownerUserId, feedback) {
    if (!messageId || !ownerUserId) return false;

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data: msg, error: findErr } = await sb
        .from('messages')
        .select('id, conversation_id')
        .eq('id', messageId)
        .maybeSingle();
      if (findErr) throw findErr;
      if (!msg) return false;

      const owned = await this.getConversation(msg.conversation_id, ownerUserId);
      if (!owned) return false;

      const { error } = await sb
        .from('messages')
        .update({ feedback })
        .eq('id', messageId)
        .eq('conversation_id', msg.conversation_id);
      if (error) throw error;
      return true;
    }

    const db = await getSqlite();
    const msg = db.prepare('SELECT id, conversation_id FROM messages WHERE id = ?').get(messageId);
    if (!msg) return false;
    const owned = await this.getConversation(msg.conversation_id, ownerUserId);
    if (!owned) return false;
    db.prepare('UPDATE messages SET feedback = ? WHERE id = ? AND conversation_id = ?')
      .run(feedback, messageId, msg.conversation_id);
    return true;
  },

  async clearUserChats(ownerUserId) {
    if (!ownerUserId) throw new Error('ownerUserId is required.');

    if (config.useSupabase) {
      const sb = getSupabase();
      const { data: convs, error: listErr } = await sb
        .from('conversations')
        .select('id')
        .eq('owner_user_id', ownerUserId);
      if (listErr) throw listErr;
      const convIds = (convs || []).map(c => c.id);
      if (convIds.length > 0) {
        const { error: mErr } = await sb.from('messages').delete().in('conversation_id', convIds);
        if (mErr) throw mErr;
      }
      const { error: cErr } = await sb.from('conversations').delete().eq('owner_user_id', ownerUserId);
      if (cErr) throw cErr;
      return;
    }
    const db = await getSqlite();
    const convIds = db.prepare('SELECT id FROM conversations WHERE owner_user_id = ?').all(ownerUserId).map(r => r.id);
    for (const cid of convIds) {
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(cid);
    }
    db.prepare('DELETE FROM conversations WHERE owner_user_id = ?').run(ownerUserId);
  },

  // ---------------------------------------------------------------------------
  // Shared Public NSTU Knowledge Documents
  // ---------------------------------------------------------------------------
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
