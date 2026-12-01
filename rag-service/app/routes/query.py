import logging
from fastapi import APIRouter, HTTPException
from app.models.schemas import QueryRequest, QueryResponse
from app.services.pipeline import rag_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/rag", tags=["Query"])

@router.post("/query", response_model=QueryResponse)
async def query_assistant(payload: QueryRequest):
    """
    Executes the university knowledge RAG retrieval and answer generation.
    1. Embeds question
    2. Retrieves top-k chunks from ChromaDB
    3. Filters by similarity threshold
    4. Calls Google Gemini with grounding prompt
    5. Returns grounded answer and source citations
    """
    if not payload.question or not payload.question.strip():
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    try:
        history_dicts = [m.model_dump() for m in payload.conversationHistory] if payload.conversationHistory else []
        result = rag_pipeline.query(
            question=payload.question.strip(),
            conversation_id=payload.conversationId,
            conversation_history=history_dicts,
            top_k=payload.topK,
            similarity_threshold=payload.similarityThreshold
        )
        return QueryResponse(**result)
    except Exception as e:
        logger.error(f"Error during RAG query: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Query execution error: {str(e)}")
