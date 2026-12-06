"""Untrusted image validation and re-encoding.

Uploads are accepted only when the magic bytes, the decoder's detected format
and a full Pillow verify all agree on a static JPEG, PNG or WebP image. The
pixels are then re-encoded to WebP, which drops metadata (EXIF/GPS, ICC text
chunks) and any trailing payload.
"""

import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_SIDE = 8192
MAX_PIXELS = 40_000_000
_FORMATS = {"jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}


class ImageRejected(Exception):
    pass


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    width: int
    height: int
    thumbnail: bytes | None = None


def sniff(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        return "png"
    if len(data) >= 16 and data[:4] == b"RIFF" and data[8:12] == b"WEBP" and data[12:16] in (b"VP8 ", b"VP8L", b"VP8X"):
        return "webp"
    return None


def _encode(image: Image.Image, side: int, quality: int) -> tuple[bytes, int, int]:
    copy = image.copy()
    copy.thumbnail((side, side), Image.Resampling.LANCZOS)
    output = io.BytesIO()
    copy.save(output, format="WEBP", quality=quality, method=4)
    return output.getvalue(), copy.width, copy.height


def process(data: bytes, *, max_bytes: int, max_side: int, thumbnail_side: int | None = None, quality: int = 85,
            max_pixels: int = MAX_PIXELS) -> ProcessedImage:
    if not data:
        raise ImageRejected("Choose an image to upload.")
    if len(data) > max_bytes:
        raise ImageRejected(f"Images must be {max_bytes // (1024 * 1024)} MB or smaller.")
    kind = sniff(data)
    if not kind:
        raise ImageRejected("The file is not a valid JPEG, PNG or WebP image.")
    try:
        with Image.open(io.BytesIO(data)) as probe:
            if probe.format != _FORMATS[kind]:
                raise ImageRejected("The file content does not match its image type.")
            width, height = probe.size
            if not width or not height or width > MAX_SIDE or height > MAX_SIDE or width * height > max_pixels:
                raise ImageRejected(f"Images may be at most {MAX_SIDE} pixels per side and {max_pixels // 1_000_000} megapixels.")
            if getattr(probe, "is_animated", False) or getattr(probe, "n_frames", 1) > 1:
                raise ImageRejected("Animated images are not supported.")
            probe.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            image = ImageOps.exif_transpose(image)
            image = image.convert("RGBA" if image.mode in ("RGBA", "LA", "P", "PA") else "RGB")
            encoded, out_width, out_height = _encode(image, max_side, quality)
            thumb = _encode(image, thumbnail_side, 75)[0] if thumbnail_side else None
    except ImageRejected:
        raise
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError) as error:
        raise ImageRejected("The image could not be decoded.") from error
    return ProcessedImage(data=encoded, width=out_width, height=out_height, thumbnail=thumb)
