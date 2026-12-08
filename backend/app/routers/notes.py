import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.db.connection import DatabaseManager
from app.dependencies import get_db_manager
from app.schemas.notes import (
    NoteCreateRequest,
    NoteDeleteResponse,
    NoteListResponse,
    NoteResponse,
    NoteUpdateRequest,
)

logger = logging.getLogger("document_copilot.notes")

router = APIRouter(tags=["notes"])


@router.get("/api/projects/{project_id}/notes", response_model=NoteListResponse)
async def list_project_notes(
    project_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> NoteListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id FROM research_projects WHERE id = %s", (project_id,))
            if await cur.fetchone() is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            await cur.execute(
                """
                SELECT id, project_id, title, content, created_at, updated_at
                FROM research_notes
                WHERE project_id = %s
                ORDER BY updated_at DESC
                """,
                (project_id,),
            )
            rows = await cur.fetchall()
    return NoteListResponse(notes=[NoteResponse(**row) for row in rows])


@router.post(
    "/api/projects/{project_id}/notes",
    response_model=NoteResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_project_note(
    project_id: UUID,
    payload: NoteCreateRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> NoteResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id FROM research_projects WHERE id = %s", (project_id,))
            if await cur.fetchone() is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            await cur.execute(
                """
                INSERT INTO research_notes (project_id, title, content)
                VALUES (%s, %s, %s)
                RETURNING id, project_id, title, content, created_at, updated_at
                """,
                (project_id, payload.title, payload.content),
            )
            row = await cur.fetchone()
        await conn.commit()

    logger.info("Created note id=%s project_id=%s", row["id"], project_id)
    return NoteResponse(**row)


@router.patch("/api/notes/{note_id}", response_model=NoteResponse)
async def update_note(
    note_id: UUID,
    payload: NoteUpdateRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> NoteResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, project_id, title, content FROM research_notes WHERE id = %s",
                (note_id,),
            )
            existing = await cur.fetchone()
            if existing is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")

            new_title = payload.title if payload.title is not None else existing["title"]
            new_content = payload.content if payload.content is not None else existing["content"]

            await cur.execute(
                """
                UPDATE research_notes
                SET title = %s, content = %s
                WHERE id = %s
                RETURNING id, project_id, title, content, created_at, updated_at
                """,
                (new_title, new_content, note_id),
            )
            updated = await cur.fetchone()
        await conn.commit()

    logger.info("Updated note id=%s", note_id)
    return NoteResponse(**updated)


@router.delete("/api/notes/{note_id}", response_model=NoteDeleteResponse)
async def delete_note(
    note_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> NoteDeleteResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM research_notes WHERE id = %s RETURNING id", (note_id,))
            deleted = await cur.fetchone()
        await conn.commit()

    if deleted is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")

    logger.info("Deleted note id=%s", note_id)
    return NoteDeleteResponse(deleted=True, id=note_id)
