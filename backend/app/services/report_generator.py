from datetime import datetime, timezone
import html
import io
import json
import logging
from typing import Any

from pydantic import BaseModel, Field
import pymupdf

from app.services.generation import GeminiGenerationClient, GeminiGenerationError

logger = logging.getLogger("document_copilot.report_generator")


class ReportGenerationError(RuntimeError):
    """Raised when research brief generation fails."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class _BriefNarrativeSchema(BaseModel):
    title: str
    executive_summary: str
    background_and_context: str
    cross_document_comparison: str
    conclusion: str


class ResearchBrief(BaseModel):
    title: str
    research_question: str
    generated_at: str
    executive_summary: str
    background_and_context: str
    key_findings: list[dict[str, Any]] = Field(default_factory=list)
    cross_document_comparison: str
    supporting_evidence: list[dict[str, Any]] = Field(default_factory=list)
    contradicting_evidence: list[dict[str, Any]] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    knowledge_gaps: list[str] = Field(default_factory=list)
    conclusion: str
    references: list[dict[str, Any]] = Field(default_factory=list)


def _format_location(ev: dict[str, Any]) -> str:
    parts = [str(ev.get("document_name") or "Document")]
    if ev.get("page_number") is not None:
        parts.append(f"p. {ev['page_number']}")
    else:
        parts.append("Page numbers unavailable")
    if ev.get("section_title"):
        parts.append(f"Section: {ev['section_title']}")
    parts.append(f"Chunk #{int(ev.get('chunk_index', 0)) + 1}")
    return " | ".join(parts)


class ResearchReportGenerator:
    """Builds 12-section evidence-grounded Research Briefs and exports Markdown/PDF."""

    def __init__(self, generation_client: GeminiGenerationClient | None = None) -> None:
        self._generation_client = generation_client

    async def generate_brief(
        self,
        project_name: str,
        query: str,
        run_result: dict[str, Any],
        findings: list[dict[str, Any]],
    ) -> ResearchBrief:
        executive_answer = str(run_result.get("executive_answer") or "")
        synthesis = run_result.get("cross_document_synthesis") or {}
        citations = run_result.get("citations") or []

        key_findings: list[dict[str, Any]] = []
        supporting_ev: list[dict[str, Any]] = []
        contradicting_ev: list[dict[str, Any]] = []
        limitations: list[str] = []
        knowledge_gaps: list[str] = []

        ref_map: dict[str, dict[str, Any]] = {}
        for idx, cit in enumerate(citations, start=1):
            cid = str(cit.get("chunk_id"))
            ref_map[cid] = {
                "ref_number": idx,
                "document_name": cit.get("document_name"),
                "page_number": cit.get("page_number"),
                "section_title": cit.get("section_title"),
                "chunk_index": cit.get("chunk_index", 0),
                "similarity": cit.get("similarity", 0.0),
            }

        supporting_by_ref: dict[int, dict[str, Any]] = {}
        contradicting_by_ref: dict[int, dict[str, Any]] = {}

        for finding in findings:
            f_type = finding.get("finding_type")
            ev_list = finding.get("evidence") or []
            ref_tags: list[str] = []
            for ev in ev_list:
                cid = str(ev.get("chunk_id"))
                if cid not in ref_map:
                    ref_map[cid] = {
                        "ref_number": len(ref_map) + 1,
                        "document_name": ev.get("document_name"),
                        "page_number": ev.get("page_number"),
                        "section_title": ev.get("section_title"),
                        "chunk_index": ev.get("chunk_index", 0),
                        "similarity": ev.get("relevance_score", 0.0),
                    }
                ref_num = ref_map[cid]["ref_number"]
                ref_tags.append(f"[{ref_num}]")

                ev_entry = {
                    "ref_number": ref_num,
                    "claim": finding.get("claim"),
                    "location": _format_location(ev),
                    "excerpt": ev.get("excerpt", ""),
                    "relevance_score": ev.get("relevance_score", 0.0),
                }
                if ev.get("relationship") == "contradicting" or f_type == "contradicting":
                    contradicting_by_ref.setdefault(ref_num, ev_entry)
                else:
                    supporting_by_ref.setdefault(ref_num, ev_entry)

            key_findings.append(
                {
                    "claim": finding.get("claim"),
                    "finding_type": f_type,
                    "confidence": finding.get("confidence"),
                    "description": finding.get("description"),
                    "explanation": finding.get("explanation"),
                    "citations": " ".join(dict.fromkeys(ref_tags)),
                }
            )

            if f_type == "limitation":
                limitations.append(f"{finding.get('claim')}: {finding.get('description')}")
            elif f_type == "knowledge_gap":
                knowledge_gaps.append(f"{finding.get('claim')}: {finding.get('description')}")

        supporting_ev = sorted(supporting_by_ref.values(), key=lambda e: int(e["ref_number"]))
        contradicting_ev = sorted(contradicting_by_ref.values(), key=lambda e: int(e["ref_number"]))

        for unresolved in synthesis.get("unresolved_questions") or []:
            if unresolved not in knowledge_gaps:
                knowledge_gaps.append(str(unresolved))

        narrative: _BriefNarrativeSchema | None = None
        if self._generation_client is not None:
            try:
                prompt = (
                    f"Project: {project_name}\n"
                    f"Research Question: {query}\n"
                    f"Validated Synthesis Answer:\n{executive_answer}\n\n"
                    f"Cross-Document Synthesis:\n{json.dumps(synthesis, indent=2)}\n\n"
                    f"Validated Key Findings:\n{json.dumps(key_findings, indent=2)}\n\n"
                    "Write concise, formal sections for a Research Brief strictly preserving [Source N] "
                    "references and never inventing facts outside the supplied findings."
                )
                gen_result = await self._generation_client.generate_structured(
                    operation="research_brief",
                    contents=prompt,
                    response_schema=_BriefNarrativeSchema,
                    temperature=0.1,
                )
                narrative = gen_result.parsed
            except GeminiGenerationError as exc:
                logger.warning(
                    "Brief narrative generation fell back (category=%s): %s",
                    exc.error_category,
                    type(exc).__name__,
                )
            except Exception as exc:
                logger.warning("Brief narrative generation fell back: %s", type(exc).__name__)

        references = sorted(ref_map.values(), key=lambda r: int(r["ref_number"]))
        themes = synthesis.get("repeated_themes") or []
        diffs = synthesis.get("terminology_differences") or []
        conflicts = synthesis.get("contradictions") or []
        fallback_comparison = (
            "Repeated themes: "
            + ("; ".join(themes) if themes else "None identified.")
            + "\nTerminology differences: "
            + ("; ".join(diffs) if diffs else "None identified.")
            + "\nContradictions: "
            + ("; ".join(conflicts) if conflicts else "None identified.")
        )

        return ResearchBrief(
            title=(narrative.title.strip() if narrative and narrative.title.strip() else f"Research Brief: {query[:90]}"),
            research_question=query,
            generated_at=datetime.now(timezone.utc).isoformat(),
            executive_summary=(
                narrative.executive_summary.strip()
                if narrative and narrative.executive_summary.strip()
                else executive_answer
            ),
            background_and_context=(
                narrative.background_and_context.strip()
                if narrative and narrative.background_and_context.strip()
                else f"Evidence review conducted across indexed documents in project '{project_name}'."
            ),
            key_findings=key_findings,
            cross_document_comparison=(
                narrative.cross_document_comparison.strip()
                if narrative and narrative.cross_document_comparison.strip()
                else fallback_comparison
            ),
            supporting_evidence=supporting_ev,
            contradicting_evidence=contradicting_ev,
            limitations=limitations or ["Evidence is bounded by the documents currently indexed in this project."],
            knowledge_gaps=knowledge_gaps or ["No explicit unresolved gaps recorded."],
            conclusion=(
                narrative.conclusion.strip()
                if narrative and narrative.conclusion.strip()
                else "Conclusions remain grounded in the cited evidence above; review noted knowledge gaps before final decisions."
            ),
            references=references,
        )


def render_report_markdown(brief: ResearchBrief) -> str:
    """Render a 12-section ResearchBrief as clean Markdown preserving citations."""
    lines: list[str] = [
        f"# {brief.title}",
        "",
        f"**Generated:** {brief.generated_at}",
        "",
        "## 1. Research Title",
        brief.title,
        "",
        "## 2. Research Question",
        brief.research_question,
        "",
        "## 3. Executive Summary",
        brief.executive_summary,
        "",
        "## 4. Background and Context",
        brief.background_and_context,
        "",
        "## 5. Key Findings",
    ]
    if brief.key_findings:
        for idx, f in enumerate(brief.key_findings, start=1):
            cites = f" {f['citations']}" if f.get("citations") else ""
            lines.append(
                f"- **{idx}. [{f['finding_type']} | confidence: {f['confidence']}] {f['claim']}**{cites}: "
                f"{f['description']} _(Explanation: {f['explanation']})_"
            )
    else:
        lines.append("- No structured findings recorded.")

    lines.extend(["", "## 6. Cross-Document Comparison", brief.cross_document_comparison, "", "## 7. Supporting Evidence"])
    if brief.supporting_evidence:
        for ev in brief.supporting_evidence:
            lines.append(f"- **[{ev['ref_number']}] {ev['location']}** — \"{ev['excerpt']}\"")
    else:
        lines.append("- No supporting evidence excerpts recorded.")

    lines.extend(["", "## 8. Contradicting Evidence"])
    if brief.contradicting_evidence:
        for ev in brief.contradicting_evidence:
            lines.append(f"- **[{ev['ref_number']}] {ev['location']}** — \"{ev['excerpt']}\"")
    else:
        lines.append("- No direct contradicting evidence identified.")

    lines.extend(["", "## 9. Limitations"])
    for item in brief.limitations:
        lines.append(f"- {item}")

    lines.extend(["", "## 10. Knowledge Gaps"])
    for item in brief.knowledge_gaps:
        lines.append(f"- {item}")

    lines.extend(["", "## 11. Conclusion", brief.conclusion, "", "## 12. References"])
    if brief.references:
        for ref in brief.references:
            lines.append(f"{ref['ref_number']}. {_format_location(ref)}")
    else:
        lines.append("No references recorded.")

    return "\n".join(lines).strip() + "\n"


def render_report_pdf(brief: ResearchBrief) -> bytes:
    """Render a monochrome print-ready PDF Research Brief using PyMuPDF Story."""
    esc = html.escape

    def ul(items: list[str]) -> str:
        return "<ul>" + "".join(f"<li>{esc(item)}</li>" for item in items) + "</ul>"

    findings_html = (
        "<ul>"
        + "".join(
            f"<li><strong>[{esc(str(f['finding_type']))} | confidence: {esc(str(f['confidence']))}] "
            f"{esc(str(f['claim']))}</strong> {esc(str(f.get('citations') or ''))}<br/>"
            f"{esc(str(f['description']))}<br/>"
            f"<span class='muted'>Explanation: {esc(str(f['explanation']))}</span></li>"
            for f in brief.key_findings
        )
        + "</ul>"
        if brief.key_findings
        else "<p>No structured findings recorded.</p>"
    )

    def ev_html(entries: list[dict[str, Any]], empty_msg: str) -> str:
        if not entries:
            return f"<p>{esc(empty_msg)}</p>"
        return (
            "<ul>"
            + "".join(
                f"<li><strong>[{ev['ref_number']}] {esc(str(ev['location']))}</strong><br/>"
                f"<span class='quote'>\"{esc(str(ev['excerpt']))}\"</span></li>"
                for ev in entries
            )
            + "</ul>"
        )

    refs_html = (
        "<ol>"
        + "".join(f"<li>{esc(_format_location(ref))}</li>" for ref in brief.references)
        + "</ol>"
        if brief.references
        else "<p>No references recorded.</p>"
    )

    body_html = f"""
    <html>
      <head>
        <style>
          body {{ font-family: sans-serif; font-size: 10pt; color: #111111; line-height: 1.45; }}
          h1 {{ font-size: 16pt; margin-bottom: 4pt; color: #080808; }}
          h2 {{ font-size: 11.5pt; margin-top: 12pt; margin-bottom: 4pt; border-bottom: 1pt solid #D4D4D8; padding-bottom: 2pt; color: #080808; }}
          p {{ margin: 4pt 0; }}
          ul, ol {{ margin: 4pt 0 8pt 16pt; padding: 0; }}
          li {{ margin-bottom: 4pt; }}
          .meta {{ font-size: 8.5pt; color: #52525B; margin-bottom: 10pt; }}
          .muted {{ font-size: 9pt; color: #52525B; }}
          .quote {{ font-size: 9pt; color: #27272A; }}
        </style>
      </head>
      <body>
        <h1>{esc(brief.title)}</h1>
        <div class="meta">Generated: {esc(brief.generated_at)}</div>

        <h2>1. Research Title</h2>
        <p>{esc(brief.title)}</p>

        <h2>2. Research Question</h2>
        <p>{esc(brief.research_question)}</p>

        <h2>3. Executive Summary</h2>
        <p>{esc(brief.executive_summary)}</p>

        <h2>4. Background and Context</h2>
        <p>{esc(brief.background_and_context)}</p>

        <h2>5. Key Findings</h2>
        {findings_html}

        <h2>6. Cross-Document Comparison</h2>
        <p>{esc(brief.cross_document_comparison)}</p>

        <h2>7. Supporting Evidence</h2>
        {ev_html(brief.supporting_evidence, "No supporting evidence excerpts recorded.")}

        <h2>8. Contradicting Evidence</h2>
        {ev_html(brief.contradicting_evidence, "No direct contradicting evidence identified.")}

        <h2>9. Limitations</h2>
        {ul(brief.limitations)}

        <h2>10. Knowledge Gaps</h2>
        {ul(brief.knowledge_gaps)}

        <h2>11. Conclusion</h2>
        <p>{esc(brief.conclusion)}</p>

        <h2>12. References</h2>
        {refs_html}
      </body>
    </html>
    """

    buf = io.BytesIO()
    writer = pymupdf.DocumentWriter(buf)
    story = pymupdf.Story(body_html)
    mediabox = pymupdf.paper_rect("letter")
    where = mediabox + (50, 50, -50, -50)

    more = True
    while more:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(dev, None)
        writer.end_page()
    writer.close()
    return buf.getvalue()
