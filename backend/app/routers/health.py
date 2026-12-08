from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse

from app.config import Settings
from app.db.connection import DatabaseManager
from app.schemas.common import GenerationHealthResponse, HealthResponse, ModelProbeResult
from app.services.generation import GeminiGenerationClient

router = APIRouter(tags=["health"])


@router.get("/api/health", response_model=HealthResponse)
async def health_check(request: Request) -> JSONResponse:
    db: DatabaseManager = request.app.state.db
    result = await db.check_health()
    is_healthy = result["database"] == "ok" and bool(result["pgvector"])
    payload = HealthResponse(
        status="ok" if is_healthy else "degraded",
        database=str(result["database"]),
        pgvector=bool(result["pgvector"]),
        latency_ms=result["latency_ms"] if isinstance(result["latency_ms"], float) else None,
    )
    return JSONResponse(
        status_code=status.HTTP_200_OK if is_healthy else status.HTTP_503_SERVICE_UNAVAILABLE,
        content=payload.model_dump(),
    )


@router.get("/api/health/generation", response_model=GenerationHealthResponse)
async def generation_health_check(request: Request) -> JSONResponse:
    settings: Settings = request.app.state.settings
    gen_client: GeminiGenerationClient | None = getattr(
        request.app.state, "generation_client", None
    )

    if gen_client is None:
        payload = GenerationHealthResponse(
            effective_status="unavailable",
            primary_model=settings.gemini_chat_model,
            fallback_model=settings.gemini_fallback_chat_model,
            embedding_model=settings.gemini_embedding_model,
            embedding_dimensions=settings.embedding_dimensions,
            detail="GEMINI_API_KEY is not configured.",
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=payload.model_dump(),
        )

    primary_raw = await gen_client.probe_model(gen_client.primary_model, max_retries=1)
    primary_res = ModelProbeResult(**primary_raw)

    fallback_res: ModelProbeResult | None = None
    if gen_client.fallback_model:
        fallback_raw = await gen_client.probe_model(gen_client.fallback_model, max_retries=1)
        fallback_res = ModelProbeResult(**fallback_raw)

    if primary_res.available:
        effective = "ok"
        http_code = status.HTTP_200_OK
        detail = f"Primary model '{gen_client.primary_model}' is responding normally."
    elif fallback_res and fallback_res.available:
        effective = "degraded"
        http_code = status.HTTP_200_OK
        detail = (
            f"Primary model '{gen_client.primary_model}' failed ({primary_res.error_category}); "
            f"fallback model '{gen_client.fallback_model}' is operational."
        )
    else:
        effective = "unavailable"
        http_code = status.HTTP_503_SERVICE_UNAVAILABLE
        detail = (
            f"Both primary ('{gen_client.primary_model}': {primary_res.error_category}) and "
            f"fallback ('{gen_client.fallback_model}': {fallback_res.error_category if fallback_res else 'none'}) "
            "failed generation verification."
        )

    payload = GenerationHealthResponse(
        effective_status=effective,
        primary_model=gen_client.primary_model,
        fallback_model=gen_client.fallback_model,
        embedding_model=settings.gemini_embedding_model,
        embedding_dimensions=settings.embedding_dimensions,
        primary=primary_res,
        fallback=fallback_res,
        detail=detail,
    )
    return JSONResponse(status_code=http_code, content=payload.model_dump())
