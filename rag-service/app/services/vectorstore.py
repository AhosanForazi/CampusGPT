import os
import re
import logging
from typing import List, Dict, Any, Optional
import chromadb
from app.core.config import settings, get_absolute_path
from app.core.embeddings import embedding_service

logger = logging.getLogger(__name__)

COLLECTION_NAME = "campusgpt_university_docs"

STOPWORDS = {
    "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
    "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
    "do", "does", "did", "can", "could", "will", "would", "should", "may",
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
    "of", "with", "by", "from", "about", "as", "into", "that", "this",
    "there", "their", "they", "them", "it", "its", "nstu", "university",
    "কি", "কী", "কোন", "কবে", "কোথায়", "কিভাবে", "সংক্রান্ত", "তথ্য", "এবং", "ও", "এর", "থেকে"
}


def _extract_keywords(text: str) -> List[str]:
    """Extracts meaningful English & Bengali query tokens for hybrid lexical boosting."""
    tokens = re.findall(r'[\w\u0980-\u09FF]{2,}', text.lower())
    return [t for t in tokens if t not in STOPWORDS]


class VectorStoreService:
    def __init__(self):
        self.chroma_path = str(get_absolute_path(settings.CHROMA_DB_PATH))
        os.makedirs(self.chroma_path, exist_ok=True)
        logger.info(f"Initializing persistent ChromaDB client at: {self.chroma_path}")
        self.client = chromadb.PersistentClient(path=self.chroma_path)
        self.collection = self.client.get_or_create_collection(
            name=COLLECTION_NAME,
            metadata={"hnsw:space": "cosine"}
        )

    def add_chunks(self, chunks: List[Dict[str, Any]], batch_size: int = 100):
        """Generates embeddings and inserts chunks into ChromaDB in safe batches."""
        if not chunks:
            return

        total = len(chunks)
        logger.info(f"Generating embeddings and upserting {total} chunks into ChromaDB...")

        for start in range(0, total, batch_size):
            batch = chunks[start:start + batch_size]
            ids = [c["chunk_id"] for c in batch]
            texts = [c["text"] for c in batch]
            metadatas = [
                {
                    "document_id": str(c["document_id"]),
                    "document_name": str(c["document_name"]),
                    "chunk_index": int(c["chunk_index"]),
                    "page_number": int(c["page_number"]),
                    "upload_date": str(c["upload_date"]),
                    "source_type": str(c["source_type"]),
                    "source_url": str(c.get("source_url") or ""),
                    "category": str(c.get("category") or "")
                }
                for c in batch
            ]

            embeddings = embedding_service.encode(texts)
            self.collection.upsert(
                ids=ids,
                embeddings=embeddings,
                documents=texts,
                metadatas=metadatas
            )

        logger.info(f"Successfully stored {total} chunks in ChromaDB.")

    def query(
        self,
        query_text: str,
        top_k: int = 6,
        similarity_threshold: float = 0.25,
        filter_doc_id: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """
        Hybrid Retrieval:
        1. Fetches top (top_k * 4) dense candidates from ChromaDB via cosine similarity.
        2. Filters out candidates below similarity_threshold.
        3. Applies a light lexical keyword boost on document title + body and prioritizes
           full-text passages over metadata-only scanned-PDF stubs.
        4. Deduplicates identical document/page excerpts and returns top_k results.
        """
        total_in_db = self.collection.count()
        if total_in_db == 0:
            return []

        query_embedding = embedding_service.encode_query(query_text)
        where_filter = {"document_id": filter_doc_id} if filter_doc_id else None
        fetch_n = min(max(top_k * 4, 24), total_in_db)

        results = self.collection.query(
            query_embeddings=[query_embedding],
            n_results=fetch_n,
            where=where_filter,
            include=["documents", "metadatas", "distances"]
        )

        if not results or not results["ids"] or not results["ids"][0]:
            return []

        keywords = _extract_keywords(query_text)
        ids = results["ids"][0]
        docs = results["documents"][0]
        metas = results["metadatas"][0]
        distances = results["distances"][0]

        scored_candidates = []
        for i in range(len(ids)):
            distance = distances[i]
            similarity = max(0.0, min(1.0, 1.0 - distance))
            if similarity < similarity_threshold:
                continue

            meta = metas[i]
            doc_name = meta.get("document_name", "Unknown Document")
            doc_text = docs[i]
            doc_lower = f"{doc_name} {doc_text}".lower()

            # Lexical keyword boost (up to +0.20)
            lexical_boost = 0.0
            if keywords:
                hits = sum(1 for kw in keywords if kw in doc_lower)
                title_hits = sum(1 for kw in keywords if kw in doc_name.lower())
                lexical_boost = min(0.20, (hits / len(keywords)) * 0.14 + (title_hits / len(keywords)) * 0.08)

            # Slight penalty for scanned-PDF stubs lacking body text when full text exists
            is_stub = "scanned image document without selectable text" in doc_text
            stub_penalty = 0.15 if is_stub else 0.0

            combined_score = similarity + lexical_boost - stub_penalty

            scored_candidates.append({
                "_combined": combined_score,
                "chunkId": ids[i],
                "documentId": meta.get("document_id", "unknown"),
                "documentName": doc_name,
                "page": int(meta.get("page_number", 1)),
                "relevanceScore": round(float(similarity), 4),
                "excerpt": doc_text,
                "sourceUrl": meta.get("source_url") or None,
                "sourceType": meta.get("source_type", "pdf"),
                "category": meta.get("category") or None
            })

        scored_candidates.sort(key=lambda x: x["_combined"], reverse=True)

        # Deduplicate near-identical URLs or exact same excerpt prefix
        final_results = []
        seen_keys = set()
        for item in scored_candidates:
            dedup_key = (item.get("sourceUrl") or item["documentId"], item["page"])
            if dedup_key in seen_keys and len(scored_candidates) > top_k:
                continue
            seen_keys.add(dedup_key)
            item.pop("_combined", None)
            final_results.append(item)
            if len(final_results) >= top_k:
                break

        return final_results

    def delete_document(self, document_id: str):
        """Removes all chunks associated with a document_id from ChromaDB."""
        try:
            self.collection.delete(where={"document_id": document_id})
            logger.info(f"Deleted chunks for document {document_id} from ChromaDB.")
        except Exception as e:
            logger.error(f"Error deleting document {document_id} from ChromaDB: {e}")
            raise

    def get_stats(self) -> Dict[str, Any]:
        """Returns collection stats."""
        total_chunks = self.collection.count()
        return {
            "total_chunks": total_chunks,
            "collection_name": COLLECTION_NAME,
            "chroma_path": self.chroma_path
        }

    def clear_all(self):
        """Deletes all items in collection."""
        try:
            self.client.delete_collection(COLLECTION_NAME)
            self.collection = self.client.get_or_create_collection(
                name=COLLECTION_NAME,
                metadata={"hnsw:space": "cosine"}
            )
            logger.info("ChromaDB collection cleared successfully.")
        except Exception as e:
            logger.error(f"Error clearing ChromaDB collection: {e}")
            raise


vector_store = VectorStoreService()
