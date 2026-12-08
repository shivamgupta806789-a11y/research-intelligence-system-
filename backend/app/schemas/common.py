from typing import Literal
from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    database: str
    pgvector: bool
    latency_ms: float | None = None


class ModelProbeResult(BaseModel):
    model: str
    available: bool
    latency_ms: float
    retry_count: int
    error_category: str | None = None
    detail: str


class GenerationHealthResponse(BaseModel):
    effective_status: Literal["ok", "degraded", "unavailable"]
    primary_model: str
    fallback_model: str | None = None
    embedding_model: str
    embedding_dimensions: int
    primary: ModelProbeResult | None = None
    fallback: ModelProbeResult | None = None
    detail: str | None = None


class ErrorResponse(BaseModel):
    detail: str
