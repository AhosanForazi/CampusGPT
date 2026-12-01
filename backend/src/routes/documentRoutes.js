import { Router } from 'express';
import { documentController } from '../controllers/documentController.js';
import { upload } from '../middleware/upload.js';

export function createDocumentRouter({ requireAuth }) {
  const router = Router();

  // Public shared NSTU knowledge base catalog
  router.get('/documents', documentController.getDocuments);

  // Document mutations require verified authentication (and are disabled in production Supabase mode)
  router.post('/documents/upload', requireAuth, upload.single('file'), documentController.uploadDocument);
  router.post('/documents/ingest-url', requireAuth, documentController.ingestUrl);
  router.delete('/documents/:id', requireAuth, documentController.deleteDocument);
  router.post('/documents/:id/reprocess', requireAuth, documentController.reprocessDocument);

  return router;
}
