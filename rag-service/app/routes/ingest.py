import os
import shutil
import logging
from fastapi import APIRouter, UploadFile, File, Form, HTTPException
from app.models.schemas import IngestPathRequest, IngestUrlRequest, IngestResponse
from app.services.pipeline import rag_pipeline
from app.core.config import settings, get_absolute_path

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/rag", tags=["Ingestion"])


@router.post("/ingest", response_model=IngestResponse)
async def ingest_file(
    file: UploadFile = File(None),
    documentId: str = Form(None),
    documentName: str = Form(None)
):
    """Ingest a PDF file via multipart upload."""
    if not file:
        raise HTTPException(status_code=400, detail="No PDF file provided in upload request")

    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF documents are supported for ingestion")

    upload_dir = str(get_absolute_path(settings.UPLOAD_DIR))
    os.makedirs(upload_dir, exist_ok=True)

    clean_filename = os.path.basename(file.filename)
    dest_path = os.path.join(upload_dir, clean_filename)

    try:
        with open(dest_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        result = rag_pipeline.ingest_pdf_file(
            file_path=dest_path,
            document_id=documentId,
            document_name=documentName or clean_filename
        )
        return IngestResponse(**result)

    except Exception as e:
        logger.error(f"Ingestion failed for {clean_filename}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Document ingestion failed: {str(e)}")


@router.post("/ingest-path", response_model=IngestResponse)
async def ingest_from_path(payload: IngestPathRequest):
    """Ingest a PDF file from an on-disk file path."""
    try:
        result = rag_pipeline.ingest_pdf_file(
            file_path=payload.filePath,
            document_id=payload.documentId,
            document_name=payload.documentName,
            source_url=payload.sourceUrl,
            category=payload.category
        )
        return IngestResponse(**result)
    except FileNotFoundError as fnf:
        raise HTTPException(status_code=404, detail=str(fnf))
    except Exception as e:
        logger.error(f"Ingestion from path failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Document ingestion failed: {str(e)}")


@router.post("/ingest-url", response_model=IngestResponse)
async def ingest_from_url(payload: IngestUrlRequest):
    """Fetch and ingest a live university web page or PDF URL into ChromaDB."""
    try:
        result = rag_pipeline.ingest_url(url=payload.url.strip(), category=payload.category)
        return IngestResponse(**result)
    except Exception as e:
        logger.error(f"URL ingestion failed for {payload.url}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"URL ingestion failed: {str(e)}")
