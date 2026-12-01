import { Router } from 'express';
import { documentController } from '../controllers/documentController.js';
import { upload } from '../middleware/upload.js';

const router = Router();

router.post('/documents/upload', upload.single('file'), documentController.uploadDocument);
router.post('/documents/ingest-url', documentController.ingestUrl);
router.get('/documents', documentController.getDocuments);
router.delete('/documents/:id', documentController.deleteDocument);
router.post('/documents/:id/reprocess', documentController.reprocessDocument);

export default router;
