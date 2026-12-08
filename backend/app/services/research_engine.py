from dataclasses import dataclass, field
import logging
import re
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.services.generation import GeminiGenerationClient, GeminiGenerationError
from app.services.planner import ResearchPlan
from app.services.retrieval import HybridChunk

logger = logging.getLogger("document_copilot.research_engine")

FindingType = Literal["supporting", "contradicting", "common_theme", "limitation", "knowledge_gap"]
ConfidenceLevel = Literal["high", "medium", "low", "insufficient"]
EvidenceRelationship = Literal["supporting", "contradicting", "contextual"]

_SOURCE_TAG_RE = re.compile(r"\[(?:Source|S)\s*(\d+)\]", re.IGNORECASE)


class ResearchGenerationError(RuntimeError):
    """Raised when structured evidence synthesis fails."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class _FindingEvidenceSchema(BaseModel):
    source_index: int = Field(description="1-based index of the retrieved source chunk")
    relationship: EvidenceRelationship


class _FindingSchema(BaseModel):
    claim: str = Field(description="Short title of the finding")
    description: str = Field(description="Detailed finding description")
    finding_type: FindingType
    confidence: ConfidenceLevel
    explanation: str = Field(
        description="Reasoning behind this finding, including why evidence supports, contradicts, or leaves a gap"
    )
    evidence: list[_FindingEvidenceSchema] = Field(default_factory=list)


class _CrossDocSynthesisSchema(BaseModel):
    repeated_themes: list[str] = Field(default_factory=list)
    terminology_differences: list[str] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    unique_document_insights: list[str] = Field(default_factory=list)
    direct_facts: list[str] = Field(default_factory=list)
    interpretations: list[str] = Field(default_factory=list)
    unresolved_questions: list[str] = Field(default_factory=list)


class _ResearchOutputSchema(BaseModel):
    executive_answer: str
    findings: list[_FindingSchema] = Field(default_factory=list)
    cross_document_synthesis: _CrossDocSynthesisSchema = Field(
        default_factory=_CrossDocSynthesisSchema
    )
    related_questions: list[str] = Field(default_factory=list)


@dataclass(slots=True)
class ValidatedEvidenceRef:
    chunk_id: UUID
    document_id: UUID
    document_name: str
    chunk_index: int
    page_number: int | None
    section_title: str | None
    excerpt: str
    relationship: EvidenceRelationship
    relevance_score: float


@dataclass(slots=True)
class ValidatedFinding:
    claim: str
    description: str
    finding_type: FindingType
    confidence: ConfidenceLevel
    explanation: str
    evidence: list[ValidatedEvidenceRef] = field(default_factory=list)


@dataclass(slots=True)
class ValidatedResearchResult:
    executive_answer: str
    citations: list[dict[str, Any]]
    findings: list[ValidatedFinding]
    cross_document_synthesis: dict[str, list[str]]
    related_questions: list[str]
    citation_validation_summary: dict[str, int]
    model_used: str = ""
    used_fallback: bool = False
    retry_count: int = 0
    generation_latency_ms: float = 0.0


RESEARCH_SYSTEM_INSTRUCTION = """You are a senior Research Intelligence Analyst.
Analyze ONLY the retrieved document chunks labeled [Source 1], [Source 2], etc.
Follow these strict epistemic rules:
1. Ground every factual claim in the provided [Source N] blocks and cite them inline as [Source N].
2. Never invent document names, page numbers, statistics, or source numbers.
3. Distinguish clearly between directly supported facts, interpretations, and unresolved questions.
4. Do NOT mistake different terminology or phrasing across documents for a genuine contradiction; report terminology differences separately under terminology_differences, and only mark genuine factual or policy conflicts under contradictions.
5. Explicitly surface limitations and knowledge gaps when evidence is incomplete or absent.
6. Confidence ('high', 'medium', 'low', 'insufficient') is a qualitative indicator of evidence strength, not a calibrated statistical probability.
7. Every finding's evidence array must reference only valid 1-based source_index values from the provided sources."""


def _format_chunk_for_prompt(index: int, chunk: HybridChunk) -> str:
    location_parts = [f"Source {index}", chunk.document_name]
    if chunk.page_number is not None:
        location_parts.append(f"p. {chunk.page_number}")
    else:
        location_parts.append("Page numbers unavailable")
    if chunk.section_title:
        location_parts.append(f"Section: {chunk.section_title}")
    header = " | ".join(location_parts)
    return f"[{header}]\n{chunk.content}"


def _build_citation_record(
    source_index: int,
    chunk: HybridChunk,
    *,
    cited_in_answer: bool = False,
    cited_in_findings: bool = False,
) -> dict[str, Any]:
    excerpt = chunk.content.strip()
    if len(excerpt) > 360:
        excerpt = excerpt[:357].rstrip() + "..."
    # Normalize relevance metric into [0, 1] for consistent display while preserving raw scores in metadata.
    score = chunk.vector_score if chunk.vector_score > 0 else min(1.0, chunk.rrf_score * 15.0)
    if cited_in_answer:
        verification_status = "verified_cited"
    elif cited_in_findings:
        verification_status = "verified_finding_support"
    else:
        verification_status = "verified_retrieved"
    return {
        "source_index": source_index,
        "document_id": str(chunk.document_id),
        "document_name": chunk.document_name,
        "chunk_id": str(chunk.chunk_id),
        "chunk_index": chunk.chunk_index,
        "page_number": chunk.page_number,
        "section_title": chunk.section_title,
        "similarity": round(max(0.0, min(1.0, score)), 4),
        "rrf_score": round(chunk.rrf_score, 6),
        "vector_score": round(chunk.vector_score, 4),
        "fts_score": round(chunk.fts_score, 4),
        "excerpt": excerpt,
        "cited_in_answer": cited_in_answer,
        "cited_in_findings": cited_in_findings,
        "verification_status": verification_status,
    }


def validate_research_output(
    raw_output: _ResearchOutputSchema,
    chunks: list[HybridChunk],
) -> ValidatedResearchResult:
    """Strictly validate every answer citation and finding reference against retrieved chunks."""
    chunk_by_idx: dict[int, HybridChunk] = {
        idx: chunk for idx, chunk in enumerate(chunks, start=1)
    }

    dropped_inline_refs = 0
    inline_referenced: set[int] = set()
    finding_referenced: set[int] = set()

    def _sanitize_source_tag(match: re.Match[str]) -> str:
        nonlocal dropped_inline_refs
        idx = int(match.group(1))
        if idx in chunk_by_idx:
            inline_referenced.add(idx)
            return f"[Source {idx}]"
        dropped_inline_refs += 1
        return ""

    cleaned_answer = _SOURCE_TAG_RE.sub(_sanitize_source_tag, raw_output.executive_answer).strip()
    cleaned_answer = re.sub(r"[ \t]{2,}", " ", cleaned_answer)

    validated_findings: list[ValidatedFinding] = []
    dropped_evidence_refs = 0
    downgraded_findings = 0

    for item in raw_output.findings:
        seen_ev_keys: set[tuple[UUID, EvidenceRelationship]] = set()
        ev_refs: list[ValidatedEvidenceRef] = []

        for ev in item.evidence:
            chunk = chunk_by_idx.get(ev.source_index)
            if chunk is None:
                dropped_evidence_refs += 1
                continue
            key = (chunk.chunk_id, ev.relationship)
            if key in seen_ev_keys:
                continue
            seen_ev_keys.add(key)
            finding_referenced.add(ev.source_index)

            score = chunk.vector_score if chunk.vector_score > 0 else min(1.0, chunk.rrf_score * 15.0)
            ev_refs.append(
                ValidatedEvidenceRef(
                    chunk_id=chunk.chunk_id,
                    document_id=chunk.document_id,
                    document_name=chunk.document_name,
                    chunk_index=chunk.chunk_index,
                    page_number=chunk.page_number,
                    section_title=chunk.section_title,
                    excerpt=chunk.content.strip(),
                    relationship=ev.relationship,
                    relevance_score=round(max(0.0, min(1.0, score)), 4),
                )
            )

        confidence = item.confidence
        explanation = item.explanation.strip()
        if item.finding_type in ("supporting", "contradicting", "common_theme") and not ev_refs:
            confidence = "insufficient"
            downgraded_findings += 1
            explanation = (
                f"{explanation} [Citation validation: no retrieved chunk matched; marked insufficient.]"
            ).strip()

        if item.claim.strip():
            validated_findings.append(
                ValidatedFinding(
                    claim=item.claim.strip()[:240],
                    description=item.description.strip() or item.claim.strip(),
                    finding_type=item.finding_type,
                    confidence=confidence,
                    explanation=explanation,
                    evidence=ev_refs,
                )
            )

    referenced_indices = inline_referenced | finding_referenced
    # Order citations: referenced sources first, keeping all retrieved chunks inspectable if none cited explicitly.
    ordered_indices = sorted(referenced_indices) if referenced_indices else list(chunk_by_idx.keys())
    citations = [
        _build_citation_record(
            idx,
            chunk_by_idx[idx],
            cited_in_answer=(idx in inline_referenced),
            cited_in_findings=(idx in finding_referenced),
        )
        for idx in ordered_indices
    ]

    synthesis_dict = {
        "repeated_themes": [s.strip() for s in raw_output.cross_document_synthesis.repeated_themes if s.strip()],
        "terminology_differences": [s.strip() for s in raw_output.cross_document_synthesis.terminology_differences if s.strip()],
        "contradictions": [s.strip() for s in raw_output.cross_document_synthesis.contradictions if s.strip()],
        "unique_document_insights": [s.strip() for s in raw_output.cross_document_synthesis.unique_document_insights if s.strip()],
        "direct_facts": [s.strip() for s in raw_output.cross_document_synthesis.direct_facts if s.strip()],
        "interpretations": [s.strip() for s in raw_output.cross_document_synthesis.interpretations if s.strip()],
        "unresolved_questions": [s.strip() for s in raw_output.cross_document_synthesis.unresolved_questions if s.strip()],
    }

    return ValidatedResearchResult(
        executive_answer=cleaned_answer,
        citations=citations,
        findings=validated_findings,
        cross_document_synthesis=synthesis_dict,
        related_questions=[q.strip() for q in raw_output.related_questions if q.strip()][:4],
        citation_validation_summary={
            "retrieved_chunks": len(chunks),
            "validated_citations": len(citations),
            "dropped_inline_refs": dropped_inline_refs,
            "dropped_evidence_refs": dropped_evidence_refs,
            "downgraded_findings": downgraded_findings,
        },
    )


class EvidenceAnalysisEngine:
    """Performs cross-document evidence synthesis and strict citation validation."""

    def __init__(self, generation_client: GeminiGenerationClient) -> None:
        self._generation_client = generation_client

    async def analyze(
        self,
        query: str,
        plan: ResearchPlan,
        chunks: list[HybridChunk],
    ) -> ValidatedResearchResult:
        if not chunks:
            gap = ValidatedFinding(
                claim="Insufficient Evidence in Project Collection",
                description=(
                    "No indexed document chunks matched this research query within the selected scope."
                ),
                finding_type="knowledge_gap",
                confidence="insufficient",
                explanation=(
                    "Ensure relevant PDF, DOCX, or TXT documents are uploaded, indexed as ready, "
                    "and associated with this research project."
                ),
                evidence=[],
            )
            return ValidatedResearchResult(
                executive_answer=(
                    "Insufficient evidence: no matching passages were found in the indexed documents "
                    "assigned to this project."
                ),
                citations=[],
                findings=[gap],
                cross_document_synthesis={
                    "repeated_themes": [],
                    "terminology_differences": [],
                    "contradictions": [],
                    "unique_document_insights": [],
                    "direct_facts": [],
                    "interpretations": [],
                    "unresolved_questions": [query],
                },
                related_questions=[],
                citation_validation_summary={
                    "retrieved_chunks": 0,
                    "validated_citations": 0,
                    "dropped_inline_refs": 0,
                    "dropped_evidence_refs": 0,
                    "downgraded_findings": 0,
                },
                model_used=self._generation_client.primary_model,
            )

        source_blocks = "\n\n---\n\n".join(
            _format_chunk_for_prompt(idx, chunk)
            for idx, chunk in enumerate(chunks, start=1)
        )
        subq_text = "\n".join(f"- {sq.question}" for sq in plan.subquestions)

        prompt = (
            f"Research Question: {query}\n"
            f"Detected Intent: {plan.intent}\n"
            f"Subquestions:\n{subq_text}\n\n"
            f"Retrieved Sources:\n{source_blocks}\n\n"
            "Produce a thorough structured research analysis grounded strictly in the retrieved sources."
        )

        try:
            gen_result = await self._generation_client.generate_structured(
                operation="evidence_synthesis",
                contents=prompt,
                response_schema=_ResearchOutputSchema,
                system_instruction=RESEARCH_SYSTEM_INSTRUCTION,
                temperature=0.1,
            )
        except GeminiGenerationError as exc:
            raise ResearchGenerationError(str(exc), status_code=exc.status_code) from exc

        parsed: _ResearchOutputSchema = gen_result.parsed
        validated = validate_research_output(parsed, chunks)
        validated.model_used = gen_result.model_used
        validated.used_fallback = gen_result.used_fallback
        validated.retry_count = gen_result.retry_count
        validated.generation_latency_ms = gen_result.latency_ms

        logger.info(
            "Research analysis completed (model=%s fallback=%s retries=%d chunks=%d findings=%d citations=%d latency_ms=%.2f)",
            validated.model_used,
            validated.used_fallback,
            validated.retry_count,
            len(chunks),
            len(validated.findings),
            len(validated.citations),
            validated.generation_latency_ms,
        )
        return validated
