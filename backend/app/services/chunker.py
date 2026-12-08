from dataclasses import dataclass
import re
from typing import Any

from app.services.extractor import ExtractedDocument, ExtractedSegment


@dataclass(slots=True)
class DocumentChunkData:
    """A single chunk ready for embedding and relational/vector persistence."""

    chunk_index: int
    page_number: int | None
    section_title: str | None
    content: str
    token_estimate: int
    metadata: dict[str, Any]


def _estimate_tokens(text: str) -> int:
    # Rough deterministic estimate (~4 chars/token) for metadata tracking.
    return max(1, (len(text) + 3) // 4)


def _split_large_unit(unit: str, max_chars: int) -> list[str]:
    """Recursively split a unit larger than max_chars at natural boundaries."""
    if len(unit) <= max_chars:
        return [unit]

    # Try sentence boundaries, then lines, then words.
    for pattern in (r"(?<=[.!?])\s+", r"\n", r"\s+"):
        parts = [p.strip() for p in re.split(pattern, unit) if p.strip()]
        if len(parts) > 1:
            packed: list[str] = []
            current = ""
            for part in parts:
                if len(part) > max_chars:
                    if current:
                        packed.append(current)
                        current = ""
                    if pattern == r"\s+":
                        # Hard-wrap an unbroken token (e.g., long URL/hash).
                        for i in range(0, len(part), max_chars):
                            packed.append(part[i : i + max_chars])
                    else:
                        packed.extend(_split_large_unit(part, max_chars))
                    continue

                candidate = f"{current} {part}".strip() if current else part
                if len(candidate) <= max_chars:
                    current = candidate
                else:
                    if current:
                        packed.append(current)
                    current = part
            if current:
                packed.append(current)
            return packed

    return [unit[i : i + max_chars] for i in range(0, len(unit), max_chars)]


def _extract_overlap_tail(text: str, overlap_chars: int) -> str:
    """Return a clean trailing overlap slice anchored on a word boundary when possible."""
    if overlap_chars <= 0 or len(text) <= overlap_chars:
        return text if overlap_chars > 0 else ""

    tail = text[-overlap_chars:]
    first_space = tail.find(" ")
    if first_space != -1 and first_space < len(tail) - 1:
        return tail[first_space + 1 :].strip()
    return tail.strip()


def _split_segment(segment: ExtractedSegment, chunk_size: int, chunk_overlap: int) -> list[str]:
    text = segment.text.strip()
    if not text:
        return []
    if len(text) <= chunk_size:
        return [text]

    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    units: list[str] = []
    for para in paragraphs:
        if len(para) <= chunk_size:
            units.append(para)
        else:
            units.extend(_split_large_unit(para, chunk_size))

    chunks: list[str] = []
    current = ""
    for unit in units:
        separator = "\n\n" if current and len(unit) > 80 else " "
        candidate = f"{current}{separator}{unit}" if current else unit
        if len(candidate) <= chunk_size:
            current = candidate
            continue

        if current:
            chunks.append(current.strip())
            overlap = _extract_overlap_tail(current, chunk_overlap)
            if overlap and len(overlap) + 1 + len(unit) <= chunk_size:
                current = f"{overlap} {unit}".strip()
            else:
                current = unit
        else:
            chunks.append(unit)
            current = ""

    if current:
        chunks.append(current.strip())

    return chunks


def chunk_document(
    extracted: ExtractedDocument,
    chunk_size_chars: int = 1000,
    chunk_overlap_chars: int = 150,
) -> list[DocumentChunkData]:
    """Split an extracted document into overlapping chunks preserving page/section boundaries."""
    if chunk_overlap_chars >= chunk_size_chars:
        raise ValueError("chunk_overlap_chars must be less than chunk_size_chars")

    result: list[DocumentChunkData] = []
    chunk_idx = 0

    for segment in extracted.segments:
        segment_chunks = _split_segment(segment, chunk_size_chars, chunk_overlap_chars)
        for text in segment_chunks:
            metadata: dict[str, Any] = {"file_type": extracted.file_type}
            if segment.heading_path:
                metadata["heading_path"] = segment.heading_path
            if segment.section_title:
                metadata["section_title"] = segment.section_title
            if segment.page_number is not None:
                metadata["page_number"] = segment.page_number

            result.append(
                DocumentChunkData(
                    chunk_index=chunk_idx,
                    page_number=segment.page_number,
                    section_title=segment.section_title,
                    content=text,
                    token_estimate=_estimate_tokens(text),
                    metadata=metadata,
                )
            )
            chunk_idx += 1

    return result
