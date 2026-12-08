from dataclasses import dataclass, field
import io
from pathlib import Path
import re
from typing import Any, Literal
import unicodedata

from docx import Document as DocxDocument
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
import pymupdf

FileType = Literal["pdf", "docx", "txt"]

ALLOWED_EXTENSIONS: dict[str, FileType] = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".txt": "txt",
}

_LIST_ITEM_RE = re.compile(r"^(?:[-•*]|\d+[.)])\s+")


class DocumentExtractionError(ValueError):
    """Raised when a document is invalid, unsupported, or yields no extractable text."""


@dataclass(slots=True)
class ExtractedSegment:
    """A coherent segment of extracted text with reliable provenance metadata."""

    text: str
    page_number: int | None = None
    section_title: str | None = None
    heading_path: list[str] = field(default_factory=list)


@dataclass(slots=True)
class ExtractedDocument:
    """Result of extracting and cleaning an uploaded document."""

    file_type: FileType
    page_count: int | None
    segments: list[ExtractedSegment]


@dataclass(slots=True)
class _PositionedBlock:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str


def validate_filename(raw_filename: str | None) -> tuple[str, FileType]:
    """Validate and sanitize an uploaded filename and determine its supported file type."""
    if not raw_filename:
        raise DocumentExtractionError("Filename is required.")

    sanitized = Path(raw_filename).name.strip()
    if not sanitized or len(sanitized) > 255:
        raise DocumentExtractionError("Invalid filename.")

    ext = Path(sanitized).suffix.lower()
    file_type = ALLOWED_EXTENSIONS.get(ext)
    if file_type is None:
        raise DocumentExtractionError("Unsupported file type. Allowed types: PDF, DOCX, TXT.")

    return sanitized, file_type


def clean_text(text: str) -> str:
    """Normalize whitespace and strip control/null characters while preserving paragraph breaks."""
    if not text:
        return ""

    cleaned = text.replace("\x00", "")
    cleaned = unicodedata.normalize("NFKC", cleaned)
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")

    # Remove non-printable control characters except newline and tab.
    cleaned = "".join(ch for ch in cleaned if ch in ("\n", "\t") or ord(ch) >= 32)

    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in cleaned.split("\n")]
    joined = "\n".join(lines)
    joined = re.sub(r"\n{3,}", "\n\n", joined)
    return joined.strip()


def _point_in_bbox(px: float, py: float, bbox: tuple[float, float, float, float]) -> bool:
    x0, y0, x1, y1 = bbox
    return (x0 - 2.0) <= px <= (x1 + 2.0) and (y0 - 2.0) <= py <= (y1 + 2.0)


def _reconstruct_pdf_line(spans: list[dict[str, Any]]) -> str:
    """Join spans in a PDF line using geometry gaps without inserting spurious spaces inside words."""
    if not spans:
        return ""

    ordered = sorted(spans, key=lambda s: s["bbox"][0])
    parts: list[str] = []
    prev_span: dict[str, Any] | None = None

    for span in ordered:
        raw_text = str(span.get("text") or "")
        if not raw_text:
            continue

        if prev_span is not None:
            prev_text = parts[-1] if parts else ""
            gap = float(span["bbox"][0]) - float(prev_span["bbox"][2])
            font_size = max(float(prev_span.get("size") or 10.0), float(span.get("size") or 10.0), 6.0)

            has_boundary_space = (
                bool(prev_text and prev_text[-1].isspace())
                or bool(raw_text[0].isspace())
            )
            if not has_boundary_space:
                if gap >= font_size * 1.5:
                    parts.append(" | ")
                elif gap >= font_size * 0.16:
                    parts.append(" ")

        parts.append(raw_text)
        prev_span = span

    return re.sub(r"[ \t]+", " ", "".join(parts)).strip()


def _merge_same_row_lines(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Combine PDF line objects that share the same visual baseline into unified rows."""
    if len(lines) <= 1:
        return lines

    sorted_lines = sorted(lines, key=lambda l: (float(l["bbox"][1]), float(l["bbox"][0])))
    merged: list[dict[str, Any]] = []

    for line in sorted_lines:
        spans = list(line.get("spans") or [])
        if not spans:
            continue
        lx0, ly0, lx1, ly1 = [float(v) for v in line["bbox"]]

        if merged:
            prev = merged[-1]
            px0, py0, px1, py1 = prev["bbox"]
            row_height = max(py1 - py0, ly1 - ly0, 8.0)
            if abs(ly0 - py0) <= row_height * 0.45 and lx0 >= px1 - 2.0:
                prev["spans"].extend(spans)
                prev["bbox"] = (min(px0, lx0), min(py0, ly0), max(px1, lx1), max(py1, ly1))
                continue

        merged.append({"bbox": (lx0, ly0, lx1, ly1), "spans": spans})

    return merged


def _format_pdf_block_lines(lines: list[dict[str, Any]]) -> str:
    """Preserve paragraph gaps, tables, and list lines while unwrapping soft prose line breaks."""
    row_lines = _merge_same_row_lines(lines)
    rendered_lines: list[tuple[float, float, str]] = []
    for line in row_lines:
        text = _reconstruct_pdf_line(line.get("spans") or [])
        if text:
            bbox = line["bbox"]
            rendered_lines.append((float(bbox[1]), float(bbox[3]), text))

    if not rendered_lines:
        return ""

    paragraphs: list[str] = []
    current_lines: list[str] = [rendered_lines[0][2]]
    prev_y0, prev_y1, prev_text = rendered_lines[0]

    for y0, y1, text in rendered_lines[1:]:
        line_height = max(prev_y1 - prev_y0, y1 - y0, 8.0)
        vertical_gap = y0 - prev_y1

        is_table_or_list = (
            " | " in prev_text
            or " | " in text
            or bool(_LIST_ITEM_RE.match(text))
            or bool(_LIST_ITEM_RE.match(prev_text))
        )

        if vertical_gap > line_height * 0.5:
            paragraphs.append("\n".join(current_lines) if any(" | " in l or _LIST_ITEM_RE.match(l) for l in current_lines) else " ".join(current_lines))
            current_lines = [text]
        elif is_table_or_list:
            current_lines.append(text)
        else:
            # Join soft-wrapped line cleanly; handle trailing soft hyphenation when safe.
            last = current_lines[-1]
            if (
                len(last) >= 3
                and last.endswith("-")
                and last[-2].isalpha()
                and text[0].islower()
            ):
                current_lines[-1] = last[:-1] + text
            else:
                current_lines[-1] = f"{last} {text}"

        prev_y0, prev_y1, prev_text = y0, y1, text

    if current_lines:
        paragraphs.append(
            "\n".join(current_lines)
            if any(" | " in l or _LIST_ITEM_RE.match(l) for l in current_lines)
            else " ".join(current_lines)
        )

    return "\n\n".join(p for p in paragraphs if p.strip())


def _sort_blocks_reading_order(
    items: list[_PositionedBlock], page_width: float
) -> list[_PositionedBlock]:
    """Order multi-column blocks column-by-column between full-width header/table dividers."""
    if len(items) <= 1:
        return items

    mid_x = page_width / 2.0
    gutter_margin = min(24.0, page_width * 0.04)

    def is_full_width(item: _PositionedBlock) -> bool:
        return item.x0 < (mid_x - gutter_margin) and item.x1 > (mid_x + gutter_margin)

    ordered_by_y = sorted(items, key=lambda b: (b.y0, b.x0))
    bands: list[list[_PositionedBlock]] = []
    current_band: list[_PositionedBlock] = []
    result: list[_PositionedBlock] = []

    def flush_band(band: list[_PositionedBlock]) -> None:
        if not band:
            return
        left_col = [b for b in band if b.x1 <= (mid_x + gutter_margin * 0.5)]
        right_col = [b for b in band if b.x0 >= (mid_x - gutter_margin * 0.5)]
        if left_col and right_col and len(left_col) + len(right_col) == len(band):
            max_left_x1 = max(b.x1 for b in left_col)
            min_right_x0 = min(b.x0 for b in right_col)
            if max_left_x1 < min_right_x0:
                result.extend(sorted(left_col, key=lambda b: (b.y0, b.x0)))
                result.extend(sorted(right_col, key=lambda b: (b.y0, b.x0)))
                return
        result.extend(sorted(band, key=lambda b: (b.y0, b.x0)))

    for item in ordered_by_y:
        if is_full_width(item):
            flush_band(current_band)
            current_band = []
            result.append(item)
        else:
            current_band.append(item)

    flush_band(current_band)
    return result if not bands else result


def _extract_pdf_page_text(page: pymupdf.Page) -> str:
    positioned_items: list[_PositionedBlock] = []
    table_bboxes: list[tuple[float, float, float, float]] = []

    try:
        table_finder = page.find_tables()
        for table in table_finder.tables:
            raw_rows = table.extract() or []
            formatted_rows: list[str] = []
            for row in raw_rows:
                cells = [clean_text(str(cell or "")).replace("\n", " ") for cell in row]
                if any(cells):
                    formatted_rows.append(" | ".join(cells))
            if formatted_rows:
                bbox = tuple(float(v) for v in table.bbox)  # type: ignore[assignment]
                table_bboxes.append(bbox)  # type: ignore[arg-type]
                positioned_items.append(
                    _PositionedBlock(
                        x0=bbox[0],
                        y0=bbox[1],
                        x1=bbox[2],
                        y1=bbox[3],
                        text="\n".join(formatted_rows),
                    )
                )
    except Exception:
        # Fall back cleanly to block extraction if table detection fails on a malformed page.
        table_bboxes = []

    page_dict = page.get_text("dict")
    for block in page_dict.get("blocks", []):
        if block.get("type") != 0:
            continue

        non_table_lines: list[dict[str, Any]] = []
        for line in block.get("lines", []):
            lx0, ly0, lx1, ly1 = line["bbox"]
            cx = (lx0 + lx1) / 2.0
            cy = (ly0 + ly1) / 2.0
            if any(_point_in_bbox(cx, cy, tb) for tb in table_bboxes):
                continue
            non_table_lines.append(line)

        formatted = _format_pdf_block_lines(non_table_lines)
        if formatted:
            bx0, by0, bx1, by1 = block["bbox"]
            positioned_items.append(
                _PositionedBlock(
                    x0=float(bx0),
                    y0=float(by0),
                    x1=float(bx1),
                    y1=float(by1),
                    text=formatted,
                )
            )

    ordered = _sort_blocks_reading_order(positioned_items, float(page.rect.width))
    if not ordered:
        return ""

    # Join adjacent borderless table rows with a single newline while keeping paragraph breaks.
    chunks: list[str] = [ordered[0].text]
    for prev_item, curr_item in zip(ordered, ordered[1:]):
        prev_h = max(prev_item.y1 - prev_item.y0, 10.0)
        v_gap = curr_item.y0 - prev_item.y1
        both_tables = " | " in prev_item.text and " | " in curr_item.text and v_gap <= prev_h * 1.2
        chunks.append(("\n" if both_tables else "\n\n") + curr_item.text)

    return clean_text("".join(chunks))


def _extract_pdf(content: bytes) -> ExtractedDocument:
    try:
        doc = pymupdf.open(stream=content, filetype="pdf")
    except Exception as exc:
        raise DocumentExtractionError("Unable to parse PDF file.") from exc

    try:
        if doc.is_encrypted or doc.needs_pass:
            raise DocumentExtractionError("Encrypted PDF files are not supported.")

        page_count = len(doc)
        if page_count == 0:
            raise DocumentExtractionError("PDF contains no pages.")

        segments: list[ExtractedSegment] = []
        for page_num in range(1, page_count + 1):
            page = doc[page_num - 1]
            cleaned = _extract_pdf_page_text(page)
            if cleaned:
                segments.append(
                    ExtractedSegment(
                        text=cleaned,
                        page_number=page_num,
                        section_title=None,
                        heading_path=[],
                    )
                )
    finally:
        doc.close()

    if not segments:
        raise DocumentExtractionError("No extractable text found in PDF.")

    return ExtractedDocument(file_type="pdf", page_count=page_count, segments=segments)


def _heading_level(style_name: str | None) -> int | None:
    if not style_name:
        return None
    normalized = style_name.strip().lower()
    if normalized == "title":
        return 0
    match = re.match(r"^heading\s*(\d+)$", normalized)
    if match:
        return int(match.group(1))
    return None


def _extract_docx(content: bytes) -> ExtractedDocument:
    try:
        doc = DocxDocument(io.BytesIO(content))
    except Exception as exc:
        raise DocumentExtractionError("Unable to parse DOCX file.") from exc

    segments: list[ExtractedSegment] = []
    heading_stack: list[tuple[int, str]] = []
    buffer: list[str] = []

    def current_section_title() -> str | None:
        return heading_stack[-1][1] if heading_stack else None

    def current_heading_path() -> list[str]:
        return [title for _, title in heading_stack]

    def flush_buffer() -> None:
        if not buffer:
            return
        combined = clean_text("\n\n".join(buffer))
        buffer.clear()
        if combined:
            segments.append(
                ExtractedSegment(
                    text=combined,
                    page_number=None,
                    section_title=current_section_title(),
                    heading_path=current_heading_path(),
                )
            )

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            text = clean_text(para.text)
            if not text:
                continue

            level = _heading_level(para.style.name if para.style else None)
            if level is not None:
                flush_buffer()
                while heading_stack and heading_stack[-1][0] >= level:
                    heading_stack.pop()
                heading_stack.append((level, text))
                buffer.append(text)
            else:
                buffer.append(text)

        elif isinstance(child, CT_Tbl):
            table = Table(child, doc)
            row_lines: list[str] = []
            for row in table.rows:
                cells = [clean_text(cell.text).replace("\n", " ") for cell in row.cells]
                if any(cells):
                    row_lines.append(" | ".join(cells))
            if row_lines:
                buffer.append("\n".join(row_lines))

    flush_buffer()

    if not segments:
        raise DocumentExtractionError("No extractable text found in DOCX.")

    return ExtractedDocument(file_type="docx", page_count=None, segments=segments)


def _extract_txt(content: bytes) -> ExtractedDocument:
    if b"\x00" in content:
        raise DocumentExtractionError("Invalid TXT file: binary content detected.")

    decoded: str | None = None
    for encoding in ("utf-8-sig", "utf-8", "cp1252"):
        try:
            decoded = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue

    if decoded is None:
        raise DocumentExtractionError("Unable to decode TXT file as UTF-8 or CP1252.")

    cleaned = clean_text(decoded)
    if not cleaned:
        raise DocumentExtractionError("No extractable text found in TXT.")

    return ExtractedDocument(
        file_type="txt",
        page_count=None,
        segments=[
            ExtractedSegment(
                text=cleaned,
                page_number=None,
                section_title=None,
                heading_path=[],
            )
        ],
    )


def extract_document(content: bytes, file_type: FileType) -> ExtractedDocument:
    """Extract cleaned text and reliable provenance metadata for PDF, DOCX, or TXT."""
    if not content:
        raise DocumentExtractionError("Uploaded file is empty.")

    if file_type == "pdf":
        return _extract_pdf(content)
    if file_type == "docx":
        return _extract_docx(content)
    if file_type == "txt":
        return _extract_txt(content)

    raise DocumentExtractionError(f"Unsupported file type: {file_type}")
