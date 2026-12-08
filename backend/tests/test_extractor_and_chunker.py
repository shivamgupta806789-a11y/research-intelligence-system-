import io

from docx import Document as DocxDocument
import pytest

from app.services.chunker import chunk_document
from app.services.extractor import (
    DocumentExtractionError,
    clean_text,
    extract_document,
    validate_filename,
)


def _build_minimal_pdf(pages: list[str]) -> bytes:
    """Construct a valid multi-page PDF with real text streams for pypdf extraction."""
    objects: list[bytes] = []

    # 1: Catalog, 2: Pages, 3: Font
    page_obj_nums: list[int] = []
    content_obj_nums: list[int] = []
    next_id = 4
    for _ in pages:
        page_obj_nums.append(next_id)
        content_obj_nums.append(next_id + 1)
        next_id += 2

    kids_ref = " ".join(f"{num} 0 R" for num in page_obj_nums)
    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    objects.append(
        f"2 0 obj\n<< /Type /Pages /Kids [{kids_ref}] /Count {len(pages)} >>\nendobj\n".encode("ascii")
    )
    objects.append(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
    )

    for page_num, content_num, text in zip(page_obj_nums, content_obj_nums, pages):
        # Wrap long lines within the 612pt page width so PDF MediaBox clipping is respected.
        words = text.split(" ")
        wrapped_lines: list[str] = []
        current_line = ""
        for word in words:
            candidate = f"{current_line} {word}".strip()
            if len(candidate) > 70 and current_line:
                wrapped_lines.append(current_line)
                current_line = word
            else:
                current_line = candidate
        if current_line:
            wrapped_lines.append(current_line)

        ops = ["BT", "/F1 11 Tf", "50 740 Td"]
        for idx, line in enumerate(wrapped_lines):
            escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            if idx > 0:
                ops.append("0 -15 Td")
            ops.append(f"({escaped}) Tj")
        ops.append("ET")
        stream = ("\n".join(ops) + "\n").encode("latin-1")
        objects.append(
            f"{page_num} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_num} 0 R >>\nendobj\n".encode(
                "ascii"
            )
        )
        objects.append(
            f"{content_num} 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"endstream\nendobj\n"
        )

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(buf.tell())
        buf.write(obj)

    xref_pos = buf.tell()
    total_objs = len(objects) + 1
    buf.write(f"xref\n0 {total_objs}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buf.write(f"{offset:010d} 00000 n \n".encode("ascii"))
    buf.write(
        f"trailer\n<< /Size {total_objs} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return buf.getvalue()


def _build_sample_docx() -> bytes:
    doc = DocxDocument()
    doc.add_heading("Architecture Overview", level=1)
    doc.add_paragraph("System uses Supabase PostgreSQL and pgvector for retrieval.")
    doc.add_heading("Chunking Strategy", level=2)
    doc.add_paragraph("Overlapping chunks preserve heading hierarchy without fake page numbers.")
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Component"
    table.cell(0, 1).text = "Role"
    table.cell(1, 0).text = "FastAPI"
    table.cell(1, 1).text = "API Backend"
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def test_validate_filename_accepts_supported_and_rejects_unsupported() -> None:
    assert validate_filename("../dir/report.PDF") == ("report.PDF", "pdf")
    assert validate_filename("spec.docx") == ("spec.docx", "docx")
    assert validate_filename("notes.txt") == ("notes.txt", "txt")

    with pytest.raises(DocumentExtractionError):
        validate_filename("script.exe")
    with pytest.raises(DocumentExtractionError):
        validate_filename("")


def test_clean_text_removes_null_bytes_and_normalizes_whitespace() -> None:
    raw = "Hello\x00   world\r\n\r\n\r\nNext\t\tline  "
    assert clean_text(raw) == "Hello world\n\nNext line"


def test_pdf_extraction_preserves_reliable_page_numbers() -> None:
    pdf_bytes = _build_minimal_pdf(["First page policy text.", "Second page budget details."])
    extracted = extract_document(pdf_bytes, "pdf")

    assert extracted.file_type == "pdf"
    assert extracted.page_count == 2
    assert len(extracted.segments) == 2
    assert extracted.segments[0].page_number == 1
    assert "First page policy text." in extracted.segments[0].text
    assert extracted.segments[1].page_number == 2
    assert "Second page budget details." in extracted.segments[1].text


def test_docx_extraction_preserves_headings_and_never_fabricates_pages() -> None:
    docx_bytes = _build_sample_docx()
    extracted = extract_document(docx_bytes, "docx")

    assert extracted.file_type == "docx"
    assert extracted.page_count is None
    assert len(extracted.segments) == 2

    first, second = extracted.segments
    assert first.page_number is None
    assert first.section_title == "Architecture Overview"
    assert first.heading_path == ["Architecture Overview"]
    assert "pgvector" in first.text

    assert second.page_number is None
    assert second.section_title == "Chunking Strategy"
    assert second.heading_path == ["Architecture Overview", "Chunking Strategy"]
    assert "FastAPI | API Backend" in second.text


def test_txt_extraction_rejects_binary_and_preserves_none_page() -> None:
    extracted = extract_document(b"Line one.\n\nLine two.", "txt")
    assert extracted.file_type == "txt"
    assert extracted.page_count is None
    assert extracted.segments[0].page_number is None

    with pytest.raises(DocumentExtractionError):
        extract_document(b"binary\x00data", "txt")


def test_chunk_document_respects_boundaries_and_overlap() -> None:
    long_p1 = " ".join(f"word{i}" for i in range(180))
    long_p2 = " ".join(f"alpha{i}" for i in range(80))
    pdf_bytes = _build_minimal_pdf([long_p1, long_p2])
    extracted = extract_document(pdf_bytes, "pdf")

    chunks = chunk_document(extracted, chunk_size_chars=400, chunk_overlap_chars=60)
    assert len(chunks) >= 3
    assert [c.chunk_index for c in chunks] == list(range(len(chunks)))
    assert all(len(c.content) <= 400 for c in chunks)
    # Page 1 chunks never bleed into page 2.
    page_1_chunks = [c for c in chunks if c.page_number == 1]
    page_2_chunks = [c for c in chunks if c.page_number == 2]
    assert page_1_chunks and page_2_chunks
    assert all("alpha" not in c.content for c in page_1_chunks)
    assert all("word" not in c.content for c in page_2_chunks)


def _build_custom_stream_pdf(streams: list[str]) -> bytes:
    """Build a multi-page PDF with custom content streams for layout/table testing."""
    objects: list[bytes] = []
    page_obj_nums: list[int] = []
    content_obj_nums: list[int] = []
    next_id = 4
    for _ in streams:
        page_obj_nums.append(next_id)
        content_obj_nums.append(next_id + 1)
        next_id += 2

    kids_ref = " ".join(f"{num} 0 R" for num in page_obj_nums)
    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    objects.append(
        f"2 0 obj\n<< /Type /Pages /Kids [{kids_ref}] /Count {len(streams)} >>\nendobj\n".encode(
            "ascii"
        )
    )
    objects.append(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
    )

    for page_num, content_num, stream_str in zip(page_obj_nums, content_obj_nums, streams):
        stream = stream_str.encode("latin-1")
        objects.append(
            f"{page_num} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_num} 0 R >>\nendobj\n".encode(
                "ascii"
            )
        )
        objects.append(
            f"{content_num} 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream\nendobj\n"
        )

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(buf.tell())
        buf.write(obj)

    xref_pos = buf.tell()
    total_objs = len(objects) + 1
    buf.write(f"xref\n0 {total_objs}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buf.write(f"{offset:010d} 00000 n \n".encode("ascii"))
    buf.write(
        f"trailer\n<< /Size {total_objs} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return buf.getvalue()


def test_pdf_extraction_preserves_words_kerning_and_paragraphs() -> None:
    # Includes intra-word kerning ('Val'+'id'), soft-wrapped lines, and paragraph gap.
    stream = """BT
/F1 12 Tf
1 0 0 1 50 740 Tm
[(Val) 15 (id) -280 (kerning) -280 (stays) -280 (intact.)] TJ
1 0 0 1 50 725 Tm
[(Soft) -280 (wrapped) -280 (sentence.)] TJ
1 0 0 1 50 690 Tm
[(Second) -280 (paragraph) -280 (begins) -280 (here.)] TJ
ET"""
    pdf_bytes = _build_custom_stream_pdf([stream])
    extracted = extract_document(pdf_bytes, "pdf")
    text = extracted.segments[0].text

    assert "Valid kerning stays intact." in text
    assert "Val id" not in text
    assert "Soft wrapped sentence." in text
    assert "Second paragraph begins here." in text
    assert "\n\n" in text


def test_pdf_extraction_handles_multicolumn_and_tables() -> None:
    page_one = """BT
/F1 12 Tf
1 0 0 1 50 755 Tm
(Annual Engineering Report) Tj
1 0 0 1 50 725 Tm
(Left Column Overview) Tj
1 0 0 1 50 708 Tm
(First paragraph in the left) Tj
1 0 0 1 50 693 Tm
(column finishes cleanly.) Tj
1 0 0 1 320 725 Tm
(Right Column Summary) Tj
1 0 0 1 320 708 Tm
(Right column discusses pgvector) Tj
1 0 0 1 320 693 Tm
(and retrieval latency.) Tj
ET
0.5 w
50 610 300 40 re S
150 610 m 150 650 l S
250 610 m 250 650 l S
50 630 m 350 630 l S
BT
/F1 11 Tf
1 0 0 1 58 636 Tm
(Metric) Tj
1 0 0 1 158 636 Tm
(Value) Tj
1 0 0 1 258 636 Tm
(Unit) Tj
1 0 0 1 58 616 Tm
(Latency) Tj
1 0 0 1 158 616 Tm
(14.2) Tj
1 0 0 1 258 616 Tm
(ms) Tj
ET"""

    page_two = """BT
/F1 11 Tf
1 0 0 1 50 740 Tm
(Service) Tj
1 0 0 1 200 740 Tm
(Port) Tj
1 0 0 1 50 722 Tm
(FastAPI) Tj
1 0 0 1 200 722 Tm
(8000) Tj
ET"""

    pdf_bytes = _build_custom_stream_pdf([page_one, page_two])
    extracted = extract_document(pdf_bytes, "pdf")

    assert extracted.page_count == 2
    p1 = extracted.segments[0].text
    p2 = extracted.segments[1].text

    assert extracted.segments[0].page_number == 1
    assert extracted.segments[1].page_number == 2

    # Multi-column reading order: entire left column appears before right column.
    assert p1.index("First paragraph in the left column finishes cleanly.") < p1.index(
        "Right Column Summary"
    )
    # Bordered table extracted cleanly.
    assert "Metric | Value | Unit" in p1
    assert "Latency | 14.2 | ms" in p1
    # Borderless spaced table on page 2 extracted cleanly.
    assert "Service | Port" in p2
    assert "FastAPI | 8000" in p2
