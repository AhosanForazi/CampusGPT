#!/usr/bin/env python3
"""
NSTU Knowledge Base Crawler & Vector Ingestion Script
Crawls:
  1. https://nstu.edu.bd/ (All pages, policies, notices, rules & regulations, departments, offices, PDFs)
  2. https://convocation.nstu.edu.bd/ (3rd Convocation portal, dates, fees, eligibility, guidelines)
  3. https://researchcell.nstu.ac.bd/ (Research Cell overview, instructions, FAQs, circulars, principle PDF)

Extracts clean text, generates multilingual embeddings (English + Bangla),
stores vectors in persistent ChromaDB, and registers sources in SQLite.
"""
import os
import sys
import json
import sqlite3
import datetime
import logging
from pathlib import Path
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urlparse, urljoin

import requests

# Setup path
ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "rag-service"))

from app.core.config import settings, get_absolute_path
from app.services.web_scraper import fetch_and_parse_url, classify_nstu_url, HEADERS
from app.services.pipeline import rag_pipeline, make_stable_id
from app.services.vectorstore import vector_store

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger("nstu-ingester")

ALLOWED_DOMAINS = {
    "nstu.edu.bd",
    "www.nstu.edu.bd",
    "convocation.nstu.edu.bd",
    "researchcell.nstu.ac.bd",
}

SEED_URLS = [
    "https://nstu.edu.bd/",
    "https://nstu.edu.bd/about/nstu",
    "https://nstu.edu.bd/academic/calendar",
    "https://nstu.edu.bd/services/academic-programs",
    "https://nstu.edu.bd/scholarships",
    "https://nstu.edu.bd/services/viewNotice",
    "https://nstu.edu.bd/services/viewRulesAndRegulations",
    "https://nstu.edu.bd/services/viewFormsAndDownloads",
    "https://nstu.edu.bd/services/viewPressRelease",
    "https://nstu.edu.bd/services/viewNocAndGo",
    "https://nstu.edu.bd/services/viewTender",
    "https://nstu.edu.bd/departments/list",
    "https://nstu.edu.bd/faculty/list/all",
    "https://nstu.edu.bd/institue/list",
    "https://nstu.edu.bd/frontend/offices/viewAllOffices",
    "https://nstu.edu.bd/services/viewCentralLibrary",
    "https://nstu.edu.bd/services/viewHalls",
    "https://nstu.edu.bd/services/viewMedicalCenter",
    "https://nstu.edu.bd/services/viewViceChancellor",
    "https://nstu.edu.bd/services/viewProViceChancellor",
    "https://nstu.edu.bd/services/viewTreasurer",
    "https://nstu.edu.bd/services/viewRegentBoard",
    "https://nstu.edu.bd/services/institutional-email",
    "https://nstu.edu.bd/services/sdg",
    "https://nstu.edu.bd/services/monthly/report",
    "https://nstu.edu.bd/services/viewEmergencyCall",
    "https://nstu.edu.bd/services/viewAPA",
    "https://nstu.edu.bd/convocation",
    "https://nstu.edu.bd/research/cell",
    "https://convocation.nstu.edu.bd/",
    "https://convocation.nstu.edu.bd/notice",
    "https://convocation.nstu.edu.bd/guidelines",
    "https://researchcell.nstu.ac.bd/",
    "https://researchcell.nstu.ac.bd/about/research/cell",
    "https://researchcell.nstu.ac.bd/instruction",
    "https://researchcell.nstu.ac.bd/faq",
    "https://researchcell.nstu.ac.bd/circular",
    "https://researchcell.nstu.ac.bd/contact",
]

SKIP_PATH_SUBSTRINGS = (
    "/login",
    "/register",
    "/password",
    "/forgot-id",
    "/payment/check",
    "viewundermaintenance",
    "/developer/",
    "/photo-frame",
)

SKIP_EXTENSIONS = (
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".ico",
    ".mp4", ".mp3", ".zip", ".rar", ".docx", ".xlsx", ".pptx", ".css", ".js"
)


def normalize_url(url: str) -> str:
    parsed = urlparse(url.strip())
    scheme = parsed.scheme or "https"
    netloc = parsed.netloc.lower()
    path = parsed.path or "/"
    if path != "/" and path.endswith("/"):
        path = path.rstrip("/")
    # Strip tracking parameters like utm_source
    query_parts = [q for q in parsed.query.split("&") if q and not q.lower().startswith("utm_")]
    query = f"?{'&'.join(query_parts)}" if query_parts else ""
    return f"{scheme}://{netloc}{path}{query}"


def is_allowed_page(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.netloc.lower() not in ALLOWED_DOMAINS:
        return False
    lower = url.lower()
    if any(lower.endswith(ext) or f"{ext}?" in lower for ext in SKIP_EXTENSIONS):
        return False
    if any(skip in lower for skip in SKIP_PATH_SUBSTRINGS):
        return False
    # Limit press release pagination to first 5 pages
    if "page=" in lower:
        try:
            pnum = int(lower.split("page=")[1].split("&")[0])
            if pnum > 5:
                return False
        except Exception:
            return False
    return True


def should_download_pdf(url: str) -> bool:
    lower = url.lower()
    # Individual employee NOC/GO passport PDFs (160+) are already indexed via the NOC & GO table summary
    if "/noc-and-go/" in lower:
        return False
    return ".pdf" in lower


def crawl_all_pages(max_pages: int = 350):
    visited_pages = set()
    queue = deque()
    for s in SEED_URLS:
        nu = normalize_url(s)
        if nu not in visited_pages:
            visited_pages.add(nu)
            queue.append(nu)

    pages_collected = []
    discovered_pdfs = {}  # pdf_url -> {url, title}

    logger.info(f"Starting BFS crawl across NSTU domains with {len(queue)} seed URLs...")

    def process_one(url: str):
        return url, fetch_and_parse_url(url, timeout=20)

    while queue and len(pages_collected) < max_pages:
        batch = []
        while queue and len(batch) < 10:
            batch.append(queue.popleft())

        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = {pool.submit(process_one, u): u for u in batch}
            for fut in as_completed(futures):
                u = futures[fut]
                try:
                    _, parsed = fut.result()
                except Exception as e:
                    logger.warning(f"Failed fetching page {u}: {e}")
                    continue

                if parsed.get("is_pdf"):
                    if should_download_pdf(u) and u not in discovered_pdfs:
                        discovered_pdfs[u] = {"url": u, "title": u.rsplit("/", 1)[-1]}
                    continue

                # Record webpage if it has meaningful content
                if parsed.get("char_count", 0) >= 80:
                    pages_collected.append(parsed)

                # Collect PDFs found on page
                for pdf_info in parsed.get("pdf_links", []):
                    pdf_u = normalize_url(pdf_info["url"])
                    if should_download_pdf(pdf_u):
                        if pdf_u not in discovered_pdfs or len(pdf_info["title"]) > len(discovered_pdfs[pdf_u]["title"]):
                            discovered_pdfs[pdf_u] = {
                                "url": pdf_info["url"],
                                "title": pdf_info["title"]
                            }

                # Queue new internal HTML links
                for link in parsed.get("internal_links", []):
                    nl = normalize_url(link)
                    if ".pdf" in nl.lower():
                        if should_download_pdf(nl) and nl not in discovered_pdfs:
                            discovered_pdfs[nl] = {"url": link, "title": link.rsplit("/", 1)[-1]}
                        continue
                    if nl not in visited_pages and is_allowed_page(nl) and len(visited_pages) < max_pages:
                        visited_pages.add(nl)
                        queue.append(nl)

        logger.info(
            f"Crawl progress: {len(pages_collected)} pages extracted | "
            f"{len(discovered_pdfs)} PDFs discovered | {len(queue)} queued"
        )

    return pages_collected, list(discovered_pdfs.values())


def download_and_ingest_pdfs(pdf_list):
    ingested_docs = []

    def handle_pdf(item):
        url = item["url"]
        title = item["title"]
        resp = requests.get(url, timeout=30, headers=HEADERS)
        resp.raise_for_status()
        res = rag_pipeline.ingest_pdf_bytes(
            pdf_bytes=resp.content,
            document_name=title,
            source_url=url,
            category=classify_nstu_url(url, title)
        )
        res["fileSize"] = len(resp.content)
        return res

    logger.info(f"Downloading & ingesting {len(pdf_list)} official NSTU PDFs...")
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(handle_pdf, item): item for item in pdf_list}
        for idx, fut in enumerate(as_completed(futures), 1):
            item = futures[fut]
            try:
                res = fut.result()
                ingested_docs.append(res)
                if idx % 10 == 0 or idx == len(pdf_list):
                    logger.info(f"PDF ingestion progress: {idx}/{len(pdf_list)}")
            except Exception as e:
                logger.warning(f"Failed PDF {item['url']}: {e}")

    return ingested_docs


def sync_to_sqlite(web_docs, pdf_docs):
    """Registers all ingested NSTU web pages and PDFs in the backend SQLite documents table."""
    db_path = get_absolute_path(os.getenv("SQLITE_DB_PATH", "./data/database/campusgpt.db"))
    os.makedirs(db_path.parent, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            file_path TEXT NOT NULL,
            file_size INTEGER DEFAULT 0,
            page_count INTEGER DEFAULT 0,
            chunks_count INTEGER DEFAULT 0,
            status TEXT NOT NULL,
            error_message TEXT,
            upload_date TEXT NOT NULL,
            is_demo INTEGER DEFAULT 0,
            source_type TEXT DEFAULT 'pdf',
            source_url TEXT,
            category TEXT
        )
    """)

    # Add columns if upgrading an existing DB
    existing_cols = {row[1] for row in cur.execute("PRAGMA table_info(documents)").fetchall()}
    for col, col_def in [("source_type", "TEXT DEFAULT 'pdf'"), ("source_url", "TEXT"), ("category", "TEXT")]:
        if col not in existing_cols:
            cur.execute(f"ALTER TABLE documents ADD COLUMN {col} {col_def}")

    # Remove any leftover demo entries
    cur.execute("DELETE FROM documents WHERE is_demo = 1 OR id LIKE 'demo-%'")

    now = datetime.datetime.now(datetime.timezone.utc).isoformat()

    for d in web_docs:
        cur.execute("""
            INSERT OR REPLACE INTO documents
            (id, name, file_path, file_size, page_count, chunks_count, status, error_message, upload_date, is_demo, source_type, source_url, category)
            VALUES (?, ?, ?, ?, ?, ?, 'completed', NULL, ?, 0, 'webpage', ?, ?)
        """, (
            d["documentId"],
            d["documentName"],
            d["sourceUrl"],
            d.get("fileSize", 0),
            d["pageCount"],
            d["chunksCount"],
            now,
            d["sourceUrl"],
            d["category"]
        ))

    for d in pdf_docs:
        note = "Scanned PDF (indexed via title & metadata)" if d.get("scanned") else None
        cur.execute("""
            INSERT OR REPLACE INTO documents
            (id, name, file_path, file_size, page_count, chunks_count, status, error_message, upload_date, is_demo, source_type, source_url, category)
            VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?, 0, 'pdf', ?, ?)
        """, (
            d["documentId"],
            d["documentName"],
            d["sourceUrl"],
            d.get("fileSize", 0),
            d["pageCount"],
            d["chunksCount"],
            note,
            now,
            d["sourceUrl"],
            d["category"]
        ))

    conn.commit()
    conn.close()
    logger.info(f"Synced {len(web_docs)} webpages and {len(pdf_docs)} PDFs to SQLite: {db_path}")


def main():
    logger.info("=" * 70)
    logger.info("NSTU COMPLETE KNOWLEDGE BASE INGESTION")
    logger.info(f"Embedding Model: {settings.EMBEDDING_MODEL}")
    logger.info("=" * 70)

    # Clear existing ChromaDB so no old demo chunks remain
    logger.info("Clearing existing ChromaDB collection before fresh NSTU indexing...")
    vector_store.clear_all()

    # 1. Crawl all HTML pages & discover PDFs
    pages, pdfs = crawl_all_pages(max_pages=350)

    # 2. Ingest HTML pages into ChromaDB
    logger.info(f"Chunking & embedding {len(pages)} NSTU web pages...")
    web_docs = []
    for p in pages:
        res = rag_pipeline.ingest_webpage(
            url=p["url"],
            title=p["title"],
            text=p["text"],
            category=p["category"]
        )
        res["fileSize"] = len(p["text"].encode("utf-8"))
        if res["chunksCount"] > 0:
            web_docs.append(res)

    # 3. Download & ingest discovered PDFs
    pdf_docs = download_and_ingest_pdfs(pdfs)

    # 4. Sync metadata into SQLite
    sync_to_sqlite(web_docs, pdf_docs)

    # 5. Save manifest summary
    stats = vector_store.get_stats()
    manifest_path = get_absolute_path("./data/nstu_sources_manifest.json")
    manifest = {
        "indexed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "embedding_model": settings.EMBEDDING_MODEL,
        "total_webpages": len(web_docs),
        "total_pdfs": len(pdf_docs),
        "total_vector_chunks": stats["total_chunks"],
        "sources": web_docs + pdf_docs
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    logger.info("=" * 70)
    logger.info("NSTU INGESTION COMPLETE!")
    logger.info(f"  Web Pages Indexed : {len(web_docs)}")
    logger.info(f"  PDF Docs Indexed  : {len(pdf_docs)}")
    logger.info(f"  Total Vector Chunks: {stats['total_chunks']}")
    logger.info(f"  Manifest Saved    : {manifest_path}")
    logger.info("=" * 70)


if __name__ == "__main__":
    main()
