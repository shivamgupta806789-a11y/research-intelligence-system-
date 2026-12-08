import asyncio
from dataclasses import dataclass, field
import json
import logging
import random
import time
from typing import Any, TypeVar

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import BaseModel

from app.services.embeddings import parse_api_error_metadata

logger = logging.getLogger("document_copilot.generation")

TModel = TypeVar("TModel", bound=BaseModel)


class GeminiGenerationError(RuntimeError):
    """Raised when Gemini generation fails permanently or exhausts primary + fallback models."""

    def __init__(
        self,
        message: str,
        status_code: int = 502,
        error_category: str = "generation_error",
        attempts: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_category = error_category
        self.attempts = attempts or []


@dataclass(slots=True)
class GenerationResult:
    text: str
    model_used: str
    used_fallback: bool
    retry_count: int
    latency_ms: float
    attempts: list[dict[str, Any]] = field(default_factory=list)


@dataclass(slots=True)
class StructuredGenerationResult:
    parsed: Any
    model_used: str
    used_fallback: bool
    retry_count: int
    latency_ms: float
    attempts: list[dict[str, Any]] = field(default_factory=list)


@dataclass(slots=True)
class ErrorClassification:
    category: str
    http_status: int
    retryable: bool
    allows_fallback: bool
    retry_delay_seconds: float | None
    summary: str


def classify_gemini_exception(exc: Exception) -> ErrorClassification:
    """Classify Google GenAI exceptions into transient vs permanent errors without exposing secrets."""
    if isinstance(exc, genai_errors.APIError):
        meta = parse_api_error_metadata(exc)
        code = int(meta["code"])
        status_label = str(meta["status"])
        summary = str(meta["summary"])
        retry_delay = meta["retry_delay_seconds"]
        is_daily_quota = bool(meta["is_daily_quota"])

        if code in (401, 403):
            return ErrorClassification(
                category="authentication_error",
                http_status=code,
                retryable=False,
                allows_fallback=False,
                retry_delay_seconds=None,
                summary=summary,
            )
        if code in (400, 422):
            return ErrorClassification(
                category="invalid_request",
                http_status=code,
                retryable=False,
                allows_fallback=False,
                retry_delay_seconds=None,
                summary=summary,
            )
        if code == 404:
            return ErrorClassification(
                category="model_not_found",
                http_status=404,
                retryable=False,
                allows_fallback=False,
                retry_delay_seconds=None,
                summary=summary,
            )
        if code == 429:
            if is_daily_quota:
                return ErrorClassification(
                    category="daily_quota_exhausted",
                    http_status=429,
                    retryable=False,
                    allows_fallback=True,
                    retry_delay_seconds=None,
                    summary=summary,
                )
            return ErrorClassification(
                category="rate_limited",
                http_status=429,
                retryable=True,
                allows_fallback=True,
                retry_delay_seconds=retry_delay,
                summary=summary,
            )
        if code in (503, 504):
            return ErrorClassification(
                category="upstream_unavailable",
                http_status=503,
                retryable=True,
                allows_fallback=True,
                retry_delay_seconds=retry_delay,
                summary=summary,
            )
        if code in (500, 502):
            return ErrorClassification(
                category="upstream_server_error",
                http_status=502,
                retryable=True,
                allows_fallback=True,
                retry_delay_seconds=retry_delay,
                summary=summary,
            )

        return ErrorClassification(
            category=f"api_error_{status_label.lower()}",
            http_status=code if 400 <= code < 500 else 502,
            retryable=False,
            allows_fallback=False,
            retry_delay_seconds=None,
            summary=summary,
        )

    if isinstance(exc, (TimeoutError, ConnectionError, OSError)):
        return ErrorClassification(
            category="network_timeout",
            http_status=503,
            retryable=True,
            allows_fallback=True,
            retry_delay_seconds=None,
            summary=f"Network error ({type(exc).__name__})",
        )

    return ErrorClassification(
        category=f"unexpected_{type(exc).__name__.lower()}",
        http_status=502,
        retryable=False,
        allows_fallback=False,
        retry_delay_seconds=None,
        summary=f"Unexpected generation failure ({type(exc).__name__})",
    )


class GeminiGenerationClient:
    """Resilient Gemini generation client supporting bounded exponential backoff and model fallback."""

    def __init__(
        self,
        api_key: str,
        primary_model: str,
        fallback_model: str | None = None,
        max_retries: int = 3,
        retry_base_seconds: float = 1.0,
        retry_max_seconds: float = 12.0,
        client: Any | None = None,
    ) -> None:
        self.primary_model = primary_model.strip()
        resolved_fallback = (fallback_model or "").strip() or None
        self.fallback_model = (
            resolved_fallback if resolved_fallback and resolved_fallback != self.primary_model else None
        )
        self.max_retries = max(0, max_retries)
        self.retry_base_seconds = max(0.0, retry_base_seconds)
        self.retry_max_seconds = max(0.0, retry_max_seconds)
        self._client = client if client is not None else genai.Client(api_key=api_key)

    def _compute_backoff_seconds(self, attempt: int, hint: float | None) -> float:
        if self.retry_base_seconds <= 0.0:
            return 0.0
        exp = self.retry_base_seconds * (2**attempt)
        jitter = random.uniform(0.0, 0.25 * self.retry_base_seconds)
        candidate = exp + jitter
        if hint is not None:
            candidate = max(candidate, hint + 0.5)
        return min(candidate, self.retry_max_seconds)

    async def _invoke_model_with_retries(
        self,
        *,
        model: str,
        operation: str,
        contents: Any,
        config: types.GenerateContentConfig | None,
        max_retries_override: int | None = None,
    ) -> tuple[str, int, float, list[dict[str, Any]]]:
        """Attempt generation on a single model with bounded exponential backoff retries."""
        retries_allowed = self.max_retries if max_retries_override is None else max(0, max_retries_override)
        attempts: list[dict[str, Any]] = []
        started = time.perf_counter()

        for attempt in range(retries_allowed + 1):
            attempt_start = time.perf_counter()
            try:
                response = await self._client.aio.models.generate_content(
                    model=model,
                    contents=contents,
                    config=config,
                )
                text = (getattr(response, "text", None) or "").strip()
                attempt_ms = round((time.perf_counter() - attempt_start) * 1000, 2)
                if not text:
                    attempts.append(
                        {
                            "model": model,
                            "attempt": attempt + 1,
                            "status": "failed",
                            "error_category": "empty_response",
                            "latency_ms": attempt_ms,
                        }
                    )
                    if attempt < retries_allowed:
                        wait_s = self._compute_backoff_seconds(attempt, None)
                        logger.warning(
                            "Gemini generation empty response (op=%s model=%s retry=%d/%d wait=%.2fs)",
                            operation,
                            model,
                            attempt + 1,
                            retries_allowed,
                            wait_s,
                        )
                        if wait_s > 0:
                            await asyncio.sleep(wait_s)
                        continue
                    raise GeminiGenerationError(
                        f"Model '{model}' returned an empty response.",
                        status_code=502,
                        error_category="empty_response",
                        attempts=attempts,
                    )

                total_ms = round((time.perf_counter() - started) * 1000, 2)
                attempts.append(
                    {
                        "model": model,
                        "attempt": attempt + 1,
                        "status": "ok",
                        "error_category": None,
                        "latency_ms": attempt_ms,
                    }
                )
                return text, attempt, total_ms, attempts
            except GeminiGenerationError:
                raise
            except Exception as exc:
                attempt_ms = round((time.perf_counter() - attempt_start) * 1000, 2)
                classified = classify_gemini_exception(exc)
                attempts.append(
                    {
                        "model": model,
                        "attempt": attempt + 1,
                        "status": "failed",
                        "error_category": classified.category,
                        "http_status": classified.http_status,
                        "latency_ms": attempt_ms,
                        "summary": classified.summary,
                    }
                )

                if classified.retryable and attempt < retries_allowed:
                    wait_s = self._compute_backoff_seconds(attempt, classified.retry_delay_seconds)
                    logger.warning(
                        "Gemini transient generation failure (op=%s model=%s category=%s http=%d retry=%d/%d wait=%.2fs)",
                        operation,
                        model,
                        classified.category,
                        classified.http_status,
                        attempt + 1,
                        retries_allowed,
                        wait_s,
                    )
                    if wait_s > 0:
                        await asyncio.sleep(wait_s)
                    continue

                logger.error(
                    "Gemini model attempt exhausted (op=%s model=%s category=%s http=%d retries=%d latency_ms=%.2f)",
                    operation,
                    model,
                    classified.category,
                    classified.http_status,
                    attempt,
                    round((time.perf_counter() - started) * 1000, 2),
                )
                raise GeminiGenerationError(
                    f"Model '{model}' failed ({classified.category}, HTTP {classified.http_status}): {classified.summary}",
                    status_code=classified.http_status,
                    error_category=classified.category,
                    attempts=attempts,
                ) from exc

        raise GeminiGenerationError("Generation failed unexpectedly.", status_code=502, attempts=attempts)

    async def generate_text(
        self,
        *,
        operation: str,
        contents: Any,
        config: types.GenerateContentConfig | None = None,
        max_retries_override: int | None = None,
    ) -> GenerationResult:
        """Generate text with primary model retries and transient-error fallback."""
        started = time.perf_counter()
        all_attempts: list[dict[str, Any]] = []
        total_retries = 0

        try:
            text, retries, _model_ms, attempts = await self._invoke_model_with_retries(
                model=self.primary_model,
                operation=operation,
                contents=contents,
                config=config,
                max_retries_override=max_retries_override,
            )
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            logger.info(
                "Gemini generation succeeded (op=%s model=%s fallback=false retries=%d latency_ms=%.2f)",
                operation,
                self.primary_model,
                retries,
                elapsed_ms,
            )
            return GenerationResult(
                text=text,
                model_used=self.primary_model,
                used_fallback=False,
                retry_count=retries,
                latency_ms=elapsed_ms,
                attempts=attempts,
            )
        except GeminiGenerationError as primary_err:
            all_attempts.extend(primary_err.attempts)
            total_retries += max(0, len(primary_err.attempts) - 1)

            should_try_fallback = (
                self.fallback_model is not None
                and primary_err.error_category
                in (
                    "upstream_unavailable",
                    "upstream_server_error",
                    "rate_limited",
                    "daily_quota_exhausted",
                    "network_timeout",
                    "empty_response",
                )
            )
            if not should_try_fallback or self.fallback_model is None:
                raise

            logger.warning(
                "Falling back from primary model to fallback model (op=%s primary=%s fallback=%s reason=%s)",
                operation,
                self.primary_model,
                self.fallback_model,
                primary_err.error_category,
            )

            try:
                text, fb_retries, _fb_ms, fb_attempts = await self._invoke_model_with_retries(
                    model=self.fallback_model,
                    operation=operation,
                    contents=contents,
                    config=config,
                    max_retries_override=max_retries_override,
                )
                all_attempts.extend(fb_attempts)
                total_retries += fb_retries
                elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
                logger.info(
                    "Gemini fallback generation succeeded (op=%s model=%s fallback=true retries=%d latency_ms=%.2f)",
                    operation,
                    self.fallback_model,
                    total_retries,
                    elapsed_ms,
                )
                return GenerationResult(
                    text=text,
                    model_used=self.fallback_model,
                    used_fallback=True,
                    retry_count=total_retries,
                    latency_ms=elapsed_ms,
                    attempts=all_attempts,
                )
            except GeminiGenerationError as fallback_err:
                all_attempts.extend(fallback_err.attempts)
                elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
                logger.error(
                    "Both primary and fallback Gemini models failed (op=%s primary=%s fallback=%s primary_err=%s fallback_err=%s latency_ms=%.2f)",
                    operation,
                    self.primary_model,
                    self.fallback_model,
                    primary_err.error_category,
                    fallback_err.error_category,
                    elapsed_ms,
                )
                raise GeminiGenerationError(
                    (
                        f"Gemini generation unavailable on primary ({self.primary_model}) and "
                        f"fallback ({self.fallback_model}): {fallback_err.args[0]}"
                    ),
                    status_code=fallback_err.status_code,
                    error_category=fallback_err.error_category,
                    attempts=all_attempts,
                ) from fallback_err

    async def generate_structured(
        self,
        *,
        operation: str,
        contents: Any,
        response_schema: type[TModel],
        system_instruction: str | None = None,
        temperature: float = 0.1,
    ) -> StructuredGenerationResult:
        """Generate structured JSON conforming to a Pydantic model with primary + fallback support."""
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
            response_mime_type="application/json",
            response_schema=response_schema,
        )
        res = await self.generate_text(
            operation=operation,
            contents=contents,
            config=config,
        )
        try:
            parsed = response_schema.model_validate(json.loads(res.text))
        except Exception as exc:
            logger.error(
                "Malformed JSON returned from Gemini structured generation (op=%s model=%s exc=%s)",
                operation,
                res.model_used,
                type(exc).__name__,
            )
            raise GeminiGenerationError(
                f"Model '{res.model_used}' returned malformed JSON output.",
                status_code=502,
                error_category="invalid_json_output",
                attempts=res.attempts,
            ) from exc

        return StructuredGenerationResult(
            parsed=parsed,
            model_used=res.model_used,
            used_fallback=res.used_fallback,
            retry_count=res.retry_count,
            latency_ms=res.latency_ms,
            attempts=res.attempts,
        )

    async def probe_model(self, model: str, max_retries: int = 1) -> dict[str, Any]:
        """Run a lightweight generation health check against a single configured model."""
        started = time.perf_counter()
        try:
            text, retries, _model_ms, _attempts = await self._invoke_model_with_retries(
                model=model,
                operation="health_probe",
                contents="Reply with OK",
                config=types.GenerateContentConfig(temperature=0.0),
                max_retries_override=max_retries,
            )
            return {
                "model": model,
                "available": True,
                "latency_ms": round((time.perf_counter() - started) * 1000, 2),
                "retry_count": retries,
                "error_category": None,
                "detail": f"OK ({len(text)} chars)",
            }
        except GeminiGenerationError as exc:
            return {
                "model": model,
                "available": False,
                "latency_ms": round((time.perf_counter() - started) * 1000, 2),
                "retry_count": max(0, len(exc.attempts) - 1),
                "error_category": exc.error_category,
                "detail": str(exc),
            }
