import hashlib
import io

from docx import Document as DocxDocument
from fastapi.testclient import TestClient
import psycopg
import pytest

from app.config import get_settings
from app.main import create_app
from app.services.staging import has_staged_file, remove_staged_file, save_staged_file


def _has_live_credentials() -> bool:
    settings = get_settings()
    has_db = bool(settings.database_url and settings.database_url.get_secret_value().strip())
    has_gemini = bool(settings.gemini_api_key and settings.gemini_api_key.get_secret_value().strip())
    return has_db and has_gemini


def _make_live_docx() -> bytes:
    doc = DocxDocument()
    doc.add_heading("Retention Policy", level=1)
    doc.add_paragraph(
        "Document Copilot retains uploaded knowledge base records until explicitly deleted by the owner. "
        "Deletion cascades immediately to all vector chunks."
    )
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


@pytest.mark.skipif(
    not _has_live_credentials(),
    reason="Requires live DATABASE_URL and GEMINI_API_KEY in environment or backend/.env",
)
def test_end_to_end_live_rag_and_cascade_delete() -> None:
    settings = get_settings()
    app = create_app(settings)

    doc_id: str | None = None
    conv_id: str | None = None

    with TestClient(app) as client:
        # 1. Database & pgvector health
        health = client.get("/api/health")
        assert health.status_code == 200
        health_body = health.json()
        assert health_body["status"] == "ok"
        assert health_body["pgvector"] is True

        # 2. Upload real DOCX (verifies embedding + vector insertion + no fabricated page numbers)
        upload = client.post(
            "/api/documents",
            files={
                "file": (
                    "retention_policy.docx",
                    _make_live_docx(),
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                )
            },
        )
        assert upload.status_code == 201, upload.text
        doc_payload = upload.json()
        doc_id = doc_payload["id"]
        assert doc_payload["status"] == "ready"
        assert doc_payload["page_count"] is None
        assert doc_payload["chunk_count"] >= 1

        try:
            # Verify vector stored directly in PostgreSQL
            with psycopg.connect(settings.require_database_url()) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT page_number, section_title, vector_dims(embedding) FROM document_chunks WHERE document_id = %s",
                        (doc_id,),
                    )
                    rows = cur.fetchall()
                    assert len(rows) == doc_payload["chunk_count"]
                    assert all(r[0] is None for r in rows)
                    assert any(r[1] == "Retention Policy" for r in rows)
                    assert all(r[2] == 768 for r in rows)

            # 3. Create conversation and ask a grounded question
            conv = client.post("/api/conversations", json={"title": "Live Integration Test"})
            assert conv.status_code == 201
            conv_id = conv.json()["id"]

            turn = client.post(
                f"/api/conversations/{conv_id}/messages",
                json={
                    "content": "What happens when a document is deleted in Document Copilot?",
                    "document_ids": [doc_id],
                },
            )
            assert turn.status_code == 200, turn.text
            turn_body = turn.json()
            assert "cascade" in turn_body["assistant_message"]["content"].lower()
            citations = turn_body["assistant_message"]["citations"]
            assert len(citations) >= 1
            assert citations[0]["document_name"] == "retention_policy.docx"
            assert citations[0]["page_number"] is None
            assert citations[0]["section_title"] == "Retention Policy"

            # Verify conversation history persisted
            history = client.get(f"/api/conversations/{conv_id}")
            assert history.status_code == 200
            assert len(history.json()["messages"]) == 2
        finally:
            if conv_id:
                client.delete(f"/api/conversations/{conv_id}")
            if doc_id:
                deleted = client.delete(f"/api/documents/{doc_id}")
                assert deleted.status_code == 200
                assert deleted.json()["removed_chunks"] >= 1

                # Verify cascade cleanup in PostgreSQL
                with psycopg.connect(settings.require_database_url()) as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            "SELECT COUNT(*) FROM document_chunks WHERE document_id = %s",
                            (doc_id,),
                        )
                        assert cur.fetchone()[0] == 0


@pytest.mark.skipif(
    not _has_live_credentials(),
    reason="Requires live DATABASE_URL and GEMINI_API_KEY in environment or backend/.env",
)
def test_live_failed_document_retry_and_cleanup() -> None:
    settings = get_settings()
    app = create_app(settings)
    txt_bytes = b"Retry Policy: Staged failed documents re-index cleanly without leaving orphaned chunks."
    content_hash = hashlib.sha256(txt_bytes).hexdigest()

    failed_doc_id = None
    unstaged_doc_id = None

    with TestClient(app) as client:
        try:
            # Seed one staged failed document and one unstaged failed document directly in PostgreSQL
            with psycopg.connect(settings.require_database_url()) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO documents (filename, file_type, file_size_bytes, content_hash, page_count, chunk_count, status, error_message)
                        VALUES (%s, 'txt', %s, %s, NULL, 0, 'failed', 'Simulated upstream timeout')
                        RETURNING id
                        """,
                        ("staged_retry_test.txt", len(txt_bytes), content_hash),
                    )
                    failed_doc_id = cur.fetchone()[0]

                    cur.execute(
                        """
                        INSERT INTO documents (filename, file_type, file_size_bytes, content_hash, page_count, chunk_count, status, error_message)
                        VALUES (%s, 'txt', %s, %s, NULL, 0, 'failed', 'Legacy failure without staging')
                        RETURNING id
                        """,
                        ("unstaged_test.txt", len(txt_bytes), content_hash),
                    )
                    unstaged_doc_id = cur.fetchone()[0]
                conn.commit()

            save_staged_file(failed_doc_id, txt_bytes)

            # Unstaged failed doc refuses server retry with 409
            unstaged_retry = client.post(f"/api/documents/{unstaged_doc_id}/retry")
            assert unstaged_retry.status_code == 409

            # Staged failed doc retries safely and becomes ready
            retried = client.post(f"/api/documents/{failed_doc_id}/retry")
            assert retried.status_code == 200, retried.text
            payload = retried.json()
            assert payload["status"] == "ready"
            assert payload["chunk_count"] == 1
            assert payload["retryable"] is False
            assert not has_staged_file(failed_doc_id)
        finally:
            for target_id in (failed_doc_id, unstaged_doc_id):
                if target_id:
                    remove_staged_file(target_id)
                    client.delete(f"/api/documents/{target_id}")
