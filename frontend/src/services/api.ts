import axios from 'axios';
import { Conversation, Message, DocumentItem, SystemHealth } from '../types';
import { resolveApiBaseUrl } from '../utils/apiConfig';

export const API_BASE_URL = resolveApiBaseUrl({
  envBaseUrl: import.meta.env.VITE_API_BASE_URL,
  isProd: import.meta.env.PROD
});

// Safe startup diagnostic (never logs secrets or credentials)
console.info(`[CampusGPT] API Base URL: ${API_BASE_URL} (mode: ${import.meta.env.MODE})`);

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  headers: {
    'Content-Type': 'application/json'
  }
});

export const chatService = {
  async sendMessage(params: {
    question: string;
    conversationId?: string | null;
    topK?: number;
    similarityThreshold?: number;
  }): Promise<{
    success: boolean;
    conversationId: string;
    messageId: string;
    answer: string;
    sources: any[];
    followUps?: string[];
    retrieval: any;
    model?: string;
    isFallback?: boolean;
    debugInfo?: any;
  }> {
    const res = await api.post('/chat', params);
    return res.data;
  },

  async getConversations(): Promise<Conversation[]> {
    const res = await api.get('/chat/history');
    return res.data.conversations || [];
  },

  async getConversation(id: string): Promise<Conversation> {
    const res = await api.get(`/chat/${encodeURIComponent(id)}`);
    return res.data.conversation;
  },

  async createConversation(title?: string): Promise<{ conversationId: string }> {
    const res = await api.post('/chat/new', { title });
    return res.data;
  },

  async deleteConversation(id: string): Promise<void> {
    await api.delete(`/chat/${encodeURIComponent(id)}`);
  },

  async submitFeedback(messageId: string, feedback: number): Promise<void> {
    await api.post(`/chat/message/${encodeURIComponent(messageId)}/feedback`, { feedback });
  }
};

export const documentService = {
  async getDocuments(): Promise<DocumentItem[]> {
    const res = await api.get('/documents');
    return res.data.documents || [];
  },

  async uploadDocument(file: File): Promise<DocumentItem> {
    const formData = new FormData();
    formData.append('file', file);
    const res = await api.post('/documents/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    });
    return res.data.document;
  },

  async ingestUrl(url: string, category?: string): Promise<DocumentItem> {
    const res = await api.post('/documents/ingest-url', { url, category });
    return res.data.document;
  },

  async deleteDocument(id: string): Promise<void> {
    await api.delete(`/documents/${encodeURIComponent(id)}`);
  },

  async reprocessDocument(id: string): Promise<void> {
    await api.post(`/documents/${encodeURIComponent(id)}/reprocess`);
  }
};

export const systemService = {
  async getHealth(): Promise<SystemHealth> {
    const res = await api.get('/health');
    return res.data;
  },

  async clearAllChats(): Promise<void> {
    await api.post('/settings/clear-chats');
  },

  async clearVectorDatabase(): Promise<void> {
    await api.post('/settings/clear-vector');
  }
};
