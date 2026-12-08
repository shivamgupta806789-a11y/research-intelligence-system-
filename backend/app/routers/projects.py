import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.db.connection import DatabaseManager
from app.dependencies import get_db_manager
from app.routers.documents import _serialize_document
from app.schemas.conversations import ConversationResponse
from app.schemas.projects import (
    ProjectCreateRequest,
    ProjectDeleteResponse,
    ProjectDetailResponse,
    ProjectDocumentAttachRequest,
    ProjectDocumentDetachResponse,
    ProjectDocumentListResponse,
    ProjectListResponse,
    ProjectResponse,
    ProjectUpdateRequest,
)

logger = logging.getLogger("document_copilot.projects")

router = APIRouter(prefix="/api/projects", tags=["projects"])

_PROJECT_SELECT_SQL = """
    SELECT
        p.id,
        p.name,
        p.description,
        p.created_at,
        p.updated_at,
        (SELECT COUNT(*) FROM project_documents pd WHERE pd.project_id = p.id) AS document_count,
        (SELECT COUNT(*) FROM research_runs rr WHERE rr.project_id = p.id) AS run_count,
        (SELECT COUNT(*) FROM research_findings rf WHERE rf.project_id = p.id AND rf.is_saved = true) AS saved_finding_count,
        (SELECT COUNT(*) FROM research_notes rn WHERE rn.project_id = p.id) AS note_count
    FROM research_projects p
"""


async def _fetch_project_documents(conn: Any, project_id: UUID) -> list[Any]:
    sql = """
        SELECT
            d.id, d.filename, d.file_type, d.file_size_bytes, d.page_count,
            d.chunk_count, d.status, d.error_message, d.created_at, d.updated_at,
            COALESCE(
                (SELECT ARRAY_AGG(pd2.project_id) FROM project_documents pd2 WHERE pd2.document_id = d.id),
                '{}'::uuid[]
            ) AS project_ids
        FROM documents d
        INNER JOIN project_documents pd ON pd.document_id = d.id
        WHERE pd.project_id = %s
        ORDER BY pd.added_at DESC
    """
    async with conn.cursor() as cur:
        await cur.execute(sql, (project_id,))
        rows = await cur.fetchall()
    return [_serialize_document(row) for row in rows]


@router.get("", response_model=ProjectListResponse)
async def list_projects(db: DatabaseManager = Depends(get_db_manager)) -> ProjectListResponse:
    sql = f"{_PROJECT_SELECT_SQL} ORDER BY p.updated_at DESC"
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql)
            rows = await cur.fetchall()
    return ProjectListResponse(projects=[ProjectResponse(**row) for row in rows])


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreateRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                INSERT INTO research_projects (name, description)
                VALUES (%s, %s)
                RETURNING id, name, description, created_at, updated_at
                """,
                (payload.name, payload.description),
            )
            row = await cur.fetchone()
        await conn.commit()

    logger.info("Created research project id=%s", row["id"])
    return ProjectResponse(**row)


@router.get("/{project_id}", response_model=ProjectDetailResponse)
async def get_project(
    project_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectDetailResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(f"{_PROJECT_SELECT_SQL} WHERE p.id = %s", (project_id,))
            project_row = await cur.fetchone()
            if project_row is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            await cur.execute(
                """
                SELECT id, project_id, title, created_at, updated_at
                FROM conversations
                WHERE project_id = %s
                ORDER BY updated_at DESC
                """,
                (project_id,),
            )
            conv_rows = await cur.fetchall()

        docs = await _fetch_project_documents(conn, project_id)

    return ProjectDetailResponse(
        project=ProjectResponse(**project_row),
        documents=docs,
        conversations=[ConversationResponse(**row) for row in conv_rows],
    )


@router.patch("/{project_id}", response_model=ProjectResponse)
async def update_project(
    project_id: UUID,
    payload: ProjectUpdateRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, name, description FROM research_projects WHERE id = %s",
                (project_id,),
            )
            existing = await cur.fetchone()
            if existing is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            new_name = payload.name if payload.name is not None else existing["name"]
            new_desc = payload.description if payload.description is not None else existing["description"]

            await cur.execute(
                """
                UPDATE research_projects
                SET name = %s, description = %s
                WHERE id = %s
                """,
                (new_name, new_desc, project_id),
            )
            await cur.execute(f"{_PROJECT_SELECT_SQL} WHERE p.id = %s", (project_id,))
            updated = await cur.fetchone()
        await conn.commit()

    logger.info("Updated research project id=%s", project_id)
    return ProjectResponse(**updated)


@router.delete("/{project_id}", response_model=ProjectDeleteResponse)
async def delete_project(
    project_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectDeleteResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "DELETE FROM research_projects WHERE id = %s RETURNING id",
                (project_id,),
            )
            deleted = await cur.fetchone()
        await conn.commit()

    if deleted is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    logger.info("Deleted research project id=%s", project_id)
    return ProjectDeleteResponse(deleted=True, id=project_id)


@router.get("/{project_id}/documents", response_model=ProjectDocumentListResponse)
async def list_project_documents(
    project_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectDocumentListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id FROM research_projects WHERE id = %s", (project_id,))
            if await cur.fetchone() is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
        docs = await _fetch_project_documents(conn, project_id)

    return ProjectDocumentListResponse(project_id=project_id, documents=docs)


@router.post("/{project_id}/documents", response_model=ProjectDocumentListResponse)
async def add_documents_to_project(
    project_id: UUID,
    payload: ProjectDocumentAttachRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectDocumentListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id FROM research_projects WHERE id = %s", (project_id,))
            if await cur.fetchone() is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            await cur.execute(
                "SELECT id FROM documents WHERE id = ANY(%s)",
                (payload.document_ids,),
            )
            found_ids = {row["id"] for row in await cur.fetchall()}
            missing = [str(did) for did in payload.document_ids if did not in found_ids]
            if missing:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Document(s) not found: {', '.join(missing)}",
                )

            await cur.executemany(
                """
                INSERT INTO project_documents (project_id, document_id)
                VALUES (%s, %s)
                ON CONFLICT (project_id, document_id) DO NOTHING
                """,
                [(project_id, doc_id) for doc_id in payload.document_ids],
            )
            await cur.execute(
                "UPDATE research_projects SET updated_at = now() WHERE id = %s",
                (project_id,),
            )
        await conn.commit()
        docs = await _fetch_project_documents(conn, project_id)

    logger.info("Associated %d document(s) with project id=%s", len(payload.document_ids), project_id)
    return ProjectDocumentListResponse(project_id=project_id, documents=docs)


@router.delete("/{project_id}/documents/{document_id}", response_model=ProjectDocumentDetachResponse)
async def remove_document_from_project(
    project_id: UUID,
    document_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ProjectDocumentDetachResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                DELETE FROM project_documents
                WHERE project_id = %s AND document_id = %s
                RETURNING document_id
                """,
                (project_id, document_id),
            )
            removed = await cur.fetchone()
            if removed is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Document is not associated with this project.",
                )
            await cur.execute(
                "UPDATE research_projects SET updated_at = now() WHERE id = %s",
                (project_id,),
            )
        await conn.commit()

    logger.info("Detached document id=%s from project id=%s", document_id, project_id)
    return ProjectDocumentDetachResponse(removed=True, project_id=project_id, document_id=document_id)
