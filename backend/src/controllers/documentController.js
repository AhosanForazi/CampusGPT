import crypto from 'crypto';
import fs from 'fs';
import { config } from '../config/env.js';
import { store } from '../database/store.js';
import { ragClient } from '../services/ragClient.js';

async function getLocalDb() {
  const mod = await import('../database/db.js');
  return mod.db;
}

export const documentController = {
  async uploadDocument(req, res, next) {
    if (config.useSupabase) {
      return res.status(501).json({
        success: false,
        error: 'Direct PDF upload is disabled in Render/Supabase read-only mode. Use sync_supabase.py locally to update the knowledge base.'
      });
    }

    const docId = crypto.randomUUID();
    const now = new Date().toISOString();

    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No PDF file uploaded.' });
      }

      const db = await getLocalDb();
      const filePath = req.file.path;
      const originalName = req.file.originalname;
      const fileSize = req.file.size;

      db.prepare(`
        INSERT INTO documents (id, name, file_path, file_size, status, upload_date, source_type, category)
        VALUES (?, ?, ?, ?, 'processing', ?, 'pdf', 'Uploaded PDF')
      `).run(docId, originalName, filePath, fileSize, now);

      try {
        const ragRes = await ragClient.ingestPath({
          filePath,
          documentId: docId,
          documentName: originalName,
          category: 'Uploaded PDF'
        });

        db.prepare(`
          UPDATE documents 
          SET status = 'completed', page_count = ?, chunks_count = ?
          WHERE id = ?
        `).run(ragRes.pageCount || 0, ragRes.chunksCount || 0, docId);

        return res.status(201).json({
          success: true,
          document: {
            id: docId,
            name: originalName,
            fileSize,
            pageCount: ragRes.pageCount,
            chunksCount: ragRes.chunksCount,
            status: 'completed',
            uploadDate: now,
            sourceType: 'pdf',
            category: 'Uploaded PDF'
          }
        });
      } catch (ingestErr) {
        db.prepare(`UPDATE documents SET status = 'failed', error_message = ? WHERE id = ?`).run(ingestErr.message, docId);
        return res.status(500).json({
          success: false,
          error: `Ingestion failed: ${ingestErr.message}`,
          documentId: docId
        });
      }
    } catch (err) {
      next(err);
    }
  },

  async ingestUrl(req, res, next) {
    if (config.useSupabase) {
      return res.status(501).json({
        success: false,
        error: 'Live URL ingestion is only enabled in local admin mode.'
      });
    }

    try {
      const { url, category } = req.body;
      if (!url || !/^https?:\/\//i.test(url.trim())) {
        return res.status(400).json({ success: false, error: 'A valid http/https URL is required.' });
      }

      const db = await getLocalDb();
      const targetUrl = url.trim();
      const ragRes = await ragClient.ingestUrl({ url: targetUrl, category: category || 'Web Resource' });
      const now = new Date().toISOString();
      const sourceType = targetUrl.toLowerCase().endsWith('.pdf') ? 'pdf' : 'webpage';

      db.prepare(`
        INSERT OR REPLACE INTO documents
        (id, name, file_path, file_size, page_count, chunks_count, status, error_message, upload_date, is_demo, source_type, source_url, category)
        VALUES (?, ?, ?, 0, ?, ?, 'completed', NULL, ?, 0, ?, ?, ?)
      `).run(
        ragRes.documentId,
        ragRes.documentName,
        targetUrl,
        ragRes.pageCount || 1,
        ragRes.chunksCount || 0,
        now,
        sourceType,
        targetUrl,
        category || 'Web Resource'
      );

      return res.status(201).json({
        success: true,
        document: {
          id: ragRes.documentId,
          name: ragRes.documentName,
          pageCount: ragRes.pageCount,
          chunksCount: ragRes.chunksCount,
          status: 'completed',
          uploadDate: now,
          sourceType,
          sourceUrl: targetUrl,
          category: category || 'Web Resource'
        }
      });
    } catch (err) {
      next(err);
    }
  },

  async getDocuments(req, res, next) {
    try {
      const docs = await store.listDocuments();
      res.json({ success: true, documents: docs });
    } catch (err) {
      next(err);
    }
  },

  async deleteDocument(req, res, next) {
    if (config.useSupabase) {
      return res.status(501).json({ success: false, error: 'Document deletion disabled in production mode.' });
    }
    try {
      const db = await getLocalDb();
      const { id } = req.params;
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
      if (!doc) {
        return res.status(404).json({ success: false, error: 'Document not found.' });
      }
      try {
        await ragClient.deleteDocument(id);
      } catch (err) {
        console.warn(`Vector store chunk deletion warning: ${err.message}`);
      }
      if (doc.file_path && !doc.file_path.startsWith('http') && fs.existsSync(doc.file_path)) {
        try { fs.unlinkSync(doc.file_path); } catch {}
      }
      db.prepare('DELETE FROM documents WHERE id = ?').run(id);
      res.json({ success: true, message: 'Document and its vector embeddings deleted successfully.' });
    } catch (err) {
      next(err);
    }
  },

  async reprocessDocument(req, res, next) {
    if (config.useSupabase) {
      return res.status(501).json({ success: false, error: 'Document reprocessing disabled in production mode.' });
    }
    try {
      const db = await getLocalDb();
      const { id } = req.params;
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
      if (!doc) {
        return res.status(404).json({ success: false, error: 'Document not found.' });
      }
      const isUrlSource = doc.source_url || (doc.file_path && doc.file_path.startsWith('http'));
      if (!isUrlSource && (!doc.file_path || !fs.existsSync(doc.file_path))) {
        return res.status(400).json({ success: false, error: 'Source PDF file is missing on server.' });
      }

      db.prepare("UPDATE documents SET status = 'processing', error_message = NULL WHERE id = ?").run(id);
      try {
        const ragRes = isUrlSource
          ? await ragClient.ingestUrl({ url: doc.source_url || doc.file_path, category: doc.category })
          : await ragClient.ingestPath({ filePath: doc.file_path, documentId: id, documentName: doc.name, category: doc.category });

        db.prepare(`UPDATE documents SET status = 'completed', page_count = ?, chunks_count = ? WHERE id = ?`)
          .run(ragRes.pageCount || 1, ragRes.chunksCount || 0, id);

        res.json({
          success: true,
          message: 'Document reprocessed successfully.',
          document: { id, pageCount: ragRes.pageCount, chunksCount: ragRes.chunksCount, status: 'completed' }
        });
      } catch (reErr) {
        db.prepare("UPDATE documents SET status = 'failed', error_message = ? WHERE id = ?").run(reErr.message, id);
        res.status(500).json({ success: false, error: reErr.message });
      }
    } catch (err) {
      next(err);
    }
  }
};
