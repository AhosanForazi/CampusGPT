import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.services.vectorstore import vector_store
from app.routes import ingest, query, admin

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("campusgpt-rag")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Initializing CampusGPT RAG Microservice (NSTU Knowledge Base)...")
    stats = vector_store.get_stats()
    logger.info(f"Connected to ChromaDB collection '{stats['collection_name']}' ({stats['total_chunks']} indexed chunks).")
    yield
    logger.info("Shutting down CampusGPT RAG Microservice...")


app = FastAPI(
    title="CampusGPT NSTU RAG Engine",
    description="Vector search, PDF/Web extraction, multilingual embedding, and grounded LLM service for NSTU",
    version="2.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ingest.router)
app.include_router(query.router)
app.include_router(admin.router)


@app.get("/")
def root():
    return {
        "service": "CampusGPT NSTU RAG Microservice",
        "status": "online",
        "docs_url": "/docs"
    }
