import re
import datetime
import logging
from typing import List, Dict, Any, Optional
from app.core.config import settings

logger = logging.getLogger(__name__)


class TextChunker:
    """
    Splits document text into overlapping chunks respecting sentence/paragraph boundaries
    (supporting both English punctuation and Bengali dari '।') while preserving metadata.
    """

    def __init__(self, chunk_size: int = None, chunk_overlap: int = None):
        self.chunk_size = chunk_size or settings.CHUNK_SIZE
        self.chunk_overlap = chunk_overlap or settings.CHUNK_OVERLAP
        # ~4 characters per token on average
        self.target_chars = self.chunk_size * 4
        self.overlap_chars = self.chunk_overlap * 4

    def _split_into_sentences(self, text: str) -> List[str]:
        """Splits text cleanly along paragraph and sentence boundaries (English & Bengali)."""
        paragraphs = re.split(r'\n{2,}|\n(?=#{1,3}\s)', text)
        sentences = []
        for p in paragraphs:
            p = p.strip()
            if not p:
                continue
            # Split by ., ?, !, or Bengali dari (।) followed by whitespace
            sub_sents = re.split(r'(?<=[.?!।])\s+', p)
            for s in sub_sents:
                s = s.strip()
                if not s:
                    continue
                # Guard against huge unbroken lines/tables (> target_chars)
                if len(s) > self.target_chars:
                    lines = s.splitlines()
                    for line in lines:
                        line = line.strip()
                        if line:
                            sentences.append(line)
                else:
                    sentences.append(s)
        return sentences

    def chunk_document_pages(
        self,
        pages_data: List[Dict[str, Any]],
        document_id: str,
        document_name: str,
        source_type: str = "pdf",
        source_url: Optional[str] = None,
        category: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Chunks page text while preserving page number boundaries and metadata."""
        all_chunks = []
        chunk_global_idx = 0
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

        for page_item in pages_data:
            page_num = page_item["page"]
            page_text = page_item["text"]
            if not page_text or page_item.get("is_empty"):
                continue

            sentences = self._split_into_sentences(page_text)
            if not sentences:
                continue

            current_chunk_sentences = []
            current_len = 0

            for sent in sentences:
                sent_len = len(sent)

                if current_len + sent_len > self.target_chars and current_chunk_sentences:
                    chunk_text = " ".join(current_chunk_sentences).strip()
                    if chunk_text:
                        chunk_id = f"{document_id}_p{page_num}_c{chunk_global_idx}"
                        all_chunks.append({
                            "chunk_id": chunk_id,
                            "chunk_index": chunk_global_idx,
                            "document_id": document_id,
                            "document_name": document_name,
                            "page_number": page_num,
                            "text": chunk_text,
                            "upload_date": now_iso,
                            "source_type": source_type,
                            "source_url": source_url or "",
                            "category": category or ("PDF Document" if source_type == "pdf" else "Web Page")
                        })
                        chunk_global_idx += 1

                    overlap_sentences = []
                    overlap_len = 0
                    for prev_sent in reversed(current_chunk_sentences):
                        if overlap_len + len(prev_sent) <= self.overlap_chars:
                            overlap_sentences.insert(0, prev_sent)
                            overlap_len += len(prev_sent)
                        else:
                            break
                    current_chunk_sentences = overlap_sentences
                    current_len = overlap_len

                current_chunk_sentences.append(sent)
                current_len += sent_len

            if current_chunk_sentences:
                chunk_text = " ".join(current_chunk_sentences).strip()
                if chunk_text:
                    chunk_id = f"{document_id}_p{page_num}_c{chunk_global_idx}"
                    all_chunks.append({
                        "chunk_id": chunk_id,
                        "chunk_index": chunk_global_idx,
                        "document_id": document_id,
                        "document_name": document_name,
                        "page_number": page_num,
                        "text": chunk_text,
                        "upload_date": now_iso,
                        "source_type": source_type,
                        "source_url": source_url or "",
                        "category": category or ("PDF Document" if source_type == "pdf" else "Web Page")
                    })
                    chunk_global_idx += 1

        logger.info(f"Generated {len(all_chunks)} chunks for {document_name} ({document_id})")
        return all_chunks


text_chunker = TextChunker()
