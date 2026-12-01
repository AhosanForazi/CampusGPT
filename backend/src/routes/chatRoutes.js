import { Router } from 'express';
import { chatController } from '../controllers/chatController.js';

const router = Router();

router.post('/chat', chatController.sendMessage);
router.get('/chat/history', chatController.getConversations);
router.post('/chat/new', chatController.createNewConversation);
router.get('/chat/:id', chatController.getConversationById);
router.delete('/chat/:id', chatController.deleteConversation);
router.post('/chat/message/:messageId/feedback', chatController.recordFeedback);

export default router;
