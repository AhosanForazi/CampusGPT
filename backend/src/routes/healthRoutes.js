import { Router } from 'express';
import { healthController } from '../controllers/healthController.js';

export function createHealthRouter({ requireAuth }) {
  const router = Router();

  router.get('/health', healthController.getHealth);
  router.post('/settings/clear-chats', requireAuth, healthController.clearMyChats);
  router.post('/settings/clear-vector', requireAuth, healthController.clearVectorDatabase);

  return router;
}
