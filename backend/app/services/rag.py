from dataclasses import dataclass
import logging
import re
import time
from typing import Any
from uuid import UUID

from google.genai import types
from pgvector import Vector
from psycopg import AsyncConnection

from app.services.generation import GeminiGenerationClient, GeminiGenerationError

logger = logging.getLogger("document_copilot.rag")

_SOURCE_TAG_RE = re.compile(r"\[(?:Source|S)\s*(\d+)\]", re.IGNORECASE)

SYSTEM_INSTRUCTION = """You are Document Copilot, a precise document question-answering assistant.
Follow these strict rules:
1. Answer ONLY using the provided source excerpts and verified prior conversation context.
2. Cite supporting sources inline using [Source N] notation (for example, [Source 1] or [Source 1, Source 2]).
3. Never fabricate facts, numbers, document names, section titles, or page numbers.
4. If the provided excerpts do not contain enough information to answer the question, state clearly that the uploaded documents do not contain sufficient information to answer."""


class GenerationError(RuntimeError):
    """Raised when Gemini grounded answer generation fails."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(slots=True)
class RetrievedChunk:
    chunk_id: UUID
    document_id: UUID
    document_name: str
    chunk_index: int
    page_number: int | None
    section_title: str | None
    content: str
    similarity: float


@dataclass(slots=True)
class ConversationTurn:
    role: str
    content: str


def format_source_label(source_index: int, chunk: RetrievedChunk) -> str:
    """Format an honest provenance header without fabricating missing page numbers."""
    parts = [f"Source {source_index}", chunk.document_name]
    if chunk.page_number is not None:
        parts.append(f"p. {chunk.page_number}")
    elif chunk.section_title:
        parts.append(f"Section: {chunk.section_title}")
    return " | ".join(parts)


def build_context_prompt(query: str, chunks: list[RetrievedChunk]) -> str:
    """Assemble retrieved source blocks and the user question into a grounded prompt."""
    blocks: list[str] = []
    for idx, chunk in enumerate(chunks, start=1):
        label = format_source_label(idx, chunk)
        blocks.append(f"[{label}]\n{chunk.content}")

    context_text = "\n\n---\n\n".join(blocks)
    return (
        "Use ONLY the following document excerpts to answer the question.\n\n"
        f"{context_text}\n\n"
        f"Question: {query}"
    )


def build_citations(
    chunks: list[RetrievedChunk],
    cited_indices: set[int] | None = None,
) -> list[dict[str, Any]]:
    """Build structured citation records from retrieved chunks."""
    citations: list[dict[str, Any]] = []
    for idx, chunk in enumerate(chunks, start=1):
        excerpt = chunk.content.strip()
        if len(excerpt) > 280:
            excerpt = excerpt[:277].rstrip() + "..."
        is_cited = bool(cited_indices and idx in cited_indices)
        citations.append(
            {
                "source_index": idx,
                "document_id": str(chunk.document_id),
                "document_name": chunk.document_name,
                "chunk_id": str(chunk.chunk_id),
                "chunk_index": chunk.chunk_index,
                "page_number": chunk.page_number,
                "section_title": chunk.section_title,
                "similarity": round(chunk.similarity, 4),
                "excerpt": excerpt,
                "cited_in_answer": is_cited,
                "verification_status": "verified_cited" if is_cited else "verified_retrieved",
            }
        )
    return citations


async def retrieve_relevant_chunks(
    conn: AsyncConnection,
    query_embedding: list[float],
    top_k: int,
    min_similarity: float,
    document_ids: list[UUID] | None = None,
) -> list[RetrievedChunk]:
    """Perform parameterized cosine similarity search via pgvector."""
    started = time.perf_counter()
    query_vec = Vector(query_embedding)

    if document_ids:
        sql = """
            SELECT
                dc.id AS chunk_id,
                dc.document_id,
                d.filename AS document_name,
                dc.chunk_index,
                dc.page_number,
                dc.section_title,
                dc.content,
                (1 - (dc.embedding <=> %s)) AS similarity
            FROM document_chunks dc
            INNER JOIN documents d ON d.id = dc.document_id
            WHERE d.status = 'ready'
              AND dc.document_id = ANY(%s)
              AND (1 - (dc.embedding <=> %s)) >= %s
            ORDER BY dc.embedding <=> %s ASC
            LIMIT %s
        """
        params = (query_vec, document_ids, query_vec, min_similarity, query_vec, top_k)
    else:
        sql = """
            SELECT
                dc.id AS chunk_id,
                dc.document_id,
                d.filename AS document_name,
                dc.chunk_index,
                dc.page_number,
                dc.section_title,
                dc.content,
                (1 - (dc.embedding <=> %s)) AS similarity
            FROM document_chunks dc
            INNER JOIN documents d ON d.id = dc.document_id
            WHERE d.status = 'ready'
              AND (1 - (dc.embedding <=> %s)) >= %s
            ORDER BY dc.embedding <=> %s ASC
            LIMIT %s
        """
        params = (query_vec, query_vec, min_similarity, query_vec, top_k)

    async with conn.cursor() as cur:
        await cur.execute(sql, params)
        rows = await cur.fetchall()

    results = [
        RetrievedChunk(
            chunk_id=row["chunk_id"],
            document_id=row["document_id"],
            document_name=row["document_name"],
            chunk_index=row["chunk_index"],
            page_number=row["page_number"],
            section_title=row["section_title"],
            content=row["content"],
            similarity=float(row["similarity"]),
        )
        for row in rows
    ]

    elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
    logger.info("Vector retrieval returned %d chunks in %.2f ms", len(results), elapsed_ms)
    return results


class GeminiRAGService:
    """Generates grounded answers from retrieved chunks and conversation history."""

    def __init__(self, generation_client: GeminiGenerationClient) -> None:
        self._generation_client = generation_client

    async def generate_grounded_answer(
        self,
        query: str,
        chunks: list[RetrievedChunk],
        history: list[ConversationTurn],
    ) -> tuple[str, list[dict[str, Any]]]:
        if not chunks:
            return (
                "I could not find relevant passages in the uploaded documents to answer that question.",
                [],
            )

        contents: list[types.Content] = []
        for turn in history:
            gemini_role = "model" if turn.role == "assistant" else "user"
            contents.append(
                types.Content(
                    role=gemini_role,
                    parts=[types.Part.from_text(text=turn.content)],
                )
            )

        prompt = build_context_prompt(query, chunks)
        contents.append(
            types.Content(
                role="user",
                parts=[types.Part.from_text(text=prompt)],
            )
        )

        try:
            gen_result = await self._generation_client.generate_text(
                operation="rag_chat",
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_INSTRUCTION,
                    temperature=0.2,
                ),
            )
        except GeminiGenerationError as exc:
            raise GenerationError(str(exc), status_code=exc.status_code) from exc

        valid_indices = set(range(1, len(chunks) + 1))
        cited_indices: set[int] = set()

        def _sanitize(match: re.Match[str]) -> str:
            idx = int(match.group(1))
            if idx in valid_indices:
                cited_indices.add(idx)
                return f"[Source {idx}]"
            return ""

        cleaned_answer = _SOURCE_TAG_RE.sub(_sanitize, gen_result.text).strip()
        cleaned_answer = re.sub(r"[ \t]{2,}", " ", cleaned_answer)

        logger.info(
            "Generated grounded response (model=%s fallback=%s retries=%d sources=%d cited=%d latency_ms=%.2f)",
            gen_result.model_used,
            gen_result.used_fallback,
            gen_result.retry_count,
            len(chunks),
            len(cited_indices),
            gen_result.latency_ms,
        )
        return cleaned_answer, build_citations(chunks, cited_indices=cited_indices)
