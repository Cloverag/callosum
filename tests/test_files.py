"""Reading an uploaded file (P6.5-A): what comes out, and what is refused in words a person understands."""

import io
import struct
import zipfile
import zlib
from pathlib import Path

import docx
import pypdf
import pytest

from callosum import ingest
from meridian import files

DEMO = Path(__file__).parent.parent / "data" / "demo"
MOST = 1_000_000


def _pdf(*pages: str | None) -> bytes:
    """A PDF with one line on each page; None is a page that holds only a picture."""
    w = pypdf.PdfWriter()
    font = w._add_object(pypdf.generic.DictionaryObject({
        pypdf.generic.NameObject("/Type"): pypdf.generic.NameObject("/Font"),
        pypdf.generic.NameObject("/Subtype"): pypdf.generic.NameObject("/Type1"),
        pypdf.generic.NameObject("/BaseFont"): pypdf.generic.NameObject("/Helvetica"),
    }))
    for text in pages:
        page = w.add_blank_page(300, 300)
        if text is None:
            continue
        stream = pypdf.generic.DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 20 200 Td ({text}) Tj ET".encode())
        page[pypdf.generic.NameObject("/Contents")] = w._add_object(stream)
        page[pypdf.generic.NameObject("/Resources")] = pypdf.generic.DictionaryObject({
            pypdf.generic.NameObject("/Font"): pypdf.generic.DictionaryObject({pypdf.generic.NameObject("/F1"): font})
        })
    out = io.BytesIO()
    w.write(out)
    return out.getvalue()


def _docx(build) -> bytes:
    d = docx.Document()
    build(d)
    out = io.BytesIO()
    d.save(out)
    return out.getvalue()


def test_a_pdf_reads_the_same_as_from_the_command_line():
    path = DEMO / "messy_board_appendix.pdf"
    assert files.read(path.read_bytes(), "pdf", max_chars=MOST).text == ingest.load(path)


def test_the_pages_with_no_words_are_named_and_a_short_page_is_not():
    read = files.read(_pdf("Q3 board meeting", None, "Thank you"), "pdf", max_chars=MOST)
    assert read.pages_without_text == [2]
    assert "Q3 board meeting" in read.text and "Thank you" in read.text


def test_a_scan_is_refused_and_says_what_to_do():
    with pytest.raises(files.FileUnreadable, match="scan or a picture"):
        files.read(_pdf(None, None), "pdf", max_chars=MOST)


def test_a_locked_pdf_says_so():
    w = pypdf.PdfWriter(clone_from=io.BytesIO(_pdf("secret")))
    w.encrypt("a password")
    out = io.BytesIO()
    w.write(out)
    with pytest.raises(files.FileUnreadable, match="locked with a password"):
        files.read(out.getvalue(), "pdf", max_chars=MOST)


def test_a_word_file_keeps_its_table_where_it_was_and_a_merged_cell_once():
    def build(d):
        d.add_paragraph("Before")
        table = d.add_table(rows=2, cols=3)
        table.cell(0, 0).merge(table.cell(0, 1)).text = "Quarter"
        table.cell(0, 2).text = "Cash"
        for i, value in enumerate(("Q3", "0", "0")):
            table.cell(1, i).text = value
        d.add_paragraph("After")

    read = files.read(_docx(build), "docx", max_chars=MOST)
    assert read.text.splitlines() == ["Before", "Quarter | Cash", "Q3 | 0 | 0", "After"]
    assert not read.has_pictures


def test_a_word_file_with_a_picture_says_it_has_one():
    def part(name: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    header = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    dot = b"\x89PNG\r\n\x1a\n" + part(b"IHDR", header) + part(b"IDAT", zlib.compress(bytes(4))) + part(b"IEND", b"")

    def build(d):
        d.add_paragraph("Our runway")
        d.add_picture(io.BytesIO(dot))

    assert files.read(_docx(build), "docx", max_chars=MOST).has_pictures


@pytest.mark.parametrize("data", [
    "Café, 5 €".encode("utf-8"), "Café, 5 €".encode("utf-8-sig"), "Café, 5 €".encode("utf-16"), "Café, 5 €".encode("cp1252"),
])
def test_a_text_file_from_any_windows_program_reads_the_same(data):
    assert files.read(data, "txt", max_chars=MOST).text == "Café, 5 €"


@pytest.mark.parametrize("kind", ["pdf", "docx"])
@pytest.mark.parametrize("data", [b"", b"not that kind of file", b"%PDF-1.7\n%%EOF", b"PK\x03\x04broken"])
def test_a_broken_file_is_refused_and_never_an_error_of_ours(kind, data):
    with pytest.raises(files.FileUnreadable):
        files.read(data, kind, max_chars=MOST)


def test_a_small_file_that_unpacks_to_too_much_is_refused_before_it_is_unpacked(monkeypatch):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", b" " * 200_000)
    monkeypatch.setattr(files, "MAX_UNPACKED", 100_000)
    monkeypatch.setattr("docx.Document", lambda _: pytest.fail("it was unpacked"))
    with pytest.raises(files.FileUnreadable, match="too large"):
        files.read(out.getvalue(), "docx", max_chars=MOST)


def test_too_much_text_and_too_much_time_are_refused(monkeypatch):
    with pytest.raises(files.FileUnreadable, match="more than 20 characters"):
        files.read(_pdf("a line that is longer", "never read"), "pdf", max_chars=20)
    monkeypatch.setattr(files, "MAX_SECONDS", -1)
    with pytest.raises(files.FileUnreadable, match="too long"):
        files.read(_pdf("anything"), "pdf", max_chars=MOST)


def test_what_the_database_cannot_hold_is_left_out():
    assert files.read(b"a\0b", "txt", max_chars=MOST).text == "ab"


def test_a_word_file_keeps_added_words_and_the_fields_of_a_template_and_leaves_out_deleted_ones():
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls

    def run(words):
        return f'<w:r><w:t xml:space="preserve">{words}</w:t></w:r>'

    document = docx.Document()
    body = document.element.body
    for xml in (
        f'<w:p {nsdecls("w")}>{run("The price is ")}<w:del w:id="1" w:author="a"><w:r><w:delText>10</w:delText></w:r></w:del>'
        f'<w:ins w:id="2" w:author="a">{run("20")}</w:ins>{run(" dollars.")}</w:p>',
        f'<w:sdt {nsdecls("w")}><w:sdtPr><w:alias w:val="Hidden"/></w:sdtPr><w:sdtContent><w:p>{run("Resolved: ")}'
        f'<w:sdt><w:sdtContent>{run("Priya is CFO.")}</w:sdtContent></w:sdt></w:p></w:sdtContent></w:sdt>',
        f'<w:p {nsdecls("w")}>{run("End.")}</w:p>',
    ):
        body.insert(len(body) - 1, parse_xml(xml))
    out = io.BytesIO()
    document.save(out)
    assert files.read(out.getvalue(), "docx", max_chars=MOST).text == "The price is 20 dollars.\nResolved: Priya is CFO.\nEnd."


def test_a_table_inside_a_table_is_read_too():
    document = docx.Document()
    outer = document.add_table(rows=1, cols=2)
    outer.cell(0, 0).text = "Actions"
    inner = outer.cell(0, 1).add_table(rows=1, cols=2)
    inner.cell(0, 0).text, inner.cell(0, 1).text = "Priya", "Send the budget"
    out = io.BytesIO()
    document.save(out)
    assert files.read(out.getvalue(), "docx", max_chars=MOST).text == "Actions | Priya | Send the budget"
