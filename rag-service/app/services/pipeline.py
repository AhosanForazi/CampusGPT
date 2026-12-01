import os
import time
import uuid
import hashlib
import logging
from typing import Dict, Any, List, Optional
import pymupdf
from app.core.config import settings, get_absolute_path
from app.core.gemini import gemini_service
from app.services.extractor import pdf_extractor
from app.services.chunker import text_chunker
from app.services.vectorstore import vector_store
from app.services.web_scraper import fetch_and_parse_url, classify_nstu_url

logger = logging.getLogger(__name__)


def make_stable_id(prefix: str, key: str) -> str:
    """Generates a deterministic short ID for a URL or file path to prevent duplicate indexing."""
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}-{digest}"


class RAGPipeline:
    def __init__(self):
        self.doc_registry: Dict[str, Dict[str, Any]] = {}

    def ingest_pdf_file(
        self,
        file_path: str,
        document_id: Optional[str] = None,
        document_name: Optional[str] = None,
        source_url: Optional[str] = None,
        category: Optional[str] = None
    ) -> Dict[str, Any]:
        """Runs the full ingestion pipeline: PDF -> Extract -> Chunk -> Embed -> Store."""
        abs_path = str(get_absolute_path(file_path))
        if not os.path.exists(abs_path):
            raise FileNotFoundError(f"File not found: {abs_path}")

        doc_name = document_name or os.path.basename(abs_path)
        doc_id = document_id or str(uuid.uuid4())

        logger.info(f"Starting PDF ingestion pipeline for: {doc_name} (ID: {doc_id})")

        pages_data = pdf_extractor.extract_from_path(abs_path)
        page_count = len(pages_data)

        chunks = text_chunker.chunk_document_pages(
            pages_data=pages_data,
            document_id=doc_id,
            document_name=doc_name,
            source_type="pdf",
            source_url=source_url,
            category=category or "PDF Document"
        )

        vector_store.add_chunks(chunks)

        self.doc_registry[doc_id] = {
            "document_id": doc_id,
            "document_name": doc_name,
            "file_path": abs_path,
            "page_count": page_count,
            "chunks_count": len(chunks),
            "status": "completed"
        }

        return {
            "success": True,
            "documentId": doc_id,
            "documentName": doc_name,
            "pageCount": page_count,
            "chunksCount": len(chunks),
            "message": f"Successfully ingested {doc_name} ({page_count} pages, {len(chunks)} chunks)"
        }

    def ingest_pdf_bytes(
        self,
        pdf_bytes: bytes,
        document_name: str,
        source_url: str,
        category: Optional[str] = None,
        document_id: Optional[str] = None,
        fallback_summary: Optional[str] = None
    ) -> Dict[str, Any]:
        """Extracts text from in-memory PDF bytes (e.g. downloaded from NSTU) and stores chunks."""
        doc_id = document_id or make_stable_id("nstu-pdf", source_url)
        cat = category or classify_nstu_url(source_url, document_name)

        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        page_count = len(doc)
        pages_data = []
        total_chars = 0

        for idx in range(page_count):
            raw = doc[idx].get_text("text")
            cleaned = pdf_extractor.clean_text(raw)
            total_chars += len(cleaned)
            pages_data.append({
                "page": idx + 1,
                "text": cleaned,
                "char_count": len(cleaned),
                "is_empty": len(cleaned) == 0
            })
        doc.close()

        # For scanned/image-only PDFs, preserve a metadata summary chunk so title & URL remain searchable
        if total_chars == 0:
            summary_text = (
                f"Document Title: {document_name}\n"
                f"Category: {cat}\n"
                f"Official PDF URL: {source_url}\n"
                f"Total Pages: {page_count}\n"
                f"Note: This official NSTU PDF document appears to be a scanned image document without selectable text. "
                f"{fallback_summary or ''}\n"
                f"Users can access and download the full document directly from: {source_url}"
            ).strip()
            pages_data = [{
                "page": 1,
                "text": summary_text,
                "char_count": len(summary_text),
                "is_empty": False
            }]

        chunks = text_chunker.chunk_document_pages(
            pages_data=pages_data,
            document_id=doc_id,
            document_name=document_name,
            source_type="pdf",
            source_url=source_url,
            category=cat
        )

        if chunks:
            vector_store.add_chunks(chunks)

        return {
            "success": True,
            "documentId": doc_id,
            "documentName": document_name,
            "sourceUrl": source_url,
            "category": cat,
            "pageCount": page_count,
            "chunksCount": len(chunks),
            "scanned": total_chars == 0
        }

    def ingest_webpage(
        self,
        url: str,
        title: str,
        text: str,
        category: Optional[str] = None,
        document_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """Chunks and indexes a scraped webpage into ChromaDB."""
        doc_id = document_id or make_stable_id("nstu-web", url)
        cat = category or classify_nstu_url(url, title)

        pages_data = [{
            "page": 1,
            "text": text,
            "char_count": len(text),
            "is_empty": len(text.strip()) == 0
        }]

        chunks = text_chunker.chunk_document_pages(
            pages_data=pages_data,
            document_id=doc_id,
            document_name=title,
            source_type="webpage",
            source_url=url,
            category=cat
        )

        if chunks:
            vector_store.add_chunks(chunks)

        return {
            "success": True,
            "documentId": doc_id,
            "documentName": title,
            "sourceUrl": url,
            "category": cat,
            "pageCount": 1,
            "chunksCount": len(chunks)
        }

    def ingest_url(self, url: str, category: Optional[str] = None) -> Dict[str, Any]:
        """Fetches a single URL (HTML or PDF) and ingests it into ChromaDB."""
        parsed = fetch_and_parse_url(url)
        if parsed.get("is_pdf"):
            fname = url.rsplit("/", 1)[-1] or "document.pdf"
            res = self.ingest_pdf_bytes(
                pdf_bytes=parsed["content"],
                document_name=fname,
                source_url=url,
                category=category
            )
            res["message"] = f"Successfully ingested PDF from URL ({res['pageCount']} pages, {res['chunksCount']} chunks)"
            return res

        res = self.ingest_webpage(
            url=url,
            title=parsed["title"],
            text=parsed["text"],
            category=category or parsed["category"]
        )
        res["message"] = f"Successfully ingested webpage '{parsed['title']}' ({res['chunksCount']} chunks)"
        return res

    def query(
        self,
        question: str,
        conversation_id: Optional[str] = None,
        conversation_history: Optional[List[Dict[str, str]]] = None,
        top_k: Optional[int] = None,
        similarity_threshold: Optional[float] = None
    ) -> Dict[str, Any]:
        """Retrieves relevant NSTU chunks and generates a grounded response."""
        start_time = time.time()
        k = top_k or settings.TOP_K
        thresh = similarity_threshold if similarity_threshold is not None else settings.SIMILARITY_THRESHOLD

        logger.info(f"Executing RAG query: '{question}' (top_k={k}, thresh={thresh})")

        chunks = vector_store.query(
            query_text=question,
            top_k=k,
            similarity_threshold=thresh
        )

        exec_time_ms = round((time.time() - start_time) * 1000, 2)

        if not chunks:
            answer = (
                "I could not find specific information regarding your question in the currently indexed NSTU documents and web pages.\n\n"
                "Please check the official NSTU website (https://nstu.edu.bd/) or contact your department or the Office of the Registrar."
            )
            return {
                "success": True,
                "conversationId": conversation_id,
                "answer": answer,
                "sources": [],
                "followUps": [
                    "What are the NSTU 3rd Convocation details?",
                    "What faculties and departments are at NSTU?",
                    "What are the latest official NSTU notices?"
                ],
                "retrieval": {
                    "chunksRetrieved": 0,
                    "topK": k,
                    "similarityThreshold": thresh,
                    "executionTimeMs": exec_time_ms
                },
                "model": settings.GEMINI_MODEL,
                "isFallback": False
            }

        llm_res = gemini_service.generate_grounded_answer(
            question=question,
            context_chunks=chunks,
            conversation_history=conversation_history
        )

        return {
            "success": True,
            "conversationId": conversation_id,
            "answer": llm_res["answer"],
            "sources": chunks,
            "followUps": llm_res.get("followUps", []),
            "retrieval": {
                "chunksRetrieved": len(chunks),
                "topK": k,
                "similarityThreshold": thresh,
                "executionTimeMs": exec_time_ms
            },
            "model": llm_res.get("model", settings.GEMINI_MODEL),
            "isFallback": llm_res.get("is_fallback", False),
            "debugInfo": {
                "question": question,
                "retrievedCount": len(chunks),
                "chunks": chunks,
                "executionTimeMs": exec_time_ms
            }
        }

    def delete_document(self, document_id: str) -> bool:
        """Deletes vector chunks and removes from registry."""
        vector_store.delete_document(document_id)
        if document_id in self.doc_registry:
            del self.doc_registry[document_id]
        return True

    def reprocess_document(self, document_id: str, file_path: Optional[str] = None) -> Dict[str, Any]:
        """Removes existing chunks and re-ingests the document."""
        path = file_path
        doc_name = None
        if not path and document_id in self.doc_registry:
            path = self.doc_registry[document_id].get("file_path")
            doc_name = self.doc_registry[document_id].get("document_name")

        if not path or not os.path.exists(path):
            raise FileNotFoundError(f"Cannot find source file for document {document_id}")

        self.delete_document(document_id)
        return self.ingest_pdf_file(file_path=path, document_id=document_id, document_name=doc_name)


rag_pipeline = RAGPipeline()
