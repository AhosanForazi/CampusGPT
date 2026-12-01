import axios from 'axios';
import { Conversation, DocumentItem, SystemHealth, UserProfile } from '../types';
import { resolveApiBaseUrl } from '../utils/apiConfig';

export const API_BASE_URL = resolveApiBaseUrl({
  envBaseUrl: import.meta.env.VITE_API_BASE_URL,
  isProd: import.meta.env.PROD
});

// Safe startup diagnostic (never logs secrets or tokens)
console.info(`[CampusGPT] API Base URL: ${API_BASE_URL} (mode: ${import.meta.env.MODE})`);

let getAccessTokenFn: () => Promise<string | null> | string | null = () => null;
let onUnauthorizedFn: (() => void) | null = null;

export function configureApiAuth({
  getAccessToken,
  onUnauthorized
}: {
  getAccessToken: () => Promise<string | null> | string | null;
  onUnauthorized?: () => void;
}) {
  getAccessTokenFn = getAccessToken;
  onUnauthorizedFn = onUnauthorized || null;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  headers: {
    'Content-Type': 'application/json'
  }
});

api.interceptors.request.use(async (reqConfig) => {
  const token = await getAccessTokenFn();
  if (token) {
    reqConfig.headers.set('Authorization', `Bearer ${token}`);
  }
  return reqConfig;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401 && onUnauthorizedFn) {
      onUnauthorizedFn();
    }
    return Promise.reject(error);
  }
);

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
    quotaExhausted?: boolean;
    fallbackType?: string | null;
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

  async renameConversation(id: string, title: string): Promise<Conversation> {
    const res = await api.patch(`/chat/${encodeURIComponent(id)}`, { title });
    return res.data.conversation;
  },

  async deleteConversation(id: string): Promise<void> {
    await api.delete(`/chat/${encodeURIComponent(id)}`);
  },

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    await api.delete(`/chat/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`);
  },

  async submitFeedback(messageId: string, feedback: number): Promise<void> {
    await api.post(`/chat/message/${encodeURIComponent(messageId)}/feedback`, { feedback });
  }
};

export const profileService = {
  async getProfile(): Promise<UserProfile> {
    const res = await api.get('/profile');
    return res.data.profile;
  },

  async updateProfile(payload: {
    fullName: string;
    department: string;
    studentId: string;
  }): Promise<UserProfile> {
    const res = await api.put('/profile', payload);
    return res.data.profile;
  },

  async deleteAccount(confirmation: string): Promise<void> {
    await api.delete('/profile', { data: { confirmation } });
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
