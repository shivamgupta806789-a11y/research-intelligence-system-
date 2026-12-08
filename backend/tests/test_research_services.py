from uuid import uuid4

import pymupdf

from app.services.planner import classify_intent, deterministic_decompose, extract_keywords
from app.services.report_generator import (
    ResearchBrief,
    render_report_markdown,
    render_report_pdf,
)
from app.services.research_engine import (
    _CrossDocSynthesisSchema,
    _FindingEvidenceSchema,
    _FindingSchema,
    _ResearchOutputSchema,
    validate_research_output,
)
from app.services.retrieval import HybridChunk, compute_rrf_fusion


def test_planner_intent_keywords_and_decomposition() -> None:
    q = "Compare latency metrics across pgvector and FTS, and identify any missing security gaps?"
    assert classify_intent(q) == "comparative"
    kws = extract_keywords(q)
    assert "latency" in kws and "pgvector" in kws and "fts" in kws

    subqs = deterministic_decompose(
        "What is the embedding model used? What are the limitations of DOCX page citations?"
    )
    assert len(subqs) >= 2
    assert any("embedding model" in s.lower() for s in subqs)


def test_rrf_fusion_deduplicates_and_rewards_multi_signal_matches() -> None:
    doc_id = uuid4()
    c1 = uuid4()
    c2 = uuid4()

    row_c1 = {
        "chunk_id": c1,
        "document_id": doc_id,
        "document_name": "report.pdf",
        "chunk_index": 0,
        "page_number": 1,
        "section_title": None,
        "heading_path": [],
        "content": "pgvector cosine similarity retrieval",
        "vector_score": 0.85,
        "fts_score": 0.42,
    }
    row_c2 = {
        "chunk_id": c2,
        "document_id": doc_id,
        "document_name": "report.pdf",
        "chunk_index": 1,
        "page_number": 2,
        "section_title": None,
        "heading_path": [],
        "content": "Unrelated section",
        "vector_score": 0.88,
        "fts_score": 0.0,
    }

    fused, counts = compute_rrf_fusion(
        [
            ("vector", "subq1", [row_c2, row_c1]),
            ("fts", "subq1", [row_c1]),
        ],
        limit=5,
    )
    assert counts["unique_candidates"] == 2
    # c1 matched both vector and fts, so its RRF score beats c2.
    assert fused[0].chunk_id == c1
    assert fused[0].rrf_score > fused[1].rrf_score


def test_citation_validation_strips_fabricated_sources_and_downgrades_ungrounded() -> None:
    chunk = HybridChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_name="spec.docx",
        chunk_index=0,
        page_number=None,
        section_title="Architecture",
        heading_path=["Architecture"],
        content="Embeddings use 768 dimensions.",
        vector_score=0.91,
        fts_score=0.5,
        rrf_score=0.03,
    )

    raw = _ResearchOutputSchema(
        executive_answer="Embeddings use 768 dimensions [Source 1]. Fabricated claim [Source 99].",
        findings=[
            _FindingSchema(
                claim="768-dim vectors",
                description="Confirmed in spec.",
                finding_type="supporting",
                confidence="high",
                explanation="Direct match.",
                evidence=[
                    _FindingEvidenceSchema(source_index=1, relationship="supporting"),
                    _FindingEvidenceSchema(source_index=99, relationship="supporting"),
                ],
            ),
            _FindingSchema(
                claim="Ungrounded factual claim",
                description="Claims something not in sources.",
                finding_type="supporting",
                confidence="high",
                explanation="Should be downgraded.",
                evidence=[_FindingEvidenceSchema(source_index=42, relationship="supporting")],
            ),
        ],
        cross_document_synthesis=_CrossDocSynthesisSchema(direct_facts=["768-dim embeddings"]),
        related_questions=["How is HNSW configured?"],
    )

    validated = validate_research_output(raw, [chunk])
    assert "[Source 1]" in validated.executive_answer
    assert "[Source 99]" not in validated.executive_answer
    assert validated.citations[0]["cited_in_answer"] is True
    assert validated.citations[0]["cited_in_findings"] is True
    assert validated.citations[0]["verification_status"] == "verified_cited"
    assert validated.citation_validation_summary["dropped_inline_refs"] == 1
    assert validated.citation_validation_summary["dropped_evidence_refs"] == 2
    assert validated.citation_validation_summary["downgraded_findings"] == 1
    assert validated.findings[0].confidence == "high"
    assert len(validated.findings[0].evidence) == 1
    assert validated.findings[1].confidence == "insufficient"


def test_report_markdown_and_pdf_export() -> None:
    brief = ResearchBrief(
        title="Platform Latency Analysis",
        research_question="What is the pgvector query latency?",
        generated_at="2026-12-08T10:00:00Z",
        executive_summary="pgvector achieves 14.2 ms latency [Source 1].",
        background_and_context="Evaluated across indexed benchmark documents.",
        key_findings=[
            {
                "claim": "Low query latency",
                "finding_type": "supporting",
                "confidence": "high",
                "description": "14.2 ms reported.",
                "explanation": "Direct table value.",
                "citations": "[1]",
            }
        ],
        cross_document_comparison="Consistent across benchmark tables.",
        supporting_evidence=[
            {
                "ref_number": 1,
                "claim": "Low query latency",
                "location": "bench.pdf | p. 3 | Chunk #1",
                "excerpt": "Latency | 14.2 ms",
                "relevance_score": 0.9,
            }
        ],
        contradicting_evidence=[],
        limitations=["Single benchmark environment."],
        knowledge_gaps=["Multi-tenant concurrency data missing."],
        conclusion="HNSW cosine retrieval meets sub-20ms targets.",
        references=[
            {
                "ref_number": 1,
                "document_name": "bench.pdf",
                "page_number": 3,
                "section_title": None,
                "chunk_index": 0,
                "similarity": 0.9,
            }
        ],
    )

    md = render_report_markdown(brief)
    assert "## 1. Research Title" in md
    assert "## 12. References" in md
    assert "bench.pdf | p. 3 | Chunk #1" in md

    pdf_bytes = render_report_pdf(brief)
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    assert len(doc) >= 1
    extracted = doc[0].get_text()
    assert "Platform Latency Analysis" in extracted
    assert "12. References" in extracted
