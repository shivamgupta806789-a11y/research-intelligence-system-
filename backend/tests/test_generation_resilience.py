import asyncio
import json
import logging
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from google.genai import errors as genai_errors
import pytest

from app.config import Settings
from app.db.connection import DatabaseManager
from app.routers import health as health_router
from app.services.generation import GeminiGenerationClient, GeminiGenerationError
from app.services.planner import ResearchPlan, SubQuery
from app.services.research_engine import EvidenceAnalysisEngine
from app.services.retrieval import HybridChunk


class _FakeModels:
    def __init__(self, handler) -> None:
        self._handler = handler

    async def generate_content(self, *, model: str, contents, config=None):
        return await self._handler(model=model, contents=contents, config=config)


class _FakeGenAIClient:
    def __init__(self, handler) -> None:
        self.aio = SimpleNamespace(models=_FakeModels(handler))


def _make_api_error(code: int, status: str, message: str, *, daily: bool = False) -> genai_errors.APIError:
    details = []
    if daily:
        details.append(
            {
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                "violations": [{"quotaId": "GenerateRequestsPerDayPerProjectPerModel"}],
            }
        )
    payload = {
        "error": {
            "code": code,
            "status": status,
            "message": message,
            "details": details,
        }
    }
    if 400 <= code < 500:
        return genai_errors.ClientError(code, payload)
    return genai_errors.ServerError(code, payload)


def test_default_model_configuration_uses_env_fields() -> None:
    settings = Settings(_env_file=None)
    assert settings.gemini_chat_model == "gemini-3.8-flash"
    assert settings.gemini_fallback_chat_model == "gemini-3.5-flash-lite"
    assert settings.gemini_embedding_model == "gemini-embedding-001"
    assert settings.embedding_dimensions == 768


def test_transient_503_retries_and_succeeds_on_primary() -> None:
    calls: list[str] = []

    async def handler(*, model: str, contents, config=None):
        calls.append(model)
        if len(calls) <= 2:
            raise _make_api_error(503, "UNAVAILABLE", "High demand")
        return SimpleNamespace(text="Grounded answer [Source 1]")

    client = GeminiGenerationClient(
        api_key="test-key",
        primary_model="gemini-3.8-flash",
        fallback_model="gemini-3.5-flash-lite",
        max_retries=2,
        retry_base_seconds=0.0,
        client=_FakeGenAIClient(handler),
    )

    result = asyncio.run(client.generate_text(operation="unit_test", contents="hello"))
    assert calls == ["gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash"]
    assert result.model_used == "gemini-3.8-flash"
    assert result.used_fallback is False
    assert result.retry_count == 2
    assert result.text == "Grounded answer [Source 1]"


def test_primary_503_exhaustion_falls_back_to_fallback_model_and_preserves_schema() -> None:
    calls: list[str] = []

    async def handler(*, model: str, contents, config=None):
        calls.append(model)
        if model == "gemini-3.8-flash":
            raise _make_api_error(503, "UNAVAILABLE", "Model experiencing high demand")
        return SimpleNamespace(
            text=json.dumps(
                {
                    "executive_answer": "Pgvector uses 768 dims [Source 1]. Fabricated [Source 99].",
                    "findings": [
                        {
                            "claim": "768-dim vectors",
                            "description": "Verified dimension size.",
                            "finding_type": "supporting",
                            "confidence": "high",
                            "explanation": "Direct chunk support.",
                            "evidence": [{"source_index": 1, "relationship": "supporting"}],
                        }
                    ],
                    "cross_document_synthesis": {
                        "repeated_themes": [],
                        "terminology_differences": [],
                        "contradictions": [],
                        "unique_document_insights": [],
                        "direct_facts": ["768 dimensions"],
                        "interpretations": [],
                        "unresolved_questions": [],
                    },
                    "related_questions": ["How is HNSW tuned?"],
                }
            )
        )

    client = GeminiGenerationClient(
        api_key="secret-api-key-123",
        primary_model="gemini-3.8-flash",
        fallback_model="gemini-3.5-flash-lite",
        max_retries=1,
        retry_base_seconds=0.0,
        client=_FakeGenAIClient(handler),
    )
    engine = EvidenceAnalysisEngine(generation_client=client)

    chunk = HybridChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_name="arch.pdf",
        chunk_index=0,
        page_number=2,
        section_title=None,
        heading_path=[],
        content="Pgvector stores 768-dimensional vectors.",
        vector_score=0.92,
        fts_score=0.4,
        rrf_score=0.03,
    )
    plan = ResearchPlan(
        original_query="What vector dimensions are used?",
        intent="factual",
        concepts=["vector", "dimensions"],
        subquestions=[SubQuery(question="What vector dimensions are used?", keywords=["vector"])],
    )

    validated = asyncio.run(engine.analyze("What vector dimensions are used?", plan, [chunk]))
    assert calls == ["gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite"]
    assert validated.model_used == "gemini-3.5-flash-lite"
    assert validated.used_fallback is True
    assert validated.retry_count == 1
    assert "[Source 1]" in validated.executive_answer
    assert "[Source 99]" not in validated.executive_answer
    assert validated.findings[0].confidence == "high"
    assert validated.citation_validation_summary["dropped_inline_refs"] == 1


@pytest.mark.parametrize(
    "code,status_label,msg",
    [
        (401, "UNAUTHENTICATED", "Invalid API key"),
        (403, "PERMISSION_DENIED", "Permission denied"),
        (400, "INVALID_ARGUMENT", "Malformed payload"),
        (404, "NOT_FOUND", "Unknown model"),
    ],
)
def test_permanent_client_errors_do_not_retry_or_fallback(
    code: int, status_label: str, msg: str
) -> None:
    calls: list[str] = []

    async def handler(*, model: str, contents, config=None):
        calls.append(model)
        raise _make_api_error(code, status_label, msg)

    client = GeminiGenerationClient(
        api_key="test-key",
        primary_model="gemini-3.8-flash",
        fallback_model="gemini-3.5-flash-lite",
        max_retries=3,
        retry_base_seconds=0.0,
        client=_FakeGenAIClient(handler),
    )

    with pytest.raises(GeminiGenerationError) as exc_info:
        asyncio.run(client.generate_text(operation="perm_test", contents="hello"))

    assert calls == ["gemini-3.8-flash"]
    assert exc_info.value.status_code == code


def test_logging_never_leaks_api_key_or_document_content(caplog: pytest.LogCaptureFixture) -> None:
    async def handler(*, model: str, contents, config=None):
        raise _make_api_error(503, "UNAVAILABLE", "Temporary capacity spike")

    secret_key = "AIzaSuperSecretNeverLog999"
    sensitive_doc = "CONFIDENTIAL_PAYROLL_SSN_123_45_6789"

    client = GeminiGenerationClient(
        api_key=secret_key,
        primary_model="gemini-3.8-flash",
        fallback_model="gemini-3.5-flash-lite",
        max_retries=1,
        retry_base_seconds=0.0,
        client=_FakeGenAIClient(handler),
    )

    with caplog.at_level(logging.DEBUG, logger="document_copilot.generation"):
        with pytest.raises(GeminiGenerationError):
            asyncio.run(client.generate_text(operation="log_safety", contents=sensitive_doc))

    combined = "\n".join(rec.getMessage() for rec in caplog.records)
    assert secret_key not in combined
    assert sensitive_doc not in combined
    assert "upstream_unavailable" in combined


def test_generation_health_endpoint_reports_ok_degraded_and_unavailable() -> None:
    settings = Settings(
        _env_file=None,
        gemini_chat_model="gemini-3.8-flash",
        gemini_fallback_chat_model="gemini-3.5-flash-lite",
    )

    def _build_test_app(gen_client: GeminiGenerationClient | None) -> FastAPI:
        app = FastAPI()
        app.state.settings = settings
        app.state.db = DatabaseManager(settings)
        app.state.generation_client = gen_client
        app.include_router(health_router.router)
        return app

    # 1. Degraded: primary returns 503, fallback returns OK -> HTTP 200 degraded
    async def degraded_handler(*, model: str, contents, config=None):
        if model == "gemini-3.8-flash":
            raise _make_api_error(503, "UNAVAILABLE", "Overloaded")
        return SimpleNamespace(text="OK")

    degraded_client = GeminiGenerationClient(
        api_key="test",
        primary_model="gemini-3.8-flash",
        fallback_model="gemini-3.5-flash-lite",
        max_retries=1,
        retry_base_seconds=0.0,
        client=_FakeGenAIClient(degraded_handler),
    )
    resp = TestClient(_build_test_app(degraded_client)).get("/api/health/generation")
    assert resp.status_code == 200
    body = resp.json()
    assert body["effective_status"] == "degraded"
    assert body["primary"]["available"] is False
    assert body["fallback"]["available"] is True

    # 2. Unavailable: unconfigured client -> HTTP 503
    unconf_resp = TestClient(_build_test_app(None)).get("/api/health/generation")
    assert unconf_resp.status_code == 503
    assert unconf_resp.json()["effective_status"] == "unavailable"
