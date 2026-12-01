import os
import re
import logging
from typing import List, Dict, Any
import fitz  # PyMuPDF

logger = logging.getLogger(__name__)

class PDFExtractor:
    """Extracts text page by page from PDF files using PyMuPDF (fitz) with metadata and cleaning."""

    @staticmethod
    def clean_text(text: str) -> str:
        """Cleans extracted text while preserving meaningful paragraphs."""
        if not text:
            return ""
        # Normalize multiple spaces and non-breaking spaces
        text = text.replace('\xa0', ' ')
        text = re.sub(r'[ \t]+', ' ', text)
        # Normalize excessive newlines (more than 2 consecutive newlines)
        text = re.sub(r'\n{3,}', '\n\n', text)
        return text.strip()

    def extract_from_path(self, file_path: str) -> List[Dict[str, Any]]:
        """
        Extracts pages from a given PDF path.
        Returns a list of dicts: [{"page": 1, "text": "...", "char_count": 500}]
        """
        if not os.path.exists(file_path):
            raise FileNotFoundError(f"PDF file not found at: {file_path}")

        try:
            doc = fitz.open(file_path)
        except Exception as e:
            logger.error(f"Failed to open PDF at {file_path}: {e}")
            raise ValueError(f"Invalid or corrupted PDF file: {e}")

        pages_data = []
        total_pages = len(doc)
        logger.info(f"Extracting {total_pages} pages from: {file_path}")

        for page_idx in range(total_pages):
            page_num = page_idx + 1  # 1-indexed
            try:
                page = doc[page_idx]
                raw_text = page.get_text("text")
                cleaned = self.clean_text(raw_text)
                
                # Check for empty page
                is_empty = len(cleaned) == 0
                pages_data.append({
                    "page": page_num,
                    "text": cleaned,
                    "char_count": len(cleaned),
                    "is_empty": is_empty
                })
            except Exception as pe:
                logger.warning(f"Error extracting page {page_num}: {pe}")
                pages_data.append({
                    "page": page_num,
                    "text": "",
                    "char_count": 0,
                    "is_empty": True,
                    "error": str(pe)
                })

        doc.close()
        return pages_data

pdf_extractor = PDFExtractor()
