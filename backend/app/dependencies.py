from fastapi import HTTPException, Request, status

from app.config import Settings
from app.db.connection import DatabaseManager
from app.services.embeddings import GeminiEmbeddingService
from app.services.planner import ResearchQueryPlanner
from app.services.rag import GeminiRAGService
from app.services.report_generator import ResearchReportGenerator
from app.services.research_engine import EvidenceAnalysisEngine


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_db_manager(request: Request) -> DatabaseManager:
    db: DatabaseManager = request.app.state.db
    if not db.is_initialized:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database connection is not configured.",
        )
    return db


def get_embedding_service(request: Request) -> GeminiEmbeddingService:
    service: GeminiEmbeddingService | None = getattr(request.app.state, "embedding_service", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gemini embedding service is not configured.",
        )
    return service


def get_rag_service(request: Request) -> GeminiRAGService:
    service: GeminiRAGService | None = getattr(request.app.state, "rag_service", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gemini generation service is not configured.",
        )
    return service


def get_planner_service(request: Request) -> ResearchQueryPlanner:
    service: ResearchQueryPlanner | None = getattr(request.app.state, "planner_service", None)
    if service is None:
        return ResearchQueryPlanner()
    return service


def get_research_engine(request: Request) -> EvidenceAnalysisEngine:
    service: EvidenceAnalysisEngine | None = getattr(request.app.state, "research_engine", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gemini research engine is not configured.",
        )
    return service


def get_report_generator(request: Request) -> ResearchReportGenerator:
    service: ResearchReportGenerator | None = getattr(request.app.state, "report_generator", None)
    if service is None:
        return ResearchReportGenerator()
    return service
