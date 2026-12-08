from functools import lru_cache
from pathlib import Path
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Typed application settings loaded from environment variables or backend/.env."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: str = Field(default="development")
    log_level: str = Field(default="INFO")
    cors_origins: str = Field(default="http://localhost:5173")

    # Secrets — stored as SecretStr so repr/serialization never exposes them.
    database_url: SecretStr | None = Field(default=None)
    gemini_api_key: SecretStr | None = Field(default=None)

    # Gemini model configuration
    gemini_chat_model: str = Field(default="gemini-3.8-flash")
    gemini_fallback_chat_model: str | None = Field(default="gemini-3.5-flash-lite")
    gemini_generation_max_retries: int = Field(default=3, ge=0, le=6)
    gemini_retry_base_seconds: float = Field(default=1.0, ge=0.0, le=10.0)
    gemini_retry_max_seconds: float = Field(default=12.0, ge=1.0, le=60.0)
    gemini_embedding_model: str = Field(default="gemini-embedding-001")
    embedding_dimensions: int = Field(default=768, ge=768, le=768)

    # Upload & chunking limits
    max_upload_size_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)
    chunk_size_chars: int = Field(default=1000, ge=200, le=4000)
    chunk_overlap_chars: int = Field(default=150, ge=0, le=1000)

    # Retrieval & generation
    top_k_chunks: int = Field(default=6, ge=1, le=20)
    min_similarity_score: float = Field(default=0.25, ge=0.0, le=1.0)
    max_history_messages: int = Field(default=10, ge=0, le=30)

    # DB pool settings
    db_pool_min_size: int = Field(default=1, ge=1, le=10)
    db_pool_max_size: int = Field(default=10, ge=1, le=50)
    db_connect_timeout_seconds: int = Field(default=10, ge=2, le=60)

    @model_validator(mode="after")
    def validate_chunking_bounds(self) -> "Settings":
        if self.chunk_overlap_chars >= self.chunk_size_chars:
            raise ValueError("chunk_overlap_chars must be strictly less than chunk_size_chars")
        return self

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def require_database_url(self) -> str:
        if self.database_url is None or not self.database_url.get_secret_value().strip():
            raise RuntimeError("DATABASE_URL is not configured.")
        return self.database_url.get_secret_value().strip()

    def require_gemini_api_key(self) -> str:
        if self.gemini_api_key is None or not self.gemini_api_key.get_secret_value().strip():
            raise RuntimeError("GEMINI_API_KEY is not configured.")
        return self.gemini_api_key.get_secret_value().strip()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
