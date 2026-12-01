#!/usr/bin/env python3
"""
Sync NSTU Knowledge Base from local ChromaDB + SQLite to Supabase (pgvector + Postgres).

Usage:
  1. Run supabase/schema.sql in your Supabase SQL Editor.
  2. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and GEMINI_API_KEY in .env.
  3. Run: .venv\Scripts\python.exe -u rag-service/sync_supabase.py
"""
import os
import sys
import time
import sqlite3
import logging
from pathlib import Path
from typing import List, Dict, Any

import requests
from google import genai
from google.genai import types

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "rag-service"))

from app.core.config import settings, get_absolute_path
from app.services.vectorstore import vector_store

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("sync-supabase")


def main():
    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    gemini_key = settings.GEMINI_API_KEY.strip()
    embed_model = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")

    if not supabase_url or not supabase_key:
        logger.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env")
        sys.exit(1)
    if not gemini_key:
        logger.error("Missing GEMINI_API_KEY in .env")
        sys.exit(1)

    headers = {
        "apikey": supabase_key,
        "Authorization": f"Bearer {supabase_key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates"
    }

    # 1. Load all chunks from local ChromaDB
    data = vector_store.collection.get(include=["documents", "metadatas"])
    ids = data["ids"]
    docs = data["documents"]
    metas = data["metadatas"]
    total = len(ids)
    logger.info(f"Loaded {total} NSTU chunks from local ChromaDB.")

    if total == 0:
        logger.error("Local ChromaDB is empty! Run rag-service/ingest_nstu.py first.")
        sys.exit(1)

    # 2. Sync documents table from local SQLite
    db_path = get_absolute_path(os.getenv("SQLITE_DB_PATH", "./data/database/campusgpt.db"))
    if db_path.exists():
        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM documents WHERE is_demo = 0").fetchall()
        conn.close()

        doc_payloads = [
            {
                "id": r["id"],
                "name": r["name"],
                "file_path": r["file_path"],
                "file_size": r["file_size"] or 0,
                "page_count": r["page_count"] or 1,
                "chunks_count": r["chunks_count"] or 0,
                "status": r["status"] or "completed",
                "error_message": r["error_message"],
                "upload_date": r["upload_date"],
                "is_demo": 0,
                "source_type": r["source_type"] or "webpage",
                "source_url": r["source_url"],
                "category": r["category"]
            }
            for r in rows
        ]
        for start in range(0, len(doc_payloads), 100):
            batch = doc_payloads[start:start + 100]
            resp = requests.post(f"{supabase_url}/rest/v1/documents", json=batch, headers=headers, timeout=30)
            if resp.status_code not in (200, 201, 204):
                logger.error(f"Failed syncing documents batch: {resp.status_code} {resp.text}")
                sys.exit(1)
        logger.info(f"Synced {len(doc_payloads)} documents metadata rows to Supabase.")

    # 3. Embed chunks with Gemini (768-dim) and upsert into Supabase nstu_chunks
    client = genai.Client(api_key=gemini_key)
    batch_size = 50
    synced = 0

    for start in range(0, total, batch_size):
        end = min(start + batch_size, total)
        batch_ids = ids[start:end]
        batch_texts = docs[start:end]
        batch_metas = metas[start:end]

        # Embed batch via Gemini API (retry on transient rate limits)
        embeddings = None
        for attempt in range(4):
            try:
                res = client.models.embed_content(
                    model=embed_model,
                    contents=batch_texts,
                    config=types.EmbedContentConfig(output_dimensionality=768)
                )
                embeddings = [e.values for e in res.embeddings]
                break
            except Exception as e:
                logger.warning(f"Embedding batch {start}-{end} attempt {attempt + 1} failed: {e}")
                time.sleep(2 ** attempt)

        if not embeddings:
            logger.error(f"Failed embedding batch {start}-{end}. Aborting.")
            sys.exit(1)

        rows_to_upsert: List[Dict[str, Any]] = []
        for idx, cid in enumerate(batch_ids):
            m = batch_metas[idx] or {}
            vec_str = "[" + ",".join(f"{v:.6f}" for v in embeddings[idx]) + "]"
            rows_to_upsert.append({
                "id": cid,
                "document_id": m.get("document_id", "unknown"),
                "document_name": m.get("document_name", "NSTU Document"),
                "chunk_index": int(m.get("chunk_index", 0)),
                "page_number": int(m.get("page_number", 1)),
                "source_type": m.get("source_type", "webpage"),
                "source_url": m.get("source_url") or None,
                "category": m.get("category") or None,
                "content": batch_texts[idx],
                "embedding": vec_str
            })

        resp = requests.post(
            f"{supabase_url}/rest/v1/nstu_chunks",
            json=rows_to_upsert,
            headers=headers,
            timeout=60
        )
        if resp.status_code not in (200, 201, 204):
            logger.error(f"Supabase upsert failed ({resp.status_code}): {resp.text}")
            sys.exit(1)

        synced += len(rows_to_upsert)
        logger.info(f"Synced {synced}/{total} chunks to Supabase pgvector...")
        time.sleep(0.3)

    logger.info("=" * 60)
    logger.info(f"SUCCESS! Uploaded {synced} NSTU vector chunks to Supabase pgvector.")
    logger.info("=" * 60)


if __name__ == "__main__":
    main()
