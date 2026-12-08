import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from psycopg.types.json import Jsonb

from app.config import Settings
from app.db.connection import DatabaseManager
from app.dependencies import (
    get_app_settings,
    get_db_manager,
    get_embedding_service,
    get_rag_service,
)
from app.schemas.conversations import (
    ConversationCreateRequest,
    ConversationDeleteResponse,
    ConversationDetailResponse,
    ConversationListResponse,
    ConversationResponse,
    MessageResponse,
    SendMessageRequest,
    SendMessageResponse,
)
from app.services.embeddings import EmbeddingError, GeminiEmbeddingService
from app.services.planner import ResearchPlan, SubQuery, extract_keywords
from app.services.rag import (
    ConversationTurn,
    GeminiRAGService,
    GenerationError,
    RetrievedChunk,
    retrieve_relevant_chunks,
)
from app.services.retrieval import hybrid_retrieve

logger = logging.getLogger("document_copilot.conversations")

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


def _derive_conversation_title(first_message: str) -> str:
    collapsed = " ".join(first_message.split())
    if len(collapsed) <= 60:
        return collapsed
    return collapsed[:57].rstrip() + "..."


@router.get("", response_model=ConversationListResponse)
async def list_conversations(
    project_id: UUID | None = Query(default=None),
    db: DatabaseManager = Depends(get_db_manager),
) -> ConversationListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            if project_id is not None:
                await cur.execute(
                    """
                    SELECT id, project_id, title, created_at, updated_at
                    FROM conversations
                    WHERE project_id = %s
                    ORDER BY updated_at DESC
                    """,
                    (project_id,),
                )
            else:
                await cur.execute(
                    """
                    SELECT id, project_id, title, created_at, updated_at
                    FROM conversations
                    ORDER BY updated_at DESC
                    """
                )
            rows = await cur.fetchall()
    return ConversationListResponse(conversations=[ConversationResponse(**row) for row in rows])


@router.post("", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    payload: ConversationCreateRequest | None = None,
    db: DatabaseManager = Depends(get_db_manager),
) -> ConversationResponse:
    title = (payload.title if payload and payload.title else None) or "New Conversation"
    project_id = payload.project_id if payload else None

    async with db.connection() as conn:
        async with conn.cursor() as cur:
            if project_id is not None:
                await cur.execute("SELECT id FROM research_projects WHERE id = %s", (project_id,))
                if await cur.fetchone() is None:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Research project not found.",
                    )

            await cur.execute(
                """
                INSERT INTO conversations (title, project_id)
                VALUES (%s, %s)
                RETURNING id, project_id, title, created_at, updated_at
                """,
                (title, project_id),
            )
            row = await cur.fetchone()
        await conn.commit()

    logger.info("Created conversation id=%s project_id=%s", row["id"], project_id)
    return ConversationResponse(**row)


@router.get("/{conversation_id}", response_model=ConversationDetailResponse)
async def get_conversation(
    conversation_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ConversationDetailResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, project_id, title, created_at, updated_at FROM conversations WHERE id = %s",
                (conversation_id,),
            )
            conv_row = await cur.fetchone()
            if conv_row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found."
                )

            await cur.execute(
                """
                SELECT id, conversation_id, role, content, citations, created_at
                FROM messages
                WHERE conversation_id = %s
                ORDER BY created_at ASC
                """,
                (conversation_id,),
            )
            msg_rows = await cur.fetchall()

    return ConversationDetailResponse(
        conversation=ConversationResponse(**conv_row),
        messages=[MessageResponse(**row) for row in msg_rows],
    )


@router.delete("/{conversation_id}", response_model=ConversationDeleteResponse)
async def delete_conversation(
    conversation_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ConversationDeleteResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "DELETE FROM conversations WHERE id = %s RETURNING id",
                (conversation_id,),
            )
            deleted_row = await cur.fetchone()
        await conn.commit()

    if deleted_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")

    logger.info("Deleted conversation id=%s", conversation_id)
    return ConversationDeleteResponse(deleted=True, id=conversation_id)


@router.post("/{conversation_id}/messages", response_model=SendMessageResponse)
async def send_message(
    conversation_id: UUID,
    payload: SendMessageRequest,
    settings: Settings = Depends(get_app_settings),
    db: DatabaseManager = Depends(get_db_manager),
    embedding_service: GeminiEmbeddingService = Depends(get_embedding_service),
    rag_service: GeminiRAGService = Depends(get_rag_service),
) -> SendMessageResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, project_id, title, created_at, updated_at FROM conversations WHERE id = %s",
                (conversation_id,),
            )
            conv_row = await cur.fetchone()
            if conv_row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found."
                )

            history_rows: list[dict] = []
            if settings.max_history_messages > 0:
                await cur.execute(
                    """
                    SELECT role, content
                    FROM messages
                    WHERE conversation_id = %s
                    ORDER BY created_at DESC
                    LIMIT %s
                    """,
                    (conversation_id, settings.max_history_messages),
                )
                history_rows = list(reversed(await cur.fetchall()))

    history = [ConversationTurn(role=r["role"], content=r["content"]) for r in history_rows]
    conv_project_id: UUID | None = conv_row.get("project_id")

    try:
        if conv_project_id is not None:
            # Project-scoped conversations use hybrid RRF retrieval strictly isolated to project_documents.
            plan = ResearchPlan(
                original_query=payload.content,
                intent="exploratory",
                concepts=extract_keywords(payload.content),
                subquestions=[SubQuery(question=payload.content, keywords=extract_keywords(payload.content))],
            )
            async with db.connection() as conn:
                hybrid = await hybrid_retrieve(
                    conn=conn,
                    plan=plan,
                    embedding_service=embedding_service,
                    project_id=conv_project_id,
                    document_ids=payload.document_ids,
                    per_query_limit=settings.top_k_chunks,
                    final_limit=settings.top_k_chunks,
                )
            chunks = [
                RetrievedChunk(
                    chunk_id=c.chunk_id,
                    document_id=c.document_id,
                    document_name=c.document_name,
                    chunk_index=c.chunk_index,
                    page_number=c.page_number,
                    section_title=c.section_title,
                    content=c.content,
                    similarity=c.vector_score if c.vector_score > 0 else min(1.0, c.rrf_score * 15.0),
                )
                for c in hybrid.chunks
                if c.vector_score >= settings.min_similarity_score or c.fts_score > 0
            ]
        else:
            query_embedding = await embedding_service.embed_query(payload.content)
            async with db.connection() as conn:
                chunks = await retrieve_relevant_chunks(
                    conn=conn,
                    query_embedding=query_embedding,
                    top_k=settings.top_k_chunks,
                    min_similarity=settings.min_similarity_score,
                    document_ids=payload.document_ids,
                )
    except EmbeddingError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    try:
        answer_text, citations = await rag_service.generate_grounded_answer(
            query=payload.content,
            chunks=chunks,
            history=history,
        )
    except GenerationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    insert_msg_sql = """
        INSERT INTO messages (conversation_id, role, content, citations)
        VALUES (%s, %s, %s, %s)
        RETURNING id, conversation_id, role, content, citations, created_at
    """
    new_title = (
        _derive_conversation_title(payload.content)
        if conv_row["title"] == "New Conversation" and not history_rows
        else conv_row["title"]
    )

    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                insert_msg_sql,
                (conversation_id, "user", payload.content, Jsonb([])),
            )
            user_row = await cur.fetchone()

            await cur.execute(
                insert_msg_sql,
                (conversation_id, "assistant", answer_text, Jsonb(citations)),
            )
            assistant_row = await cur.fetchone()

            await cur.execute(
                """
                UPDATE conversations
                SET title = %s, updated_at = now()
                WHERE id = %s
                RETURNING id, project_id, title, created_at, updated_at
                """,
                (new_title, conversation_id),
            )
            updated_conv = await cur.fetchone()
        await conn.commit()

    logger.info(
        "Completed turn for conversation id=%s citations=%d",
        conversation_id,
        len(citations),
    )
    return SendMessageResponse(
        conversation=ConversationResponse(**updated_conv),
        user_message=MessageResponse(**user_row),
        assistant_message=MessageResponse(**assistant_row),
    )
