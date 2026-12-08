from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class FindingEvidenceResponse(BaseModel):
    id: UUID
    finding_id: UUID
    chunk_id: UUID
    document_id: UUID
    document_name: str
    chunk_index: int
    page_number: int | None = None
    section_title: str | None = None
    excerpt: str
    relationship: Literal["supporting", "contradicting", "contextual"]
    relevance_score: float


class ResearchFindingResponse(BaseModel):
    id: UUID
    run_id: UUID
    project_id: UUID
    claim: str
    description: str
    finding_type: Literal["supporting", "contradicting", "common_theme", "limitation", "knowledge_gap"]
    confidence: Literal["high", "medium", "low", "insufficient"]
    explanation: str
    is_saved: bool
    created_at: datetime
    evidence: list[FindingEvidenceResponse] = Field(default_factory=list)


class FindingListResponse(BaseModel):
    findings: list[ResearchFindingResponse]


class FindingUpdateRequest(BaseModel):
    is_saved: bool


class ResearchExecuteRequest(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    document_ids: list[UUID] | None = Field(default=None, max_length=100)
    conversation_id: UUID | None = None
    max_chunks: int = Field(default=12, ge=2, le=24)

    @field_validator("query")
    @classmethod
    def strip_query(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Research query cannot be empty.")
        return cleaned


class ResearchRunResponse(BaseModel):
    id: UUID
    project_id: UUID
    conversation_id: UUID | None = None
    query: str
    status: Literal["pending", "running", "completed", "failed"]
    result: dict[str, Any] = Field(default_factory=dict)
    model_name: str
    retrieval_metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime
    findings: list[ResearchFindingResponse] = Field(default_factory=list)


class ResearchRunListResponse(BaseModel):
    runs: list[ResearchRunResponse]


class ResearchReportResponse(BaseModel):
    run_id: UUID
    project_id: UUID
    report: dict[str, Any]
