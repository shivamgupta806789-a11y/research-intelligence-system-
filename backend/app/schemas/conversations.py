from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class Citation(BaseModel):
    source_index: int
    document_id: UUID
    document_name: str
    chunk_id: UUID
    chunk_index: int
    page_number: int | None = None
    section_title: str | None = None
    similarity: float
    excerpt: str


class ConversationCreateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    project_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ConversationResponse(BaseModel):
    id: UUID
    project_id: UUID | None = None
    title: str
    created_at: datetime
    updated_at: datetime


class ConversationListResponse(BaseModel):
    conversations: list[ConversationResponse]


class MessageResponse(BaseModel):
    id: UUID
    conversation_id: UUID
    role: Literal["user", "assistant"]
    content: str
    citations: list[Citation] = Field(default_factory=list)
    created_at: datetime


class ConversationDetailResponse(BaseModel):
    conversation: ConversationResponse
    messages: list[MessageResponse]


class ConversationDeleteResponse(BaseModel):
    deleted: bool
    id: UUID


class SendMessageRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    document_ids: list[UUID] | None = Field(default=None, max_length=50)

    @field_validator("content")
    @classmethod
    def validate_non_empty_content(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Message content cannot be empty.")
        return stripped


class SendMessageResponse(BaseModel):
    conversation: ConversationResponse
    user_message: MessageResponse
    assistant_message: MessageResponse
