"""Upload validation: magic-byte sniffing, structure checks, polyglot rejection and image re-encoding.

Nothing here trusts the client-supplied filename or Content-Type; the stored
type is derived from the bytes, and the original extension must agree with it.
"""

import io
import re
import struct
import zipfile
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import settings


@dataclass(frozen=True)
class MediaType:
    mime: str
    kind: str
    extension: str
    accepted_extensions: frozenset[str]
    pillow_format: str | None = None


TYPES: dict[str, MediaType] = {
    "image/jpeg": MediaType("image/jpeg", "image", ".jpg", frozenset({".jpg", ".jpeg", ".jfif"}), "JPEG"),
    "image/png": MediaType("image/png", "image", ".png", frozenset({".png"}), "PNG"),
    "image/webp": MediaType("image/webp", "image", ".webp", frozenset({".webp"}), "WEBP"),
    "video/mp4": MediaType("video/mp4", "video", ".mp4", frozenset({".mp4", ".m4v"})),
    "video/webm": MediaType("video/webm", "video", ".webm", frozenset({".webm"})),
    "application/pdf": MediaType("application/pdf", "document", ".pdf", frozenset({".pdf"})),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        MediaType("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document", ".docx",
                  frozenset({".docx"})),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        MediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "document", ".xlsx",
                  frozenset({".xlsx"})),
}
MP4_BRANDS = {b"isom", b"iso2", b"iso4", b"iso5", b"iso6", b"mp41", b"mp42", b"avc1", b"M4V ", b"dash", b"mmp4", b"msnv"}
ACTIVE_MARKERS = re.compile(
    rb"<\s*(?:script|html|body|iframe|svg|object|embed|meta|form|\?php)\b|<!doctype|<\?xml-stylesheet",
    re.IGNORECASE,
)
PDF_ACTIVE = re.compile(rb"/(?:JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA|SubmitForm|ImportData)\b")
MAX_PIXELS = 40_000_000
PNG_END = b"\x00\x00\x00\x00IEND\xaeB`\x82"


class MediaRejected(Exception):
    def __init__(self, message: str, status: int = 415, code: str = "MEDIA_REJECTED") -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code


def size_limit(kind: str) -> int:
    return {"image": settings.max_image_bytes, "video": settings.max_video_bytes}.get(kind, settings.max_document_bytes)


def sniff(head: bytes) -> MediaType | None:
    if head.startswith(b"\xff\xd8\xff"):
        return TYPES["image/jpeg"]
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return TYPES["image/png"]
    if len(head) >= 16 and head[:4] == b"RIFF" and head[8:12] == b"WEBP" and head[12:16] in (b"VP8 ", b"VP8L", b"VP8X"):
        return TYPES["image/webp"]
    if len(head) >= 12 and head[4:8] == b"ftyp" and head[8:12] in MP4_BRANDS:
        return TYPES["video/mp4"]
    if head.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in head[:64]:
        return TYPES["video/webm"]
    if re.match(rb"%PDF-[12]\.\d", head):
        return TYPES["application/pdf"]
    if head.startswith(b"PK\x03\x04"):
        return TYPES["application/vnd.openxmlformats-officedocument.wordprocessingml.document"]  # refined by extension
    return None


def resolve_type(head: bytes, original_name: str) -> MediaType:
    detected = sniff(head)
    extension = Path(original_name or "").suffix.lower()
    if detected is None:
        raise MediaRejected("Unsupported or unrecognised file content. Upload JPEG, PNG, WebP, MP4, WebM, PDF, DOCX or XLSX.")
    if detected.extension == ".docx" and extension == ".xlsx":
        detected = TYPES["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
    if extension not in detected.accepted_extensions:
        raise MediaRejected("The file extension does not match the file content.", code="MEDIA_TYPE_MISMATCH")
    return detected


def _reject_markers(chunk: bytes) -> None:
    if ACTIVE_MARKERS.search(chunk):
        raise MediaRejected("The file contains embedded markup or script content.", code="MEDIA_POLYGLOT")


def process_image(data: bytes, media: MediaType) -> tuple[bytes, int, int]:
    """Verify structure, reject polyglots, then decode and re-encode without metadata."""
    if media.mime == "image/jpeg" and not data.rstrip(b"\x00").endswith(b"\xff\xd9"):
        raise MediaRejected("The JPEG image is truncated or has trailing data.", code="MEDIA_POLYGLOT")
    if media.mime == "image/png" and not data.endswith(PNG_END):
        raise MediaRejected("The PNG image is truncated or has trailing data.", code="MEDIA_POLYGLOT")
    if media.mime == "image/webp" and struct.unpack("<I", data[4:8])[0] + 8 != len(data):
        raise MediaRejected("The WebP image is truncated or has trailing data.", code="MEDIA_POLYGLOT")
    _reject_markers(data)
    try:
        with Image.open(io.BytesIO(data)) as probe:
            if probe.format != media.pillow_format:
                raise MediaRejected("The image content does not match its format.", code="MEDIA_TYPE_MISMATCH")
            width, height = probe.size
            if width < 1 or height < 1 or width * height > MAX_PIXELS:
                raise MediaRejected("The image dimensions are not allowed.", status=413, code="MEDIA_TOO_LARGE")
            probe.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            image = ImageOps.exif_transpose(image)
            icc = image.info.get("icc_profile")
            output = io.BytesIO()
            if media.pillow_format == "JPEG":
                if image.mode not in ("RGB", "L"):
                    image = image.convert("RGB")
                image.save(output, "JPEG", quality=88, optimize=True, icc_profile=icc)
            elif media.pillow_format == "PNG":
                if image.mode not in ("RGB", "RGBA", "L", "LA", "P"):
                    image = image.convert("RGBA")
                image.save(output, "PNG", optimize=True, icc_profile=icc)
            else:
                if image.mode not in ("RGB", "RGBA"):
                    image = image.convert("RGBA" if "A" in image.mode else "RGB")
                image.save(output, "WEBP", quality=88, icc_profile=icc)
            return output.getvalue(), image.width, image.height
    except MediaRejected:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise MediaRejected("The image could not be decoded.", code="MEDIA_INVALID") from error


def _mp4_boxes_consistent(path: Path, total: int) -> bool:
    offset = 0
    with path.open("rb") as handle:
        while offset < total:
            handle.seek(offset)
            header = handle.read(16)
            if len(header) < 8:
                return False
            size = struct.unpack(">I", header[:4])[0]
            box_type = header[4:8]
            if not all(32 <= byte < 127 for byte in box_type):
                return False
            if size == 1:
                if len(header) < 16:
                    return False
                size = struct.unpack(">Q", header[8:16])[0]
            elif size == 0:
                size = total - offset
            if size < 8 or offset + size > total:
                return False
            offset += size
    return offset == total


def validate_video(path: Path, media: MediaType) -> None:
    total = path.stat().st_size
    with path.open("rb") as handle:
        head = handle.read(65536)
        handle.seek(max(0, total - 65536))
        tail = handle.read(65536)
    _reject_markers(head)
    _reject_markers(tail)
    if media.mime == "video/mp4" and not _mp4_boxes_consistent(path, total):
        raise MediaRejected("The MP4 container is malformed or has trailing data.", code="MEDIA_POLYGLOT")


def validate_document(path: Path, media: MediaType) -> None:
    if media.extension == ".pdf":
        data = path.read_bytes()
        if b"%%EOF" not in data[-2048:]:
            raise MediaRejected("The PDF is truncated or has trailing data.", code="MEDIA_POLYGLOT")
        _reject_markers(data[:4096])
        if PDF_ACTIVE.search(data):
            raise MediaRejected("PDFs with scripts, launch actions or embedded files are not accepted.", code="MEDIA_ACTIVE_CONTENT")
        return
    required = "word/document.xml" if media.extension == ".docx" else "xl/workbook.xml"
    try:
        with zipfile.ZipFile(path) as archive:
            infos = archive.infolist()
            names = {info.filename for info in infos}
            if len(infos) > 2000 or sum(info.file_size for info in infos) > 200 * 1024 * 1024:
                raise MediaRejected("The document archive is too large when expanded.", status=413, code="MEDIA_TOO_LARGE")
            if "[Content_Types].xml" not in names or required not in names:
                raise MediaRejected("The document is not a valid Office file.", code="MEDIA_INVALID")
            if any(name.startswith("/") or ".." in name.split("/") for name in names):
                raise MediaRejected("The document contains unsafe paths.", code="MEDIA_INVALID")
            if any(name.lower().endswith(("vbaproject.bin", ".bin")) and "vba" in name.lower() for name in names):
                raise MediaRejected("Documents containing macros are not accepted.", code="MEDIA_ACTIVE_CONTENT")
    except zipfile.BadZipFile as error:
        raise MediaRejected("The document is not a valid Office file.", code="MEDIA_INVALID") from error
