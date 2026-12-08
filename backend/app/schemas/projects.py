from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.schemas.conversations import ConversationResponse
from app.schemas.documents import DocumentResponse


class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Project name cannot be empty.")
        return cleaned

    @field_validator("description")
    @classmethod
    def strip_description(cls, value: str) -> str:
        return value.strip()


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Project name cannot be empty.")
        return cleaned


class ProjectResponse(BaseModel):
    id: UUID
    name: str
    description: str
    document_count: int = 0
    run_count: int = 0
    saved_finding_count: int = 0
    note_count: int = 0
    created_at: datetime
    updated_at: datetime


class ProjectListResponse(BaseModel):
    projects: list[ProjectResponse]


class ProjectDeleteResponse(BaseModel):
    deleted: bool
    id: UUID


class ProjectDocumentAttachRequest(BaseModel):
    document_ids: list[UUID] = Field(min_length=1, max_length=100)


class ProjectDocumentListResponse(BaseModel):
    project_id: UUID
    documents: list[DocumentResponse]


class ProjectDocumentDetachResponse(BaseModel):
    removed: bool
    project_id: UUID
    document_id: UUID


class ProjectDetailResponse(BaseModel):
    project: ProjectResponse
    documents: list[DocumentResponse]
    conversations: list[ConversationResponse]
