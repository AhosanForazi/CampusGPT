import { Router } from 'express';
import { healthController } from '../controllers/healthController.js';

const router = Router();

router.get('/health', healthController.getHealth);
router.post('/settings/clear-chats', healthController.clearAllChats);
router.post('/settings/clear-vector', healthController.clearVectorDatabase);

export default router;
