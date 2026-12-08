from uuid import uuid4

from google.genai import errors as genai_errors
from pydantic import SecretStr, ValidationError
import pytest

from app.config import Settings
from app.schemas.conversations import ConversationCreateRequest, SendMessageRequest
from app.services.embeddings import l2_normalize, parse_api_error_metadata
from app.services.rag import (
    RetrievedChunk,
    build_citations,
    build_context_prompt,
    format_source_label,
)


def test_settings_masks_secrets_and_validates_bounds() -> None:
    settings = Settings(
        database_url=SecretStr("postgresql://user:supersecret@localhost:5432/postgres"),
        gemini_api_key=SecretStr("AIzaSuperSecretKey"),
        cors_origins="http://localhost:5173, https://example.com ",
    )
    rendered = repr(settings)
    assert "supersecret" not in rendered
    assert "AIzaSuperSecretKey" not in rendered
    assert settings.cors_origins_list == ["http://localhost:5173", "https://example.com"]

    with pytest.raises(ValidationError):
        Settings(chunk_size_chars=500, chunk_overlap_chars=500)


def test_request_schemas_reject_blank_content() -> None:
    with pytest.raises(ValidationError):
        SendMessageRequest(content="   \n\t  ")

    req = SendMessageRequest(content="  What is the retention policy?  ")
    assert req.content == "What is the retention policy?"

    conv = ConversationCreateRequest(title="   ")
    assert conv.title is None


def test_l2_normalize_produces_unit_vector() -> None:
    vec = l2_normalize([3.0, 4.0])
    assert pytest.approx(vec[0], rel=1e-6) == 0.6
    assert pytest.approx(vec[1], rel=1e-6) == 0.8
    assert l2_normalize([0.0, 0.0]) == [0.0, 0.0]


def test_citations_and_source_labels_respect_provenance() -> None:
    pdf_chunk = RetrievedChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_name="handbook.pdf",
        chunk_index=0,
        page_number=4,
        section_title=None,
        content="Employees receive 20 days of paid leave annually.",
        similarity=0.91234,
    )
    docx_chunk = RetrievedChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_name="architecture.docx",
        chunk_index=1,
        page_number=None,
        section_title="Database Design",
        content="Embeddings are stored in pgvector with HNSW cosine indexing.",
        similarity=0.87654,
    )
    txt_chunk = RetrievedChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_name="notes.txt",
        chunk_index=0,
        page_number=None,
        section_title=None,
        content="Deployment uses FastAPI and Uvicorn.",
        similarity=0.81,
    )

    assert format_source_label(1, pdf_chunk) == "Source 1 | handbook.pdf | p. 4"
    assert format_source_label(2, docx_chunk) == "Source 2 | architecture.docx | Section: Database Design"
    assert format_source_label(3, txt_chunk) == "Source 3 | notes.txt"

    prompt = build_context_prompt("How is data indexed?", [pdf_chunk, docx_chunk])
    assert "[Source 1 | handbook.pdf | p. 4]" in prompt
    assert "[Source 2 | architecture.docx | Section: Database Design]" in prompt

    citations = build_citations([pdf_chunk, docx_chunk])
    assert citations[0]["page_number"] == 4
    assert citations[0]["section_title"] is None
    assert citations[1]["page_number"] is None
    assert citations[1]["section_title"] == "Database Design"


def test_parse_api_error_metadata_extracts_retry_delay_and_quota() -> None:
    payload = {
        "error": {
            "code": 429,
            "message": "You exceeded your current quota.\nPlease retry in 14.5s.",
            "status": "RESOURCE_EXHAUSTED",
            "details": [
                {
                    "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                    "violations": [
                        {"quotaId": "EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier"}
                    ],
                },
                {
                    "@type": "type.googleapis.com/google.rpc.RetryInfo",
                    "retryDelay": "15s",
                },
            ],
        }
    }
    err = genai_errors.ClientError(429, payload)
    meta = parse_api_error_metadata(err)
    assert meta["code"] == 429
    assert meta["status"] == "RESOURCE_EXHAUSTED"
    assert meta["retry_delay_seconds"] == 15.0
    assert meta["is_daily_quota"] is False
    assert "EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier" in meta["quota_ids"]
