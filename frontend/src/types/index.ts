export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  department: string;
  studentId: string;
  avatarUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SourceItem {
  documentId: string;
  documentName: string;
  page: number;
  chunkId: string;
  relevanceScore: number;
  excerpt: string;
  sourceUrl?: string;
  sourceType?: 'pdf' | 'webpage';
  category?: string;
}

export interface RetrievalMeta {
  chunksRetrieved: number;
  topK?: number;
  similarityThreshold?: number;
  executionTimeMs?: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: SourceItem[];
  followUps?: string[];
  retrieval?: RetrievalMeta;
  feedback?: number; // -1, 0, 1
  createdAt: string;
  isStreaming?: boolean;
  debugInfo?: any;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  lastMessage?: string;
  messages?: Message[];
}

export interface DocumentItem {
  id: string;
  name: string;
  fileSize: number;
  pageCount: number;
  chunksCount: number;
  status: 'processing' | 'completed' | 'failed';
  errorMessage?: string;
  uploadDate: string;
  sourceType?: 'pdf' | 'webpage';
  sourceUrl?: string;
  category?: string;
}

export interface SystemHealth {
  status: string;
  nodeBackend: {
    status: string;
    uptime: number;
    environment: string;
  };
  sqliteDatabase: {
    status: string;
  };
  ragService: {
    status: string;
    geminiConfigured: boolean;
    embeddingModel: string;
    chromaStatus: string;
    totalChunks: number;
  };
  aiModel: {
    configured: boolean;
    modelName: string;
  };
}
