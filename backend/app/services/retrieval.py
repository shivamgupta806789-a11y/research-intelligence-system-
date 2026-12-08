from dataclasses import dataclass, field
import logging
import time
from typing import Any
from uuid import UUID

from pgvector import Vector
from psycopg import AsyncConnection

from app.services.embeddings import GeminiEmbeddingService
from app.services.planner import ResearchPlan

logger = logging.getLogger("document_copilot.retrieval")

RRF_K = 60


@dataclass(slots=True)
class HybridChunk:
    chunk_id: UUID
    document_id: UUID
    document_name: str
    chunk_index: int
    page_number: int | None
    section_title: str | None
    heading_path: list[str]
    content: str
    vector_score: float = 0.0
    fts_score: float = 0.0
    rrf_score: float = 0.0
    matched_subquestions: list[str] = field(default_factory=list)


@dataclass(slots=True)
class HybridRetrievalResult:
    chunks: list[HybridChunk]
    metadata: dict[str, Any]


def _build_or_tsquery(keywords: list[str]) -> str:
    safe_tokens = [kw for kw in keywords if kw.isalnum()]
    return " | ".join(safe_tokens)


async def _vector_search(
    conn: AsyncConnection,
    query_vec: Vector,
    limit: int,
    project_id: UUID | None,
    document_ids: list[UUID] | None,
) -> list[dict[str, Any]]:
    where_clauses = ["d.status = 'ready'"]
    params: list[Any] = [query_vec]

    join_sql = ""
    if project_id is not None:
        join_sql = "INNER JOIN project_documents pd ON pd.document_id = dc.document_id"
        where_clauses.append("pd.project_id = %s")
        params.append(project_id)

    if document_ids:
        where_clauses.append("dc.document_id = ANY(%s)")
        params.append(document_ids)

    params.extend([query_vec, limit])
    sql = f"""
        SELECT
            dc.id AS chunk_id,
            dc.document_id,
            d.filename AS document_name,
            dc.chunk_index,
            dc.page_number,
            dc.section_title,
            COALESCE(dc.metadata->'heading_path', '[]'::jsonb) AS heading_path,
            dc.content,
            (1 - (dc.embedding <=> %s)) AS vector_score
        FROM document_chunks dc
        INNER JOIN documents d ON d.id = dc.document_id
        {join_sql}
        WHERE {" AND ".join(where_clauses)}
        ORDER BY dc.embedding <=> %s ASC
        LIMIT %s
    """
    async with conn.cursor() as cur:
        await cur.execute(sql, tuple(params))
        return list(await cur.fetchall())


async def _fts_search(
    conn: AsyncConnection,
    question: str,
    keywords: list[str],
    limit: int,
    project_id: UUID | None,
    document_ids: list[UUID] | None,
) -> list[dict[str, Any]]:
    where_clauses = ["d.status = 'ready'"]
    join_sql = ""
    scope_params: list[Any] = []

    if project_id is not None:
        join_sql = "INNER JOIN project_documents pd ON pd.document_id = dc.document_id"
        where_clauses.append("pd.project_id = %s")
        scope_params.append(project_id)

    if document_ids:
        where_clauses.append("dc.document_id = ANY(%s)")
        scope_params.append(document_ids)

    # Prefer strict websearch_to_tsquery first; fall back to OR keyword query when needed.
    or_query = _build_or_tsquery(keywords)
    attempts: list[tuple[str, str]] = [("websearch_to_tsquery('english', %s)", question)]
    if or_query:
        attempts.append(("to_tsquery('english', %s)", or_query))

    for ts_expr, query_arg in attempts:
        params: list[Any] = [query_arg, *scope_params, query_arg, limit]
        sql = f"""
            SELECT
                dc.id AS chunk_id,
                dc.document_id,
                d.filename AS document_name,
                dc.chunk_index,
                dc.page_number,
                dc.section_title,
                COALESCE(dc.metadata->'heading_path', '[]'::jsonb) AS heading_path,
                dc.content,
                ts_rank_cd(dc.content_tsv, {ts_expr}) AS fts_score
            FROM document_chunks dc
            INNER JOIN documents d ON d.id = dc.document_id
            {join_sql}
            WHERE {" AND ".join(where_clauses)}
              AND dc.content_tsv @@ {ts_expr}
            ORDER BY fts_score DESC
            LIMIT %s
        """
        async with conn.cursor() as cur:
            await cur.execute(sql, tuple(params))
            rows = list(await cur.fetchall())
        if rows:
            return rows

    return []


def compute_rrf_fusion(
    ranked_lists: list[tuple[str, str, list[dict[str, Any]]]],
    k: int = RRF_K,
    limit: int = 12,
) -> tuple[list[HybridChunk], dict[str, int]]:
    """Fuse vector and FTS ranked lists using Reciprocal Rank Fusion and deduplicate by chunk_id."""
    by_chunk: dict[UUID, HybridChunk] = {}
    vector_hits = 0
    fts_hits = 0

    for source_kind, subquestion, rows in ranked_lists:
        if source_kind == "vector":
            vector_hits += len(rows)
        else:
            fts_hits += len(rows)

        for rank, row in enumerate(rows, start=1):
            chunk_id: UUID = row["chunk_id"]
            weight = 1.0 if source_kind == "vector" else 0.85
            contribution = weight / (k + rank)

            existing = by_chunk.get(chunk_id)
            if existing is None:
                raw_hp = row.get("heading_path") or []
                heading_path = [str(item) for item in raw_hp] if isinstance(raw_hp, list) else []
                existing = HybridChunk(
                    chunk_id=chunk_id,
                    document_id=row["document_id"],
                    document_name=row["document_name"],
                    chunk_index=int(row["chunk_index"]),
                    page_number=row["page_number"],
                    section_title=row["section_title"],
                    heading_path=heading_path,
                    content=row["content"],
                )
                by_chunk[chunk_id] = existing

            existing.rrf_score += contribution
            if source_kind == "vector":
                existing.vector_score = max(existing.vector_score, float(row.get("vector_score") or 0.0))
            else:
                existing.fts_score = max(existing.fts_score, float(row.get("fts_score") or 0.0))

            if subquestion and subquestion not in existing.matched_subquestions:
                existing.matched_subquestions.append(subquestion)

    ordered = sorted(
        by_chunk.values(),
        key=lambda c: (c.rrf_score, c.vector_score, c.fts_score),
        reverse=True,
    )[:limit]

    return ordered, {"vector_hits": vector_hits, "fts_hits": fts_hits, "unique_candidates": len(by_chunk)}


async def hybrid_retrieve(
    conn: AsyncConnection,
    plan: ResearchPlan,
    embedding_service: GeminiEmbeddingService,
    project_id: UUID | None = None,
    document_ids: list[UUID] | None = None,
    per_query_limit: int = 8,
    final_limit: int = 12,
) -> HybridRetrievalResult:
    """Execute multi-query hybrid semantic + full-text retrieval fused via RRF."""
    started = time.perf_counter()
    subqueries = plan.subquestions or []
    if not subqueries:
        return HybridRetrievalResult(
            chunks=[],
            metadata={"subquery_count": 0, "vector_hits": 0, "fts_hits": 0, "unique_chunks": 0},
        )

    query_texts = [sq.question for sq in subqueries]
    embeddings = await embedding_service.embed_documents(query_texts)

    ranked_lists: list[tuple[str, str, list[dict[str, Any]]]] = []
    for sq, vec in zip(subqueries, embeddings, strict=True):
        vec_rows = await _vector_search(
            conn=conn,
            query_vec=Vector(vec),
            limit=per_query_limit,
            project_id=project_id,
            document_ids=document_ids,
        )
        ranked_lists.append(("vector", sq.question, vec_rows))

        fts_rows = await _fts_search(
            conn=conn,
            question=sq.question,
            keywords=sq.keywords,
            limit=per_query_limit,
            project_id=project_id,
            document_ids=document_ids,
        )
        ranked_lists.append(("fts", sq.question, fts_rows))

    fused_chunks, counts = compute_rrf_fusion(ranked_lists, limit=final_limit)
    elapsed_ms = round((time.perf_counter() - started) * 1000, 2)

    metadata: dict[str, Any] = {
        "subquery_count": len(subqueries),
        "vector_hits": counts["vector_hits"],
        "fts_hits": counts["fts_hits"],
        "unique_candidates": counts["unique_candidates"],
        "returned_chunks": len(fused_chunks),
        "document_ids_hit": sorted({str(c.document_id) for c in fused_chunks}),
        "latency_ms": elapsed_ms,
    }
    logger.info(
        "Hybrid retrieval completed (subqueries=%d vec_hits=%d fts_hits=%d returned=%d) in %.2f ms",
        len(subqueries),
        counts["vector_hits"],
        counts["fts_hits"],
        len(fused_chunks),
        elapsed_ms,
    )
    return HybridRetrievalResult(chunks=fused_chunks, metadata=metadata)
