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


class DocumentChunkContextItem(BaseModel):
    id: UUID
    chunk_index: int
    page_number: int | None
    section_title: str | None
    content: str
    token_estimate: int


class DocumentChunkContextResponse(BaseModel):
    document_id: UUID
    filename: str
    file_type: Literal["pdf", "docx", "txt"]
    page_count: int | None
    total_chunks: int
    chunks: list[DocumentChunkContextItem]
