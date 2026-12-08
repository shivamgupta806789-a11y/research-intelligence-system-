"""Execute SQL migrations in backend/migrations against DATABASE_URL."""

from pathlib import Path
import sys

import psycopg

# Ensure backend root is importable when running as `uv run python scripts/migrate.py`
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import get_settings  # noqa: E402


def apply_migrations() -> None:
    settings = get_settings()
    dsn = settings.require_database_url()
    migrations_dir = BACKEND_ROOT / "migrations"
    sql_files = sorted(migrations_dir.glob("*.sql"))

    if not sql_files:
        raise RuntimeError(f"No SQL migration files found in {migrations_dir}")

    with psycopg.connect(dsn, connect_timeout=settings.db_connect_timeout_seconds) as conn:
        with conn.cursor() as cur:
            for sql_file in sql_files:
                print(f"Applying migration: {sql_file.name}")
                sql = sql_file.read_text(encoding="utf-8")
                cur.execute(sql)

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
            tables = [row[0] for row in cur.fetchall()]
            cur.execute("SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')")
            has_vector = cur.fetchone()[0]
        conn.commit()

    print(f"Verified pgvector extension: {has_vector}")
    print(f"Verified tables: {', '.join(tables)}")


if __name__ == "__main__":
    apply_migrations()
