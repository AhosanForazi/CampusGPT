import logging
from fastapi import APIRouter, HTTPException
from app.models.schemas import StatsResponse, HealthResponse
from app.services.vectorstore import vector_store
from app.services.pipeline import rag_pipeline
from app.core.config import settings
from app.core.gemini import gemini_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/rag", tags=["Admin & Health"])

@router.get("/health", response_model=HealthResponse)
async def health_check():
    """Health status of the RAG microservice and dependencies."""
    stats = vector_store.get_stats()
    return HealthResponse(
        status="healthy",
        geminiConfigured=gemini_service.is_configured,
        embeddingModel=settings.EMBEDDING_MODEL,
        chromaStatus="connected",
        totalChunks=stats["total_chunks"]
    )

@router.get("/stats", response_model=StatsResponse)
async def get_stats():
    """Vector database and embedding stats."""
    v_stats = vector_store.get_stats()
    return StatsResponse(
        success=True,
        totalDocuments=len(rag_pipeline.doc_registry),
        totalChunks=v_stats["total_chunks"],
        embeddingModel=settings.EMBEDDING_MODEL,
        chromaDbPath=v_stats["chroma_path"],
        geminiConfigured=gemini_service.is_configured,
        geminiModel=settings.GEMINI_MODEL
    )

@router.delete("/documents/{document_id}")
async def delete_document_chunks(document_id: str):
    """Deletes all chunks belonging to a document from ChromaDB."""
    try:
        rag_pipeline.delete_document(document_id)
        return {"success": True, "message": f"Document {document_id} chunks deleted from vector store."}
    except Exception as e:
        logger.error(f"Failed to delete document chunks: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/documents/{document_id}/reprocess")
async def reprocess_document(document_id: str):
    """Reprocesses an existing document."""
    try:
        result = rag_pipeline.reprocess_document(document_id)
        return result
    except FileNotFoundError as fnf:
        raise HTTPException(status_code=404, detail=str(fnf))
    except Exception as e:
        logger.error(f"Failed to reprocess document: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/clear")
async def clear_database():
    """Clears all embeddings and documents in the vector store."""
    try:
        vector_store.clear_all()
        rag_pipeline.doc_registry.clear()
        return {"success": True, "message": "Vector database cleared successfully."}
    except Exception as e:
        logger.error(f"Failed to clear vector store: {e}")
        raise HTTPException(status_code=500, detail=str(e))
