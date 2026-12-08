from contextlib import asynccontextmanager
import logging
from typing import AsyncIterator

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import psycopg

from app.config import Settings, get_settings
from app.db.connection import DatabaseManager
from app.logging_config import configure_logging
from app.routers import conversations, documents, health, notes, projects, research
from app.services.embeddings import GeminiEmbeddingService
from app.services.generation import GeminiGenerationClient
from app.services.planner import ResearchQueryPlanner
from app.services.rag import GeminiRAGService
from app.services.report_generator import ResearchReportGenerator
from app.services.research_engine import EvidenceAnalysisEngine

logger = logging.getLogger("document_copilot.app")


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved_settings = settings or get_settings()
    configure_logging(resolved_settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.settings = resolved_settings
        db = DatabaseManager(resolved_settings)
        app.state.db = db

        if resolved_settings.database_url and resolved_settings.database_url.get_secret_value().strip():
            try:
                await db.open()
            except Exception as exc:
                logger.error("Failed to open database pool on startup: %s", type(exc).__name__)
        else:
            logger.warning("DATABASE_URL is unset; database-backed endpoints will return 503.")

        if resolved_settings.gemini_api_key and resolved_settings.gemini_api_key.get_secret_value().strip():
            api_key = resolved_settings.require_gemini_api_key()
            generation_client = GeminiGenerationClient(
                api_key=api_key,
                primary_model=resolved_settings.gemini_chat_model,
                fallback_model=resolved_settings.gemini_fallback_chat_model,
                max_retries=resolved_settings.gemini_generation_max_retries,
                retry_base_seconds=resolved_settings.gemini_retry_base_seconds,
                retry_max_seconds=resolved_settings.gemini_retry_max_seconds,
            )
            app.state.generation_client = generation_client
            app.state.embedding_service = GeminiEmbeddingService(
                api_key=api_key,
                model=resolved_settings.gemini_embedding_model,
                dimensions=resolved_settings.embedding_dimensions,
            )
            app.state.rag_service = GeminiRAGService(generation_client=generation_client)
            app.state.planner_service = ResearchQueryPlanner(generation_client=generation_client)
            app.state.research_engine = EvidenceAnalysisEngine(generation_client=generation_client)
            app.state.report_generator = ResearchReportGenerator(generation_client=generation_client)
            logger.info(
                "Initialized Gemini services (primary_chat=%s, fallback_chat=%s, embed=%s, dims=%d)",
                resolved_settings.gemini_chat_model,
                resolved_settings.gemini_fallback_chat_model,
                resolved_settings.gemini_embedding_model,
                resolved_settings.embedding_dimensions,
            )
        else:
            app.state.generation_client = None
            app.state.embedding_service = None
            app.state.rag_service = None
            app.state.planner_service = ResearchQueryPlanner()
            app.state.research_engine = None
            app.state.report_generator = ResearchReportGenerator()
            logger.warning("GEMINI_API_KEY is unset; embedding and chat endpoints will return 503.")

        try:
            yield
        finally:
            await db.close()

    app = FastAPI(
        title="Document Copilot — Research Intelligence API",
        version="0.2.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(psycopg.OperationalError)
    async def db_operational_error_handler(
        request: Request, exc: psycopg.OperationalError
    ) -> JSONResponse:
        logger.error("Database operational error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "Database connection temporarily unavailable. Please retry."},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error."},
        )

    app.include_router(health.router)
    app.include_router(documents.router)
    app.include_router(conversations.router)
    app.include_router(projects.router)
    app.include_router(notes.router)
    app.include_router(research.router)

    return app


app = create_app()
