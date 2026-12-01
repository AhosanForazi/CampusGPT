from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field


class ConversationMessage(BaseModel):
    role: str
    content: str


class QueryRequest(BaseModel):
    question: str = Field(..., description="The user's question")
    conversationId: Optional[str] = None
    conversationHistory: Optional[List[ConversationMessage]] = []
    topK: Optional[int] = None
    similarityThreshold: Optional[float] = None


class SourceItem(BaseModel):
    documentId: str
    documentName: str
    page: int
    chunkId: str
    relevanceScore: float
    excerpt: str
    sourceUrl: Optional[str] = None
    sourceType: Optional[str] = "pdf"
    category: Optional[str] = None


class RetrievalMetadata(BaseModel):
    chunksRetrieved: int
    topK: int
    similarityThreshold: float
    executionTimeMs: float


class QueryResponse(BaseModel):
    success: bool
    conversationId: Optional[str] = None
    answer: str
    sources: List[SourceItem]
    followUps: List[str] = []
    retrieval: RetrievalMetadata
    model: Optional[str] = None
    isFallback: bool = False
    debugInfo: Optional[Dict[str, Any]] = None


class IngestPathRequest(BaseModel):
    filePath: str
    documentId: Optional[str] = None
    documentName: Optional[str] = None
    sourceUrl: Optional[str] = None
    category: Optional[str] = None


class IngestUrlRequest(BaseModel):
    url: str
    category: Optional[str] = "Web Resource"


class IngestResponse(BaseModel):
    success: bool
    documentId: str
    documentName: str
    pageCount: int
    chunksCount: int
    message: str


class DocumentInfo(BaseModel):
    documentId: str
    documentName: str
    pageCount: int
    chunksCount: int
    uploadDate: str
    status: str
    error: Optional[str] = None


class StatsResponse(BaseModel):
    success: bool
    totalDocuments: int
    totalChunks: int
    embeddingModel: str
    chromaDbPath: str
    geminiConfigured: bool
    geminiModel: str


class HealthResponse(BaseModel):
    status: str
    geminiConfigured: bool
    embeddingModel: str
    chromaStatus: str
    totalChunks: int
