"""The words inside a file somebody uploads (P6.5-A).

Nothing is stored here. A person reads what came out, and saves it as they save text they pasted.
No picture is read: a scanned page or a chart gives no words, so the pages with hardly any are named.
"""

import io
import logging
import time
import zipfile
from dataclasses import dataclass, field
from importlib.util import find_spec
from itertools import groupby

# Both readers are imported on first use, being slow to import. A missing one must still stop the start:
# inside `read` it would be answered as a file that cannot be read.
if not (find_spec("pypdf") and find_spec("docx")):
    raise ModuleNotFoundError("pypdf and python-docx are needed to read files")

log = logging.getLogger(__name__)

#: One upload. The site passes on no more than this of any request (Next, `proxyClientMaxBodySize`), and one
#: that is cut short never gets an answer. So the form refuses a larger file, and raising this means raising both.
MAX_BYTES = 10 * 1024 * 1024
#: What a Word file, which is a zip, may unpack to: a small file can hold gigabytes of nothing.
MAX_UNPACKED = 100 * 1024 * 1024
#: Less than the proxy waits. Looked at between pages.
MAX_SECONDS = 60
#: Fewer letters than this on a page that also has a picture: the page is probably the picture.
HARDLY_ANY = 100

FORMATS = ("pdf", "docx", "txt", "md", "vtt")


class FileError(Exception):
    """Base for this module's errors. What they say is shown to the person who chose the file."""


class FileUnreadable(FileError):
    """The file is broken, locked, or holds no words."""


@dataclass(frozen=True)
class ReadFile:
    text: str
    #: Pages in a PDF, counted from 1, with little or no text. A picture, a chart, or empty.
    pages_without_text: list[int] = field(default_factory=list)
    #: Whether a Word file has pictures. What they show was not read.
    has_pictures: bool = False


def read(data: bytes, kind: str, *, max_chars: int) -> ReadFile:
    """The words in `data`, a file of one of `FORMATS`."""
    try:
        found = {"pdf": _pdf, "docx": _docx}.get(kind, _plain)(data, max_chars)
    except FileError:
        raise
    except Exception as exc:
        # The readers raise whatever a broken file makes them trip over, a KeyError as easily as their own.
        log.warning("could not read a %s file of %d bytes: %s", kind, len(data), type(exc).__name__)
        raise FileUnreadable("This file could not be opened. It may be damaged, or not the kind its name says.") from exc
    # Postgres cannot hold a NUL, and half a character cannot be sent.
    text = found.text.replace("\0", "").encode(errors="replace").decode()
    if not text.strip():
        raise FileUnreadable("No text was found in this file. If it is a scan or a picture, type or paste its words.")
    if len(text) > max_chars:
        raise FileUnreadable(f"This file holds more than {max_chars:,} characters. Split it and add the parts.")
    return ReadFile(text, found.pages_without_text, found.has_pictures)


def _pdf(data: bytes, max_chars: int) -> ReadFile:
    import pypdf

    reader = pypdf.PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise FileUnreadable("This PDF is locked with a password. Save a copy without one and choose that.")
    pages: list[str] = []
    bare: list[int] = []
    size = 0
    stop = time.monotonic() + MAX_SECONDS
    for number, page in enumerate(reader.pages, start=1):
        if time.monotonic() > stop:
            raise FileUnreadable("This file takes too long to read. Split it and add the parts.")
        text = page.extract_text() or ""
        letters = len("".join(text.split()))
        if letters == 0 or (letters < HARDLY_ANY and len(page.images)):
            bare.append(number)
        pages.append(text)
        size += len(text)
        if size > max_chars:
            break  # `read` refuses it: there is no use in reading the rest
    # Joined as `ingest.load` joins them, so a file reads the same from the command line.
    return ReadFile("\n\n".join(pages), bare)


def _docx(data: bytes, _max_chars: int) -> ReadFile:
    with zipfile.ZipFile(io.BytesIO(data)) as packed:
        if sum(part.file_size for part in packed.infolist()) > MAX_UNPACKED:
            raise FileUnreadable("This file is too large once it is unpacked.")
    import docx
    from docx.table import Table

    document = docx.Document(io.BytesIO(data))
    # The reader passes over what stands inside one of these: words added with "Track Changes", and the fields
    # of a template. Their words move up into the paragraph or the page. Deleted words stay out.
    for wrap in document.element.body.xpath(
        ".//w:ins | .//w:moveTo | .//w:sdt | .//w:sdtContent | .//w:smartTag | .//w:fldSimple | .//w:customXml"
    ):
        for inner in list(wrap):
            if not inner.tag.endswith(("}sdtPr", "}sdtEndPr", "}customXmlPr", "}smartTagPr")):
                wrap.addprevious(inner)
        wrap.getparent().remove(wrap)

    def lines(container) -> list[str]:
        """Of the page, or of one cell, which can hold a table again."""
        found: list[str] = []
        for block in container.iter_inner_content():  # a table stays where the writer put it
            if isinstance(block, Table):
                for row in block.rows:
                    # A merged cell is given once for each column it covers.
                    cells = [next(same) for _, same in groupby(row.cells, key=lambda cell: cell._tc)]
                    found.append(" | ".join("\n".join(lines(cell)).strip() for cell in cells))
            elif block.text.strip():
                found.append(block.text)
        return found

    return ReadFile("\n".join(lines(document)), has_pictures=bool(document.element.body.xpath(".//w:drawing | .//w:pict")))


def _plain(data: bytes, _max_chars: int) -> ReadFile:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return ReadFile(data.decode("utf-16"))
    try:
        return ReadFile(data.decode("utf-8-sig"))
    except UnicodeDecodeError:
        return ReadFile(data.decode("cp1252", errors="replace"))  # an older Windows program
