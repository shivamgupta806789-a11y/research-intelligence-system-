import hashlib
import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pgvector import Vector
from psycopg.types.json import Jsonb

from app.config import Settings
from app.db.connection import DatabaseManager
from app.dependencies import get_app_settings, get_db_manager, get_embedding_service
from app.schemas.documents import (
    DocumentChunkContextItem,
    DocumentChunkContextResponse,
    DocumentDeleteResponse,
    DocumentListResponse,
    DocumentResponse,
)
from app.services.chunker import DocumentChunkData, chunk_document
from app.services.embeddings import EmbeddingError, GeminiEmbeddingService
from app.services.extractor import (
    DocumentExtractionError,
    FileType,
    extract_document,
    validate_filename,
)
from app.services.staging import (
    has_staged_file,
    load_staged_file,
    remove_staged_file,
    save_staged_file,
)

logger = logging.getLogger("document_copilot.documents")

router = APIRouter(prefix="/api/documents", tags=["documents"])

_READ_CHUNK_BYTES = 1024 * 1024


def _serialize_document(row: dict[str, Any]) -> DocumentResponse:
    retryable = row["status"] == "failed" and has_staged_file(row["id"])
    project_ids = list(row.get("project_ids") or [])
    return DocumentResponse(**{**row, "project_ids": project_ids}, retryable=retryable)


async def _read_bounded_upload(upload: UploadFile, max_bytes: int) -> bytes:
    """Read uploaded file incrementally, aborting immediately if size limit is exceeded."""
    chunks: list[bytes] = []
    total = 0
    while True:
        part = await upload.read(_READ_CHUNK_BYTES)
        if not part:
            break
        total += len(part)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"File exceeds maximum allowed size of {max_bytes} bytes.",
            )
        chunks.append(part)
    return b"".join(chunks)


async def _embed_and_persist_chunks(
    document_id: UUID,
    chunks: list[DocumentChunkData],
    page_count: int | None,
    db: DatabaseManager,
    embedding_service: GeminiEmbeddingService,
) -> DocumentResponse:
    """Generate embeddings and atomically replace any existing chunks for a document."""
    try:
        vectors = await embedding_service.embed_documents([chunk.content for chunk in chunks])
    except EmbeddingError as exc:
        safe_err = str(exc)[:500]
        async with db.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE documents SET status = 'failed', error_message = %s WHERE id = %s",
                    (safe_err, document_id),
                )
            await conn.commit()
        logger.error("Embedding failed for document id=%s status=%d", document_id, exc.status_code)
        raise HTTPException(status_code=exc.status_code, detail=safe_err) from exc

    insert_chunk_sql = """
        INSERT INTO document_chunks (
            document_id, chunk_index, page_number, section_title,
            content, token_estimate, metadata, embedding
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
    """
    chunk_params = [
        (
            document_id,
            chunk.chunk_index,
            chunk.page_number,
            chunk.section_title,
            chunk.content,
            chunk.token_estimate,
            Jsonb(chunk.metadata),
            Vector(vec),
        )
        for chunk, vec in zip(chunks, vectors, strict=True)
    ]

    mark_ready_sql = """
        UPDATE documents
        SET status = 'ready', page_count = %s, chunk_count = %s, error_message = NULL
        WHERE id = %s
        RETURNING
            id, filename, file_type, file_size_bytes, page_count,
            chunk_count, status, error_message, created_at, updated_at
    """

    try:
        async with db.connection() as conn:
            async with conn.cursor() as cur:
                # Clear any partial chunks from earlier attempts so no orphans remain.
                await cur.execute("DELETE FROM document_chunks WHERE document_id = %s", (document_id,))
                await cur.executemany(insert_chunk_sql, chunk_params)
                await cur.execute(mark_ready_sql, (page_count, len(chunks), document_id))
                ready_row = await cur.fetchone()
            await conn.commit()
    except Exception as exc:
        async with db.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE documents SET status = 'failed', error_message = %s WHERE id = %s",
                    ("Database persistence failed while saving document chunks.", document_id),
                )
            await conn.commit()
        logger.error("Persistence failed for document id=%s: %s", document_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to store document chunks.",
        ) from exc

    remove_staged_file(document_id)
    logger.info("Document id=%s indexed and ready (%d chunks)", document_id, len(chunks))
    return _serialize_document(ready_row)


@router.get("", response_model=DocumentListResponse)
async def list_documents(db: DatabaseManager = Depends(get_db_manager)) -> DocumentListResponse:
    sql = """
        SELECT
            d.id, d.filename, d.file_type, d.file_size_bytes, d.page_count,
            d.chunk_count, d.status, d.error_message, d.created_at, d.updated_at,
            COALESCE(
                ARRAY_AGG(pd.project_id) FILTER (WHERE pd.project_id IS NOT NULL),
                '{}'::uuid[]
            ) AS project_ids
        FROM documents d
        LEFT JOIN project_documents pd ON pd.document_id = d.id
        GROUP BY d.id
        ORDER BY d.created_at DESC
    """
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql)
            rows = await cur.fetchall()

    return DocumentListResponse(documents=[_serialize_document(row) for row in rows])


@router.post("", response_model=DocumentResponse, status_code=status.HTTP_201_CREATED)
async def upload_document(
    file: UploadFile = File(...),
    settings: Settings = Depends(get_app_settings),
    db: DatabaseManager = Depends(get_db_manager),
    embedding_service: GeminiEmbeddingService = Depends(get_embedding_service),
) -> DocumentResponse:
    try:
        filename, file_type = validate_filename(file.filename)
    except DocumentExtractionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    content = await _read_bounded_upload(file, settings.max_upload_size_bytes)
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    content_hash = hashlib.sha256(content).hexdigest()

    try:
        extracted = extract_document(content, file_type)
    except DocumentExtractionError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    chunks = chunk_document(
        extracted,
        chunk_size_chars=settings.chunk_size_chars,
        chunk_overlap_chars=settings.chunk_overlap_chars,
    )
    if not chunks:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Document produced no indexable text chunks.",
        )

    insert_doc_sql = """
        INSERT INTO documents (filename, file_type, file_size_bytes, content_hash, page_count, status)
        VALUES (%s, %s, %s, %s, %s, 'processing')
        RETURNING id
    """
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                insert_doc_sql,
                (filename, file_type, len(content), content_hash, extracted.page_count),
            )
            doc_row = await cur.fetchone()
        await conn.commit()

    document_id: UUID = doc_row["id"]
    save_staged_file(document_id, content)
    logger.info(
        "Created processing document id=%s type=%s size_bytes=%d chunks=%d",
        document_id,
        file_type,
        len(content),
        len(chunks),
    )

    return await _embed_and_persist_chunks(
        document_id=document_id,
        chunks=chunks,
        page_count=extracted.page_count,
        db=db,
        embedding_service=embedding_service,
    )


@router.post("/{document_id}/retry", response_model=DocumentResponse)
async def retry_document(
    document_id: UUID,
    settings: Settings = Depends(get_app_settings),
    db: DatabaseManager = Depends(get_db_manager),
    embedding_service: GeminiEmbeddingService = Depends(get_embedding_service),
) -> DocumentResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, file_type, status FROM documents WHERE id = %s",
                (document_id,),
            )
            doc_row = await cur.fetchone()

    if doc_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    if doc_row["status"] != "failed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Only failed documents can be retried (current status: {doc_row['status']}).",
        )

    staged_bytes = load_staged_file(document_id)
    if staged_bytes is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Original file is not staged on the server for retry. Re-upload the file or delete this entry.",
        )

    file_type: FileType = doc_row["file_type"]
    try:
        extracted = extract_document(staged_bytes, file_type)
    except DocumentExtractionError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    chunks = chunk_document(
        extracted,
        chunk_size_chars=settings.chunk_size_chars,
        chunk_overlap_chars=settings.chunk_overlap_chars,
    )
    if not chunks:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Document produced no indexable text chunks.",
        )

    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "DELETE FROM document_chunks WHERE document_id = %s",
                (document_id,),
            )
            await cur.execute(
                "UPDATE documents SET status = 'processing', chunk_count = 0, error_message = NULL WHERE id = %s",
                (document_id,),
            )
        await conn.commit()

    logger.info("Retrying failed document id=%s type=%s chunks=%d", document_id, file_type, len(chunks))
    return await _embed_and_persist_chunks(
        document_id=document_id,
        chunks=chunks,
        page_count=extracted.page_count,
        db=db,
        embedding_service=embedding_service,
    )


@router.get("/{document_id}/chunks", response_model=DocumentChunkContextResponse)
async def get_document_chunks_context(
    document_id: UUID,
    around_chunk_index: int | None = Query(default=None, ge=0),
    window: int = Query(default=2, ge=0, le=5),
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: DatabaseManager = Depends(get_db_manager),
) -> DocumentChunkContextResponse:
    """Return ordered document chunks, optionally windowed around a specific chunk_index."""
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id, filename, file_type, page_count, chunk_count
                FROM documents
                WHERE id = %s
                """,
                (document_id,),
            )
            doc_row = await cur.fetchone()
            if doc_row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Document not found.",
                )

            if around_chunk_index is not None:
                min_idx = max(0, around_chunk_index - window)
                max_idx = around_chunk_index + window
                await cur.execute(
                    """
                    SELECT id, chunk_index, page_number, section_title, content, token_estimate
                    FROM document_chunks
                    WHERE document_id = %s
                      AND chunk_index BETWEEN %s AND %s
                    ORDER BY chunk_index ASC
                    """,
                    (document_id, min_idx, max_idx),
                )
            else:
                await cur.execute(
                    """
                    SELECT id, chunk_index, page_number, section_title, content, token_estimate
                    FROM document_chunks
                    WHERE document_id = %s
                    ORDER BY chunk_index ASC
                    LIMIT %s OFFSET %s
                    """,
                    (document_id, limit, offset),
                )
            chunk_rows = list(await cur.fetchall())

    return DocumentChunkContextResponse(
        document_id=doc_row["id"],
        filename=doc_row["filename"],
        file_type=doc_row["file_type"],
        page_count=doc_row["page_count"],
        total_chunks=int(doc_row["chunk_count"]),
        chunks=[DocumentChunkContextItem(**row) for row in chunk_rows],
    )


@router.delete("/{document_id}", response_model=DocumentDeleteResponse)
async def delete_document(
    document_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> DocumentDeleteResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT COUNT(*) AS cnt FROM document_chunks WHERE document_id = %s",
                (document_id,),
            )
            count_row = await cur.fetchone()
            removed_chunks = int(count_row["cnt"]) if count_row else 0

            await cur.execute(
                "DELETE FROM documents WHERE id = %s RETURNING id",
                (document_id,),
            )
            deleted_row = await cur.fetchone()
        await conn.commit()

    if deleted_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    remove_staged_file(document_id)
    logger.info("Deleted document id=%s (cascaded %d chunks)", document_id, removed_chunks)
    return DocumentDeleteResponse(deleted=True, id=document_id, removed_chunks=removed_chunks)
