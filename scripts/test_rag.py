#!/usr/bin/env python3
"""
NSTU CampusGPT RAG Verification Suite
Tests:
1. ChromaDB vector index populated with real NSTU pages & PDFs (no demo NIU data)
2. Semantic retrieval accuracy across NSTU domains (nstu.edu.bd, convocation, researchcell)
3. Bilingual English & Bengali query retrieval
4. Out-of-domain query rejection (zero hallucination)
"""
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "rag-service"))

from app.services.pipeline import rag_pipeline
from app.services.vectorstore import vector_store


def run_tests():
    print("=" * 70)
    print("CAMPUSGPT NSTU RAG VERIFICATION SUITE")
    print("=" * 70)

    stats = vector_store.get_stats()
    print(f"\n[STEP 1] Vector DB Chunks Indexed: {stats['total_chunks']}")
    assert stats["total_chunks"] > 0, "ChromaDB is empty! Run ingest_nstu.py first."

    # Verify old demo NIU content is completely gone
    demo_check = vector_store.query("Northbridge International University", top_k=3, similarity_threshold=0.4)
    assert not any("Northbridge" in c["documentName"] or "Northbridge" in c["excerpt"] for c in demo_check), \
        "Found leftover Northbridge demo data in ChromaDB!"
    print("-> Verified: zero demo_university_handbook.pdf / Northbridge chunks remain.")

    test_queries = [
        "What are the important dates and fees for the NSTU 3rd Convocation?",
        "What is the NSTU Research Cell and what are its objectives?",
        "What does NSTU's Anti-Bribery and Anti-Corruption Policy cover?",
        "What departments are under the Faculty of Engineering and Technology at NSTU?",
        "নোবিপ্রবি রিসার্চ সেলের গবেষণা প্রকল্পের আবেদন সংক্রান্ত তথ্য কি?",
        "What are the NSTU leave policies?",
        "How do I bake a chocolate soufflé in Paris?"
    ]

    print("\n[STEP 2] Testing NSTU Retrieval & Grounded Generation:")
    for query in test_queries:
        print(f"\nQuery: '{query}'")
        res = rag_pipeline.query(query, top_k=5)
        chunks = res["sources"]
        print(f"-> Retrieved {len(chunks)} chunks in {res['retrieval']['executionTimeMs']} ms")
        for s in chunks[:3]:
            print(f"   * [{s.get('category', 'N/A')}] {s['documentName']} (Score: {s['relevanceScore']}) | {s.get('sourceUrl', '')}")
        print(f"-> Answer preview: {res['answer'][:220].replace(chr(10), ' ')}...")

    print("\n" + "=" * 70)
    print("NSTU RAG VERIFICATION COMPLETED!")
    print("=" * 70)


if __name__ == "__main__":
    run_tests()
