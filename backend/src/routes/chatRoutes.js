import { Router } from 'express';
import { createChatController } from '../controllers/chatController.js';

export function createChatRouter({ requireAuth, chatRateLimiter, ragOverride = null }) {
  const router = Router();
  const controller = createChatController({ ragOverride });

  // Every conversation, message, and chat endpoint requires verified server-side authentication
  router.use('/chat', requireAuth);

  router.post('/chat', chatRateLimiter, controller.sendMessage);
  router.get('/chat/history', controller.getConversations);
  router.post('/chat/new', controller.createNewConversation);
  router.get('/chat/:id', controller.getConversationById);
  router.get('/chat/:id/messages', controller.getConversationMessages);
  router.patch('/chat/:id', controller.renameConversation);
  router.delete('/chat/:id', controller.deleteConversation);
  router.delete('/chat/:id/messages/:messageId', controller.deleteMessage);
  router.post('/chat/message/:messageId/feedback', controller.recordFeedback);

  return router;
}
