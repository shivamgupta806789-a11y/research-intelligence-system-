import asyncio
import logging
import math
import re
import time
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

logger = logging.getLogger("document_copilot.embeddings")

_RETRY_IN_RE = re.compile(r"retry in (\d+(?:\.\d+)?)s", re.IGNORECASE)
_DELAY_SECONDS_RE = re.compile(r"^(\d+(?:\.\d+)?)s$")


class EmbeddingError(RuntimeError):
    """Raised when Gemini embedding generation fails or returns unexpected dimensions."""

    def __init__(self, message: str, status_code: int = 502, error_status: str | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_status = error_status


def l2_normalize(vector: list[float]) -> list[float]:
    """Normalize an embedding vector to unit L2 length."""
    norm = math.sqrt(sum(v * v for v in vector))
    if norm == 0.0:
        return vector
    return [v / norm for v in vector]


def parse_api_error_metadata(exc: genai_errors.APIError) -> dict[str, Any]:
    """Extract structured status, quota ID, and retry delay from a Gemini APIError without exposing secrets."""
    code = int(getattr(exc, "code", None) or 502)
    status = getattr(exc, "status", None) or "UNKNOWN"
    message = (getattr(exc, "message", None) or "").strip()
    details = getattr(exc, "details", None)

    retry_delay_seconds: float | None = None
    quota_ids: list[str] = []

    if isinstance(details, dict):
        error_obj = details.get("error", details)
        detail_items = error_obj.get("details", []) if isinstance(error_obj, dict) else []
        if isinstance(detail_items, list):
            for item in detail_items:
                if not isinstance(item, dict):
                    continue
                type_name = str(item.get("@type", ""))
                if type_name.endswith("RetryInfo") and isinstance(item.get("retryDelay"), str):
                    m = _DELAY_SECONDS_RE.match(item["retryDelay"].strip())
                    if m:
                        retry_delay_seconds = float(m.group(1))
                elif type_name.endswith("QuotaFailure"):
                    for violation in item.get("violations", []) or []:
                        if isinstance(violation, dict) and violation.get("quotaId"):
                            quota_ids.append(str(violation["quotaId"]))

    if retry_delay_seconds is None and message:
        msg_match = _RETRY_IN_RE.search(message)
        if msg_match:
            retry_delay_seconds = float(msg_match.group(1))

    is_daily_quota = any("perday" in qid.lower() for qid in quota_ids)
    first_line = message.splitlines()[0].strip() if message else f"HTTP {code} ({status})"

    return {
        "code": code,
        "status": status,
        "retry_delay_seconds": retry_delay_seconds,
        "quota_ids": quota_ids,
        "is_daily_quota": is_daily_quota,
        "summary": first_line[:240],
    }


class GeminiEmbeddingService:
    """Generates 768-dim Gemini embeddings with identical configuration for documents and queries."""

    DEFAULT_BATCH_SIZE = 50
    MAX_RETRIES = 4
    MAX_RETRY_WAIT_SECONDS = 65.0

    def __init__(self, api_key: str, model: str = "gemini-embedding-001", dimensions: int = 768) -> None:
        self._model = model
        self._dimensions = dimensions
        self._client = genai.Client(api_key=api_key)
        # Identical embedding configuration used for both document chunks and user queries.
        self._config = types.EmbedContentConfig(output_dimensionality=dimensions)

    async def _embed_batch(self, texts: list[str], batch_label: str = "1/1") -> list[list[float]]:
        if not texts:
            return []

        started = time.perf_counter()
        response = None

        for attempt in range(self.MAX_RETRIES + 1):
            try:
                response = await self._client.aio.models.embed_content(
                    model=self._model,
                    contents=texts,
                    config=self._config,
                )
                break
            except genai_errors.APIError as exc:
                meta = parse_api_error_metadata(exc)
                code = int(meta["code"])
                is_transient = code in (429, 500, 503, 504) and not meta["is_daily_quota"]

                if is_transient and attempt < self.MAX_RETRIES:
                    base_wait = (
                        float(meta["retry_delay_seconds"]) + 1.0
                        if meta["retry_delay_seconds"] is not None
                        else float(2 ** (attempt + 1))
                    )
                    wait_seconds = min(max(base_wait, 1.0), self.MAX_RETRY_WAIT_SECONDS)
                    logger.warning(
                        "Gemini embedding transient error (model=%s batch=%s size=%d code=%d status=%s quota=%s); "
                        "retrying in %.1fs (attempt %d/%d)",
                        self._model,
                        batch_label,
                        len(texts),
                        code,
                        meta["status"],
                        ",".join(meta["quota_ids"]) or "none",
                        wait_seconds,
                        attempt + 1,
                        self.MAX_RETRIES,
                    )
                    await asyncio.sleep(wait_seconds)
                    continue

                logger.error(
                    "Gemini embedding request failed (model=%s batch=%s size=%d code=%d status=%s quota=%s summary=%s)",
                    self._model,
                    batch_label,
                    len(texts),
                    code,
                    meta["status"],
                    ",".join(meta["quota_ids"]) or "none",
                    meta["summary"],
                )
                http_status = code if code in (400, 401, 403, 404, 429) else 502
                detail = (
                    f"Gemini embedding quota exceeded ({meta['status']}). {meta['summary']}"
                    if code == 429
                    else f"Gemini embedding API error ({code} {meta['status']}): {meta['summary']}"
                )
                raise EmbeddingError(detail, status_code=http_status, error_status=str(meta["status"])) from exc
            except Exception as exc:
                logger.error(
                    "Unexpected embedding failure (model=%s batch=%s size=%d exc=%s)",
                    self._model,
                    batch_label,
                    len(texts),
                    type(exc).__name__,
                )
                raise EmbeddingError(
                    f"Unexpected error calling Gemini embedding service ({type(exc).__name__}).",
                    status_code=502,
                ) from exc

        embeddings = getattr(response, "embeddings", None) or []
        if len(embeddings) != len(texts):
            raise EmbeddingError(
                f"Embedding count mismatch: expected {len(texts)}, got {len(embeddings)}",
                status_code=502,
            )

        vectors: list[list[float]] = []
        for item in embeddings:
            values = list(item.values or [])
            if len(values) != self._dimensions:
                raise EmbeddingError(
                    f"Embedding dimension mismatch: expected {self._dimensions}, got {len(values)}",
                    status_code=502,
                )
            vectors.append(l2_normalize(values))

        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        logger.info(
            "Generated %d embeddings (%d dims, batch=%s) in %.2f ms",
            len(vectors),
            self._dimensions,
            batch_label,
            elapsed_ms,
        )
        return vectors

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """Generate normalized embeddings for document chunks in rate-limit-safe batches."""
        if not texts:
            return []
        total_batches = math.ceil(len(texts) / self.DEFAULT_BATCH_SIZE)
        results: list[list[float]] = []
        for idx, start in enumerate(range(0, len(texts), self.DEFAULT_BATCH_SIZE), start=1):
            batch = texts[start : start + self.DEFAULT_BATCH_SIZE]
            results.extend(await self._embed_batch(batch, batch_label=f"{idx}/{total_batches}"))
        return results

    async def embed_query(self, query: str) -> list[float]:
        """Generate a normalized embedding for a search query using identical config."""
        vectors = await self._embed_batch([query], batch_label="query")
        return vectors[0]
