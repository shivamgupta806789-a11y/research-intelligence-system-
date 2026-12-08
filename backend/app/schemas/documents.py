from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class DocumentResponse(BaseModel):
    id: UUID
    filename: str
    file_type: Literal["pdf", "docx", "txt"]
    file_size_bytes: int
    page_count: int | None
    chunk_count: int
    status: Literal["processing", "ready", "failed"]
    error_message: str | None
    retryable: bool = False
    project_ids: list[UUID] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class DocumentListResponse(BaseModel):
    documents: list[DocumentResponse]


class DocumentDeleteResponse(BaseModel):
    deleted: bool
    id: UUID
    removed_chunks: int
