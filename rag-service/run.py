#!/usr/bin/env python3
"""
Entry point to run the CampusGPT RAG microservice using Uvicorn.
"""
import sys
import os

# Add rag-service directory to sys.path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import uvicorn
from app.core.config import settings

if __name__ == "__main__":
    print(f"[*] Starting CampusGPT RAG Microservice on http://{settings.RAG_HOST}:{settings.RAG_PORT}")
    uvicorn.run(
        "app.main:app",
        host=settings.RAG_HOST,
        port=settings.RAG_PORT,
        reload=False
    )
