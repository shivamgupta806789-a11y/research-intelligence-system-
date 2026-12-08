import psycopg
import pytest

from app.config import get_settings


def _has_db() -> bool:
    s = get_settings()
    return bool(s.database_url and s.database_url.get_secret_value().strip())


@pytest.mark.skipif(not _has_db(), reason="Requires DATABASE_URL")
def test_research_intelligence_migration_schema_and_indexes() -> None:
    s = get_settings()
    with psycopg.connect(s.require_database_url()) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_name IN (
                      'documents',
                      'document_chunks',
                      'conversations',
                      'messages',
                      'research_projects',
                      'project_documents',
                      'research_runs',
                      'research_findings',
                      'finding_evidence',
                      'research_notes'
                  )
                ORDER BY table_name
                """
            )
            tables = {row[0] for row in cur.fetchall()}
            assert tables == {
                "conversations",
                "document_chunks",
                "documents",
                "finding_evidence",
                "messages",
                "project_documents",
                "research_findings",
                "research_notes",
                "research_projects",
                "research_runs",
            }

            cur.execute(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'document_chunks'
                  AND column_name = 'content_tsv'
                """
            )
            assert cur.fetchone() is not None

            cur.execute(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'conversations'
                  AND column_name = 'project_id'
                """
            )
            assert cur.fetchone() is not None

            cur.execute(
                """
                SELECT indexname
                FROM pg_indexes
                WHERE schemaname = 'public'
                  AND indexname IN (
                      'idx_document_chunks_embedding_hnsw',
                      'idx_document_chunks_tsv_gin',
                      'idx_research_findings_project_saved',
                      'idx_finding_evidence_chunk_id'
                  )
                """
            )
            indexes = {row[0] for row in cur.fetchall()}
            assert indexes == {
                "idx_document_chunks_embedding_hnsw",
                "idx_document_chunks_tsv_gin",
                "idx_research_findings_project_saved",
                "idx_finding_evidence_chunk_id",
            }
