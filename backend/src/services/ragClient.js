import axios from 'axios';
import FormData from 'form-data';
import fs from 'fs';
import { config } from '../config/env.js';

const client = axios.create({
  baseURL: config.ragServiceUrl,
  timeout: 45000, // 45 seconds for vector computation / LLM
  headers: {
    'Accept': 'application/json'
  }
});

export const ragClient = {
  async query({ question, conversationId, conversationHistory, topK, similarityThreshold }) {
    try {
      const response = await client.post('/rag/query', {
        question,
        conversationId,
        conversationHistory,
        topK,
        similarityThreshold
      });
      return response.data;
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      throw new Error(`RAG Query failed: ${detail}`);
    }
  },

  async ingestPath({ filePath, documentId, documentName, sourceUrl, category }) {
    try {
      const response = await client.post('/rag/ingest-path', {
        filePath,
        documentId,
        documentName,
        sourceUrl,
        category
      });
      return response.data;
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      throw new Error(`RAG Ingest failed: ${detail}`);
    }
  },

  async ingestUrl({ url, category }) {
    try {
      const response = await client.post('/rag/ingest-url', {
        url,
        category
      });
      return response.data;
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      throw new Error(`RAG URL Ingest failed: ${detail}`);
    }
  },

  async getHealth() {
    try {
      const response = await client.get('/rag/health');
      return response.data;
    } catch (err) {
      return {
        status: 'unreachable',
        error: err.message
      };
    }
  },

  async getStats() {
    try {
      const response = await client.get('/rag/stats');
      return response.data;
    } catch (err) {
      return {
        success: false,
        error: err.message
      };
    }
  },

  async deleteDocument(documentId) {
    try {
      const response = await client.delete(`/rag/documents/${encodeURIComponent(documentId)}`);
      return response.data;
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      throw new Error(`RAG Delete failed: ${detail}`);
    }
  },

  async reprocessDocument(documentId) {
    try {
      const response = await client.post(`/rag/documents/${encodeURIComponent(documentId)}/reprocess`);
      return response.data;
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      throw new Error(`RAG Reprocess failed: ${detail}`);
    }
  },

  async clearVectorStore() {
    try {
      const response = await client.post('/rag/clear');
      return response.data;
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      throw new Error(`RAG Clear failed: ${detail}`);
    }
  }
};
