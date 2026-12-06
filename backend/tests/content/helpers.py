"""Synthetic test data builders for the content track."""

import io
import struct

from PIL import Image


def image_bytes(fmt: str = "PNG", size=(32, 24), color=(200, 30, 30), exif: bool = False) -> bytes:
    image = Image.new("RGB", size, color)
    buffer = io.BytesIO()
    kwargs = {}
    if exif:
        data = Image.Exif()
        data[0x010F] = "SyntheticCameraMaker"
        data[0x0131] = "SyntheticSoftware"
        kwargs["exif"] = data
    image.save(buffer, fmt, **kwargs)
    return buffer.getvalue()


def mp4_bytes(payload_size: int = 4096) -> bytes:
    ftyp = struct.pack(">I", 20) + b"ftyp" + b"isom" + struct.pack(">I", 512) + b"isom"
    free = struct.pack(">I", 8) + b"free"
    mdat = struct.pack(">I", 8 + payload_size) + b"mdat" + bytes(range(256)) * (payload_size // 256) + b"\x00" * (payload_size % 256)
    return ftyp + free + mdat


async def upload(client, name: str, data: bytes, content_type: str = "application/octet-stream"):
    return await client.post("/api/v1/admin/content/media", files={"file": (name, data, content_type)})


async def uploaded_image(client, name: str = "photo.png") -> str:
    response = await upload(client, name, image_bytes())
    assert response.status_code == 201, response.text
    return response.json()["id"]
