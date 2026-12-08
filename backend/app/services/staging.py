from pathlib import Path
from uuid import UUID

from app.config import BACKEND_ROOT

STAGING_DIR = BACKEND_ROOT / ".upload_staging"


def _staged_path(document_id: UUID) -> Path:
    return STAGING_DIR / f"{document_id}.bin"


def save_staged_file(document_id: UUID, content: bytes) -> Path:
    """Persist validated upload bytes temporarily so failed indexing jobs can be safely retried."""
    STAGING_DIR.mkdir(parents=True, exist_ok=True)
    path = _staged_path(document_id)
    path.write_bytes(content)
    return path


def has_staged_file(document_id: UUID) -> bool:
    """Return True when staged upload bytes exist for a safe server-side retry."""
    return _staged_path(document_id).is_file()


def load_staged_file(document_id: UUID) -> bytes | None:
    """Return staged bytes for a document if available, else None."""
    path = _staged_path(document_id)
    if not path.is_file():
        return None
    return path.read_bytes()


def remove_staged_file(document_id: UUID) -> None:
    """Remove staged upload bytes after successful indexing or document deletion."""
    path = _staged_path(document_id)
    if path.exists():
        path.unlink(missing_ok=True)
