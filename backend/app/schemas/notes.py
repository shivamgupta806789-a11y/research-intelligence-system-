from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class NoteCreateRequest(BaseModel):
    title: str = Field(default="Research Note", min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=20000)

    @field_validator("title", "content")
    @classmethod
    def strip_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty.")
        return cleaned


class NoteUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    content: str | None = Field(default=None, min_length=1, max_length=20000)

    @field_validator("title", "content")
    @classmethod
    def strip_optional_non_empty(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty.")
        return cleaned


class NoteResponse(BaseModel):
    id: UUID
    project_id: UUID
    title: str
    content: str
    created_at: datetime
    updated_at: datetime


class NoteListResponse(BaseModel):
    notes: list[NoteResponse]


class NoteDeleteResponse(BaseModel):
    deleted: bool
    id: UUID
