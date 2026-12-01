import crypto from 'crypto';
import { config } from '../config/env.js';
import { store } from '../database/store.js';
import { ragClient } from '../services/ragClient.js';
import { supabaseRag } from '../services/supabaseRag.js';

export const chatController = {
  async sendMessage(req, res, next) {
    try {
      const { question, conversationId, topK, similarityThreshold } = req.body;

      if (!question || !question.trim()) {
        return res.status(400).json({
          success: false,
          error: 'Question is required and cannot be empty.'
        });
      }

      const trimmedQuestion = question.trim();
      const now = new Date().toISOString();
      let activeConvId = conversationId;

      if (activeConvId) {
        const conv = await store.getConversation(activeConvId);
        if (!conv) {
          activeConvId = null;
        }
      }

      if (!activeConvId) {
        activeConvId = crypto.randomUUID();
        const rawTitle = trimmedQuestion.length > 40
          ? `${trimmedQuestion.substring(0, 37)}...`
          : trimmedQuestion;

        await store.createConversation(activeConvId, rawTitle, now);
      }

      const priorMessages = await store.getPriorMessages(activeConvId, 10);

      let ragResponse;
      try {
        if (config.useSupabase) {
          // Production RAG: Supabase pgvector + Google Gemini
          ragResponse = await supabaseRag.query({
            question: trimmedQuestion,
            conversationId: activeConvId,
            conversationHistory: priorMessages,
            topK: topK ? parseInt(topK, 10) : undefined
          });
        } else {
          // Local RAG: Python FastAPI + ChromaDB
          ragResponse = await ragClient.query({
            question: trimmedQuestion,
            conversationId: activeConvId,
            conversationHistory: priorMessages,
            topK: topK ? parseInt(topK, 10) : undefined,
            similarityThreshold: similarityThreshold ? parseFloat(similarityThreshold) : undefined
          });
        }
      } catch (ragErr) {
        console.error('[RAG Service Error]:', ragErr.message);
        ragResponse = {
          answer: `⚠️ **Service Communication Issue:** ${ragErr.message}`,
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
        role: 'user',
        content: trimmedQuestion,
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
        role: 'assistant',
        content: ragResponse.answer,
        sources: ragResponse.sources || [],
        retrieval: retrievalPayload,
        createdAt: assistantNow
      });

      await store.updateConversationTimestamp(activeConvId, assistantNow);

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
        debugInfo: ragResponse.debugInfo
      });
    } catch (err) {
      next(err);
    }
  },

  async getConversations(req, res, next) {
    try {
      const conversations = await store.listConversations();
      res.json({ success: true, conversations });
    } catch (err) {
      next(err);
    }
  },

  async getConversationById(req, res, next) {
    try {
      const { id } = req.params;
      const conv = await store.getConversation(id);
      if (!conv) {
        return res.status(404).json({ success: false, error: 'Conversation not found.' });
      }
      const messages = await store.getConversationMessages(id);
      res.json({
        success: true,
        conversation: {
          id: conv.id,
          title: conv.title,
          createdAt: conv.created_at,
          updatedAt: conv.updated_at,
          messages
        }
      });
    } catch (err) {
      next(err);
    }
  },

  async createNewConversation(req, res, next) {
    try {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const title = req.body?.title || 'New Conversation';
      await store.createConversation(id, title, now);
      res.status(201).json({ success: true, conversationId: id, title, createdAt: now });
    } catch (err) {
      next(err);
    }
  },

  async deleteConversation(req, res, next) {
    try {
      const { id } = req.params;
      await store.deleteConversation(id);
      res.json({ success: true, message: 'Conversation deleted successfully.' });
    } catch (err) {
      next(err);
    }
  },

  async recordFeedback(req, res, next) {
    try {
      const { messageId } = req.params;
      const val = parseInt(req.body.feedback, 10) || 0;
      await store.recordFeedback(messageId, val);
      res.json({ success: true, message: 'Feedback recorded.' });
    } catch (err) {
      next(err);
    }
  }
};
