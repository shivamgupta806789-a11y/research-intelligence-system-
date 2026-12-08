from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_app_unconfigured_returns_503_and_valid_openapi() -> None:
    app = create_app(Settings(database_url=None, gemini_api_key=None))

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 503
        assert health.json() == {
            "status": "degraded",
            "database": "unconfigured",
            "pgvector": False,
            "latency_ms": None,
        }

        docs = client.get("/api/documents")
        assert docs.status_code == 503

        convs = client.get("/api/conversations")
        assert convs.status_code == 503

        openapi = client.get("/openapi.json")
        assert openapi.status_code == 200
        paths = set(openapi.json()["paths"].keys())
        assert {
            "/api/health",
            "/api/documents",
            "/api/documents/{document_id}",
            "/api/documents/{document_id}/retry",
            "/api/conversations",
            "/api/conversations/{conversation_id}",
            "/api/conversations/{conversation_id}/messages",
            "/api/projects",
            "/api/projects/{project_id}",
            "/api/projects/{project_id}/documents",
            "/api/projects/{project_id}/documents/{document_id}",
            "/api/projects/{project_id}/research",
            "/api/projects/{project_id}/notes",
            "/api/notes/{note_id}",
            "/api/research/{run_id}",
            "/api/research/{run_id}/findings",
            "/api/findings",
            "/api/findings/{finding_id}",
            "/api/research/{run_id}/report",
            "/api/research/{run_id}/report/markdown",
            "/api/research/{run_id}/report/pdf",
        }.issubset(paths)
