from dataclasses import dataclass, field
import logging
import re

from pydantic import BaseModel, Field

from app.services.generation import GeminiGenerationClient, GeminiGenerationError

logger = logging.getLogger("document_copilot.planner")

_STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "between", "by", "can", "compare",
    "contrast", "could", "describe", "did", "do", "does", "explain", "for", "from",
    "how", "in", "into", "is", "it", "list", "may", "of", "on", "or", "our", "should",
    "show", "summarize", "tell", "than", "that", "the", "their", "them", "there",
    "these", "they", "this", "those", "to", "under", "was", "were", "what", "when",
    "where", "which", "who", "why", "will", "with", "would",
}


@dataclass(slots=True)
class SubQuery:
    question: str
    keywords: list[str] = field(default_factory=list)


@dataclass(slots=True)
class ResearchPlan:
    original_query: str
    intent: str
    concepts: list[str]
    subquestions: list[SubQuery]
    used_llm_decomposition: bool = False

    def to_dict(self) -> dict[str, object]:
        return {
            "original_query": self.original_query,
            "intent": self.intent,
            "concepts": self.concepts,
            "subquestions": [
                {"question": sq.question, "keywords": sq.keywords}
                for sq in self.subquestions
            ],
            "used_llm_decomposition": self.used_llm_decomposition,
        }


class _PlannerLLMOutput(BaseModel):
    intent: str = Field(
        description="One of: comparative, gap_analysis, synthesis, factual, exploratory"
    )
    concepts: list[str] = Field(default_factory=list)
    subquestions: list[str] = Field(default_factory=list)


def classify_intent(query: str) -> str:
    """Deterministically classify research query intent from phrasing."""
    q = query.lower()
    if any(w in q for w in ("contradict", "conflict", "differ", "disagree", "compare", "contrast", "versus", "vs")):
        return "comparative"
    if any(w in q for w in ("gap", "missing", "unknown", "unanswered", "limitation", "lack")):
        return "gap_analysis"
    if any(w in q for w in ("theme", "across", "synthesize", "synthesis", "overview", "summarize", "findings")):
        return "synthesis"
    if any(w in q for w in ("what is", "how many", "when", "who", "which", "define")):
        return "factual"
    return "exploratory"


def extract_keywords(text: str, max_keywords: int = 8) -> list[str]:
    """Extract deterministic normalized search keywords preserving domain tokens."""
    tokens = re.findall(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", text)
    seen: set[str] = set()
    keywords: list[str] = []
    for tok in tokens:
        norm = tok.lower().strip("._-")
        if len(norm) < 2 or norm in _STOP_WORDS or norm in seen:
            continue
        seen.add(norm)
        keywords.append(norm)
        if len(keywords) >= max_keywords:
            break
    return keywords


def deterministic_decompose(query: str) -> list[str]:
    """Split multi-part research questions deterministically without an LLM."""
    cleaned = " ".join(query.strip().split())
    if not cleaned:
        return []

    # First split on explicit question marks or semicolons.
    clauses = [c.strip(" ?;.") for c in re.split(r"[?;]+", cleaned) if c.strip(" ?;.")]

    # Further split long multi-clause conjunctions (" and ", " as well as ") if multiple clauses remain substantial.
    expanded: list[str] = []
    for clause in clauses:
        parts = [p.strip() for p in re.split(r"\s+(?:as well as|and also)\s+", clause, flags=re.IGNORECASE) if p.strip()]
        if len(parts) == 1 and len(clause) > 75:
            and_parts = [p.strip() for p in re.split(r",\s+and\s+|\s+and\s+(?=(?:what|how|why|which|where|when|identify|compare|list|explain)\b)", clause, flags=re.IGNORECASE) if p.strip()]
            parts = and_parts if len(and_parts) > 1 else parts
        expanded.extend(parts)

    deduped: list[str] = []
    seen: set[str] = set()
    for item in expanded:
        norm = item.lower()
        if norm not in seen and len(item) >= 4:
            seen.add(norm)
            deduped.append(item)

    if not deduped:
        return [cleaned]
    if len(deduped) > 1 and cleaned.lower() not in {d.lower() for d in deduped}:
        return [cleaned, *deduped[:3]]
    return deduped[:4]


class ResearchQueryPlanner:
    """Lightweight, deterministic-first research planner with optional Gemini decomposition."""

    def __init__(self, generation_client: GeminiGenerationClient | None = None) -> None:
        self._generation_client = generation_client

    async def plan(self, query: str) -> ResearchPlan:
        cleaned = " ".join(query.strip().split())
        intent = classify_intent(cleaned)
        concepts = extract_keywords(cleaned, max_keywords=10)
        det_questions = deterministic_decompose(cleaned)

        is_complex = (
            len(cleaned) >= 70
            or len(det_questions) > 1
            or intent in ("comparative", "gap_analysis", "synthesis")
        )

        if self._generation_client is not None and is_complex:
            try:
                prompt = (
                    "Decompose the research question into 2 to 4 focused retrieval subquestions "
                    "for searching a document collection. Keep subquestions concise and grounded "
                    "in the user's actual request without inventing external topics.\n\n"
                    f"Question: {cleaned}"
                )
                gen_result = await self._generation_client.generate_structured(
                    operation="query_planner",
                    contents=prompt,
                    response_schema=_PlannerLLMOutput,
                    temperature=0.0,
                )
                parsed: _PlannerLLMOutput = gen_result.parsed
                subqs: list[str] = []
                seen: set[str] = {cleaned.lower()}
                subqs.append(cleaned)
                for item in parsed.subquestions:
                    q_text = " ".join(item.strip().split())
                    if q_text and q_text.lower() not in seen:
                        seen.add(q_text.lower())
                        subqs.append(q_text)
                    if len(subqs) >= 4:
                        break

                merged_concepts = list(
                    dict.fromkeys([*concepts, *[c.lower().strip() for c in parsed.concepts if c.strip()]])
                )[:10]
                allowed_intents = {"comparative", "gap_analysis", "synthesis", "factual", "exploratory"}
                resolved_intent = parsed.intent if parsed.intent in allowed_intents else intent

                return ResearchPlan(
                    original_query=cleaned,
                    intent=resolved_intent,
                    concepts=merged_concepts,
                    subquestions=[
                        SubQuery(question=q, keywords=extract_keywords(q, max_keywords=6))
                        for q in subqs
                    ],
                    used_llm_decomposition=True,
                )
            except GeminiGenerationError as exc:
                logger.warning(
                    "Planner LLM decomposition fell back to deterministic mode (category=%s): %s",
                    exc.error_category,
                    type(exc).__name__,
                )
            except Exception as exc:
                logger.warning("Planner LLM decomposition fell back to deterministic mode: %s", type(exc).__name__)

        return ResearchPlan(
            original_query=cleaned,
            intent=intent,
            concepts=concepts,
            subquestions=[
                SubQuery(question=q, keywords=extract_keywords(q, max_keywords=6))
                for q in det_questions
            ],
            used_llm_decomposition=False,
        )
