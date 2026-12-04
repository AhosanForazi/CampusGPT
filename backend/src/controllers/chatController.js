import crypto from 'crypto';
import { config } from '../config/env.js';
import { store } from '../database/store.js';
import { ragClient } from '../services/ragClient.js';
import { supabaseRag } from '../services/supabaseRag.js';
import { isValidIdentifier, sanitizeText } from '../middleware/security.js';

export function createChatController({ ragOverride = null } = {}) {
  return {
    async sendMessage(req, res, next) {
      try {
        const ownerUserId = req.user.id;
        const rawQuestion = sanitizeText(req.body?.question ?? '', 2000);
        const requestedConvId = req.body?.conversationId ? String(req.body.conversationId).trim() : null;
        const topK = req.body?.topK;
        const similarityThreshold = req.body?.similarityThreshold;

        if (!rawQuestion) {
          return res.status(400).json({
            success: false,
            error: 'Question is required and cannot be empty.'
          });
        }

        let activeConvId = requestedConvId;
        const now = new Date().toISOString();

        if (activeConvId) {
          if (!isValidIdentifier(activeConvId)) {
            return res.status(400).json({
              success: false,
              error: 'Invalid conversation ID format.'
            });
          }
          const existingConv = await store.getConversation(activeConvId, ownerUserId);
          if (!existingConv) {
            return res.status(404).json({
              success: false,
              error: 'Conversation not found or not accessible.'
            });
          }
        } else {
          activeConvId = crypto.randomUUID();
          const rawTitle = rawQuestion.length > 40
            ? `${rawQuestion.substring(0, 37)}...`
            : rawQuestion;
          await store.createConversation(activeConvId, ownerUserId, rawTitle, now);
        }

        const priorMessages = await store.getPriorMessages(activeConvId, ownerUserId, 10);

        const parsedTopK = topK !== undefined
          ? Math.max(1, Math.min(12, parseInt(topK, 10) || config.topK))
          : undefined;
        const parsedThresh = similarityThreshold !== undefined
          ? Math.max(0, Math.min(1, parseFloat(similarityThreshold)))
          : undefined;

        let ragResponse;
        try {
          if (ragOverride) {
            ragResponse = await ragOverride.query({
              question: rawQuestion,
              conversationId: activeConvId,
              conversationHistory: priorMessages,
              topK: parsedTopK,
              similarityThreshold: Number.isFinite(parsedThresh) ? parsedThresh : undefined
            });
          } else if (config.useSupabase) {
            ragResponse = await supabaseRag.query({
              question: rawQuestion,
              conversationId: activeConvId,
              conversationHistory: priorMessages,
              topK: parsedTopK
            });
          } else {
            ragResponse = await ragClient.query({
              question: rawQuestion,
              conversationId: activeConvId,
              conversationHistory: priorMessages,
              topK: parsedTopK,
              similarityThreshold: Number.isFinite(parsedThresh) ? parsedThresh : undefined
            });
          }
        } catch (ragErr) {
          console.error('[RAG Service Error]:', ragErr.message);
          const msgLower = String(ragErr?.message || '').toLowerCase();
          let userDetail = 'Unable to complete retrieval right now. Please try again shortly.';
          if (msgLower.includes('user location is not supported') || msgLower.includes('failed_precondition')) {
            userDetail =
              'Google Gemini API rejected this request from the backend server region (FAILED_PRECONDITION: User location is not supported). Deploy the Render backend in a supported US region (e.g. Oregon or Ohio).';
          } else if (msgLower.includes('gemini_api_key')) {
            userDetail = 'GEMINI_API_KEY is missing or invalid on the backend server.';
          } else if (msgLower.includes('supabase pgvector query failed')) {
            userDetail = 'Database vector search failed. Please verify Supabase pgvector RPC and connection settings.';
          }
          ragResponse = {
            answer: `⚠️ **Service Communication Issue:** ${userDetail}`,
            sources: [],
            followUps: [],
            retrieval: { chunksRetrieved: 0 },
            isFallback: true
          };
        }

        const userMsgId = crypto.randomUUID();
        await store.saveMessage({
          id: userMsgId,
          conversationId: activeConvId,
          ownerUserId,
          role: 'user',
          content: rawQuestion,
          createdAt: now
        });

        const assistantMsgId = crypto.randomUUID();
        const assistantNow = new Date().toISOString();
        const retrievalPayload = {
          ...(ragResponse.retrieval || {}),
          followUps: ragResponse.followUps || []
        };

        await store.saveMessage({
          id: assistantMsgId,
          conversationId: activeConvId,
          ownerUserId,
          role: 'assistant',
          content: ragResponse.answer,
          sources: ragResponse.sources || [],
          retrieval: retrievalPayload,
          createdAt: assistantNow
        });

        await store.updateConversationTimestamp(activeConvId, ownerUserId, assistantNow);

        return res.json({
          success: true,
          conversationId: activeConvId,
          messageId: assistantMsgId,
          answer: ragResponse.answer,
          sources: ragResponse.sources || [],
          followUps: ragResponse.followUps || [],
          retrieval: ragResponse.retrieval || { chunksRetrieved: (ragResponse.sources || []).length },
          model: ragResponse.model,
          isFallback: ragResponse.isFallback,
          quotaExhausted: Boolean(ragResponse.quotaExhausted),
          fallbackType: ragResponse.fallbackType || null,
          debugInfo: ragResponse.debugInfo
        });
      } catch (err) {
        next(err);
      }
    },

    async getConversations(req, res, next) {
      try {
        const conversations = await store.listConversations(req.user.id);
        res.json({ success: true, conversations });
      } catch (err) {
        next(err);
      }
    },

    async getConversationById(req, res, next) {
      try {
        const id = String(req.params.id || '').trim();
        if (!isValidIdentifier(id)) {
          return res.status(400).json({ success: false, error: 'Invalid conversation ID.' });
        }

        const conv = await store.getConversation(id, req.user.id);
        if (!conv) {
          return res.status(404).json({ success: false, error: 'Conversation not found or not accessible.' });
        }

        const messages = await store.getConversationMessages(id, req.user.id);
        res.json({
          success: true,
          conversation: {
            id: conv.id,
            title: conv.title,
            createdAt: conv.created_at,
            updatedAt: conv.updated_at,
            messages: messages || []
          }
        });
      } catch (err) {
        next(err);
      }
    },

    async getConversationMessages(req, res, next) {
      try {
        const id = String(req.params.id || '').trim();
        if (!isValidIdentifier(id)) {
          return res.status(400).json({ success: false, error: 'Invalid conversation ID.' });
        }
        const messages = await store.getConversationMessages(id, req.user.id);
        if (!messages) {
          return res.status(404).json({ success: false, error: 'Conversation not found or not accessible.' });
        }
        res.json({ success: true, messages });
      } catch (err) {
        next(err);
      }
    },

    async createNewConversation(req, res, next) {
      try {
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const rawTitle = sanitizeText(req.body?.title || 'New Conversation', 120) || 'New Conversation';
        await store.createConversation(id, req.user.id, rawTitle, now);
        res.status(201).json({ success: true, conversationId: id, title: rawTitle, createdAt: now });
      } catch (err) {
        next(err);
      }
    },

    async renameConversation(req, res, next) {
      try {
        const id = String(req.params.id || '').trim();
        if (!isValidIdentifier(id)) {
          return res.status(400).json({ success: false, error: 'Invalid conversation ID.' });
        }
        const title = sanitizeText(req.body?.title ?? '', 120);
        if (!title) {
          return res.status(400).json({ success: false, error: 'Conversation title is required.' });
        }
        const now = new Date().toISOString();
        const updated = await store.renameConversation(id, req.user.id, title, now);
        if (!updated) {
          return res.status(404).json({ success: false, error: 'Conversation not found or not accessible.' });
        }
        res.json({ success: true, conversation: updated });
      } catch (err) {
        next(err);
      }
    },

    async deleteConversation(req, res, next) {
      try {
        const id = String(req.params.id || '').trim();
        if (!isValidIdentifier(id)) {
          return res.status(400).json({ success: false, error: 'Invalid conversation ID.' });
        }
        const deleted = await store.deleteConversation(id, req.user.id);
        if (!deleted) {
          return res.status(404).json({ success: false, error: 'Conversation not found or not accessible.' });
        }
        res.json({ success: true, message: 'Conversation deleted successfully.' });
      } catch (err) {
        next(err);
      }
    },

    async deleteMessage(req, res, next) {
      try {
        const conversationId = String(req.params.id || '').trim();
        const messageId = String(req.params.messageId || '').trim();
        if (!isValidIdentifier(conversationId) || !isValidIdentifier(messageId)) {
          return res.status(400).json({ success: false, error: 'Invalid conversation or message ID.' });
        }
        const deleted = await store.deleteMessage(conversationId, messageId, req.user.id);
        if (!deleted) {
          return res.status(404).json({ success: false, error: 'Message not found or not accessible.' });
        }
        res.json({ success: true, message: 'Message deleted successfully.' });
      } catch (err) {
        next(err);
      }
    },

    async recordFeedback(req, res, next) {
      try {
        const messageId = String(req.params.messageId || '').trim();
        if (!isValidIdentifier(messageId)) {
          return res.status(400).json({ success: false, error: 'Invalid message ID.' });
        }
        const val = parseInt(req.body?.feedback, 10) || 0;
        const safeVal = val > 0 ? 1 : val < 0 ? -1 : 0;
        const ok = await store.recordFeedback(messageId, req.user.id, safeVal);
        if (!ok) {
          return res.status(404).json({ success: false, error: 'Message not found or not accessible.' });
        }
        res.json({ success: true, message: 'Feedback recorded.' });
      } catch (err) {
        next(err);
      }
    }
  };
}

export const chatController = createChatController();
