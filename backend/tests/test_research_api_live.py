from fastapi.testclient import TestClient
import psycopg
import pymupdf
import pytest

from app.config import get_settings
from app.main import create_app


def _has_live_credentials() -> bool:
    s = get_settings()
    has_db = bool(s.database_url and s.database_url.get_secret_value().strip())
    has_gemini = bool(s.gemini_api_key and s.gemini_api_key.get_secret_value().strip())
    return has_db and has_gemini


@pytest.mark.skipif(
    not _has_live_credentials(),
    reason="Requires live DATABASE_URL and GEMINI_API_KEY",
)
def test_research_projects_isolation_hybrid_findings_notes_and_reports() -> None:
    settings = get_settings()
    app = create_app(settings)

    p1_id: str | None = None
    p2_id: str | None = None
    doc_a_id: str | None = None
    doc_b_id: str | None = None
    conv_id: str | None = None

    with TestClient(app) as client:
        try:
            # 1. Create two independent research projects & test PATCH
            p1_res = client.post(
                "/api/projects",
                json={"name": "Latency Benchmark Study", "description": "Initial description"},
            )
            assert p1_res.status_code == 201, p1_res.text
            p1_id = p1_res.json()["id"]

            p1_patch = client.patch(
                f"/api/projects/{p1_id}",
                json={"description": "Evaluates pgvector and hybrid FTS retrieval across studies."},
            )
            assert p1_patch.status_code == 200
            assert "hybrid FTS" in p1_patch.json()["description"]

            p2_res = client.post(
                "/api/projects",
                json={"name": "Isolated Project Two", "description": "Must stay isolated"},
            )
            assert p2_res.status_code == 201
            p2_id = p2_res.json()["id"]

            # 2. Upload two TXT documents with contrasting claims + an isolated secret in Doc B
            up_a = client.post(
                "/api/documents",
                files={
                    "file": (
                        "study_alpha.txt",
                        b"Study Alpha (2026): Hybrid RRF retrieval reduced p95 search latency to 14 ms. "
                        b"However, concurrency scaling above 500 tenants was not tested.",
                        "text/plain",
                    )
                },
            )
            assert up_a.status_code == 201, up_a.text
            doc_a_id = up_a.json()["id"]

            up_b = client.post(
                "/api/documents",
                files={
                    "file": (
                        "study_beta.txt",
                        b"Study Beta (2026): Vector-only search showed 42 ms p95 latency in our benchmark, "
                        b"contradicting Study Alpha's 14 ms figure. Secret ProjectTwoCode: ZEBRA-9941.",
                        "text/plain",
                    )
                },
            )
            assert up_b.status_code == 201, up_b.text
            doc_b_id = up_b.json()["id"]

            # Associate both docs to Project 1, and ONLY doc_b to Project 2 (then test detach on Project 2)
            attach_1 = client.post(
                f"/api/projects/{p1_id}/documents",
                json={"document_ids": [doc_a_id, doc_b_id]},
            )
            assert attach_1.status_code == 200
            assert len(attach_1.json()["documents"]) == 2

            # Test isolation: attach only doc_a to Project 2 and verify doc_b is NOT visible in Project 2
            attach_2 = client.post(
                f"/api/projects/{p2_id}/documents",
                json={"document_ids": [doc_a_id]},
            )
            assert attach_2.status_code == 200

            isolated_run = client.post(
                f"/api/projects/{p2_id}/research",
                json={"query": "What is Secret ProjectTwoCode?"},
            )
            assert isolated_run.status_code == 201, isolated_run.text
            iso_body = isolated_run.json()
            assert "ZEBRA-9941" not in iso_body["result"]["executive_answer"]
            assert doc_b_id not in iso_body["retrieval_metadata"]["document_ids_hit"]

            # Detach doc_a from Project 2 and confirm original doc_a still exists
            detach = client.delete(f"/api/projects/{p2_id}/documents/{doc_a_id}")
            assert detach.status_code == 200
            docs_all = client.get("/api/documents")
            assert any(d["id"] == doc_a_id for d in docs_all.json()["documents"])

            # 3. Execute multi-document research in Project 1
            run_res = client.post(
                f"/api/projects/{p1_id}/research",
                json={
                    "query": "Compare the p95 latency findings across Study Alpha and Study Beta, and identify any gaps."
                },
            )
            assert run_res.status_code == 201, run_res.text
            run_body = run_res.json()
            run_id = run_body["id"]
            conv_id = run_body["conversation_id"]
            assert run_body["status"] == "completed"
            assert run_body["retrieval_metadata"]["vector_hits"] >= 1
            assert run_body["retrieval_metadata"]["fts_hits"] >= 1
            assert len(run_body["retrieval_metadata"]["plan"]["subquestions"]) >= 1
            assert len(run_body["result"]["citations"]) >= 1
            assert run_body["result"]["citations"][0]["verification_status"] in (
                "verified_cited",
                "verified_finding_support",
                "verified_retrieved",
            )
            assert len(run_body["findings"]) >= 1

            chunks_res = client.get(
                f"/api/documents/{doc_a_id}/chunks?around_chunk_index=0&window=1"
            )
            assert chunks_res.status_code == 200, chunks_res.text
            chunks_body = chunks_res.json()
            assert chunks_body["document_id"] == doc_a_id
            assert len(chunks_body["chunks"]) >= 1
            assert "Study Alpha" in chunks_body["chunks"][0]["content"]

            # Verify findings & evidence persisted and support save toggle
            finding_id = run_body["findings"][0]["id"]
            saved = client.patch(f"/api/findings/{finding_id}", json={"is_saved": True})
            assert saved.status_code == 200
            assert saved.json()["is_saved"] is True

            saved_list = client.get(f"/api/findings?project_id={p1_id}&saved_only=true")
            assert saved_list.status_code == 200
            assert any(f["id"] == finding_id for f in saved_list.json()["findings"])

            # 4. Notes CRUD
            note_res = client.post(
                f"/api/projects/{p1_id}/notes",
                json={"title": "Benchmark Takeaway", "content": "Need concurrency load tests."},
            )
            assert note_res.status_code == 201
            note_id = note_res.json()["id"]

            note_patch = client.patch(
                f"/api/notes/{note_id}",
                json={"content": "Need concurrency load tests above 500 tenants."},
            )
            assert note_patch.status_code == 200
            assert "500 tenants" in note_patch.json()["content"]

            notes_list = client.get(f"/api/projects/{p1_id}/notes")
            assert len(notes_list.json()["notes"]) == 1

            # 5. Report generation + Markdown & PDF export
            rep_res = client.post(f"/api/research/{run_id}/report")
            assert rep_res.status_code == 200, rep_res.text
            report = rep_res.json()["report"]
            assert report["research_question"]
            assert len(report["references"]) >= 1

            md_res = client.get(f"/api/research/{run_id}/report/markdown")
            assert md_res.status_code == 200
            assert "## 12. References" in md_res.text

            pdf_res = client.get(f"/api/research/{run_id}/report/pdf")
            assert pdf_res.status_code == 200
            pdf_doc = pymupdf.open(stream=pdf_res.content, filetype="pdf")
            assert len(pdf_doc) >= 1
            full_pdf_text = "\n".join(page.get_text() for page in pdf_doc)
            assert "12. References" in full_pdf_text

            # 6. Verify project deletion cascades runs/findings/notes but keeps original documents
            del_p1 = client.delete(f"/api/projects/{p1_id}")
            assert del_p1.status_code == 200
            p1_id = None

            with psycopg.connect(settings.require_database_url()) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT COUNT(*) FROM research_runs WHERE id = %s", (run_id,))
                    assert cur.fetchone()[0] == 0
                    cur.execute("SELECT COUNT(*) FROM research_notes WHERE id = %s", (note_id,))
                    assert cur.fetchone()[0] == 0
                    cur.execute("SELECT COUNT(*) FROM documents WHERE id = %s", (doc_a_id,))
                    assert cur.fetchone()[0] == 1
        finally:
            if conv_id:
                client.delete(f"/api/conversations/{conv_id}")
            for pid in (p1_id, p2_id):
                if pid:
                    client.delete(f"/api/projects/{pid}")
            for did in (doc_a_id, doc_b_id):
                if did:
                    client.delete(f"/api/documents/{did}")
