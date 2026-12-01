from pathlib import Path
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # Base paths
    BASE_DIR: Path = Path(__file__).resolve().parent.parent.parent.parent

    # RAG service server settings
    RAG_HOST: str = "0.0.0.0"
    RAG_PORT: int = 8000

    # Google Gemini settings
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"

    # Embedding settings (multilingual English + Bangla)
    EMBEDDING_MODEL: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"

    # Storage settings
    CHROMA_DB_PATH: str = "./data/chroma"
    UPLOAD_DIR: str = "./data/uploads"

    # RAG Parameters
    CHUNK_SIZE: int = 500  # approximate tokens
    CHUNK_OVERLAP: int = 100
    TOP_K: int = 6
    SIMILARITY_THRESHOLD: float = 0.25  # Min cosine similarity score (0.0 to 1.0)

    # Auto-demo ingestion (disabled by default)
    AUTO_INGEST_DEMO: bool = False

    class Config:
        env_file = str(Path(__file__).resolve().parent.parent.parent.parent / ".env")
        extra = "ignore"


settings = Settings()


def get_absolute_path(rel_or_abs_path: str) -> Path:
    """Resolve relative paths relative to BASE_DIR."""
    p = Path(rel_or_abs_path)
    if not p.is_absolute():
        p = settings.BASE_DIR / p
    return p.resolve()
