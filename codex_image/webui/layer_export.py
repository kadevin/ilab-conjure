"""Export full-canvas raster attachments as an editable, 8-bit layered PSD."""
from __future__ import annotations

import struct
import tempfile
from pathlib import Path
from typing import BinaryIO

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError

from codex_image.raster_validation import MAX_RASTER_BYTES, MAX_RASTER_PIXELS
from codex_image.webui.context import WebUIContext
from codex_image.webui.task_metadata import _visible_completed_output_records

# The PSD is planar and uncompressed. Bound temporary disk use independently of
# the compressed PNG/JPEG sizes, and decode just one layer at a time.
_MAX_PLANES_BYTES = 640 * 1024 * 1024


def _channel_size(pixels: int) -> int:
    # Two bytes for compression, followed by a word-aligned 8-bit plane.
    return 2 + pixels + (pixels & 1)


def _layer_record(width: int, height: int, name: str, hidden: bool) -> bytes:
    label = name.encode("ascii")
    pascal = bytes([len(label)]) + label
    extra = bytes(8) + pascal + bytes(-len(pascal) % 4)
    raw_size = _channel_size(width * height)
    return (
        struct.pack(">iiiiH", 0, 0, height, width, 4)
        + b"".join(struct.pack(">hI", channel, raw_size) for channel in (0, 1, 2, -1))
        + b"8BIMnorm"
        + struct.pack(">BBBBI", 255, 0, 2 if hidden else 0, 0, len(extra)) + extra
    )


def _arrange(indices: list[int], order: str, hidden: str) -> tuple[list[int], set[int]]:
    def parse(value: str) -> list[int]:
        values = [int(item) for item in value.split(",")] if value else []
        if len(set(values)) != len(values) or not set(values) <= set(indices):
            raise ValueError("Invalid layer selection")
        return values

    ordered = parse(order) if order else indices
    invisible = set(parse(hidden))
    if len(ordered) != len(indices) or len(invisible) == len(indices):
        raise ValueError("Invalid layer selection")
    return ordered, invisible


def write_layered_psd(
    target: BinaryIO,
    layers: list[tuple[dict, Path]],
    *,
    order: str = "",
    hidden: str = "",
) -> None:
    # Layer records and planes are bottom-to-top in PSD v1. A negative
    # count indicates that the fourth merged channel carries transparency.
    by_id = {int(item["index"]): (item, path) for item, path in layers}
    if len(by_id) != len(layers) or not 2 <= len(layers) <= 16:
        raise ValueError("Invalid layer count")
    ordered, invisible = _arrange(list(by_id), order, hidden)
    if any(item.get("role") not in {"background", "layer"} or path.stat().st_size > MAX_RASTER_BYTES
           for item, path in layers):
        raise ValueError("Invalid layer")
    with Image.open(layers[0][1], formats=("PNG", "JPEG", "WEBP")) as first:
        width, height = first.size
    pixels = width * height
    if (max(width, height) > 30_000 or pixels > MAX_RASTER_PIXELS
            or (len(layers) + 1) * pixels * 4 > _MAX_PLANES_BYTES):
        raise ValueError("PSD exceeds export limit")
    records = b"".join(
        _layer_record(width, height, "Background" if by_id[i][0]["role"] == "background" else f"Layer {i}", i in invisible)
        for i in ordered
    )
    info_size = 2 + len(records) + len(layers) * 4 * _channel_size(pixels)
    target.write(struct.pack(">4sH6xHIIHH", b"8BPS", 1, 4, height, width, 8, 3))
    target.write(struct.pack(">IIIIh", 0, 0, info_size + 8, info_size, -len(layers)))
    target.write(records)
    merged = Image.new("RGBA", (width, height))
    for i in ordered:
        with Image.open(by_id[i][1], formats=("PNG", "JPEG", "WEBP")) as source:
            if source.size != (width, height) or getattr(source, "n_frames", 1) != 1:
                raise ValueError("Mismatched layer dimensions")
            image = source.convert("RGBA")
        if i not in invisible:
            merged.alpha_composite(image)
        for band in "RGBA":
            target.write(b"\0\0")  # raw channel
            target.write(image.getchannel(band).tobytes())
            if pixels & 1:
                target.write(b"\0")
        image.close()
    target.write(bytes(6))  # no global mask, merged image uses raw planes
    for band in "RGBA":
        target.write(merged.getchannel(band).tobytes())


class _PsdDownload(FileResponse):
    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            Path(self.path).unlink(missing_ok=True)


def register_layer_export_routes(app: FastAPI, ctx: WebUIContext) -> None:
    from codex_image.webui.output_attachments import attachment_paths

    @app.get("/api/tasks/{task_id}/outputs/{output_index}/layers.psd")
    def download_layered_psd(
        task_id: str, output_index: int,
        order: str = Query("", max_length=128), hidden: str = Query("", max_length=128),
    ) -> FileResponse:
        try:
            metadata = ctx.storage.read_metadata(task_id)
            record = next(item for item in _visible_completed_output_records(metadata)
                          if item.get("index") == output_index)
            layers = attachment_paths(ctx.storage, task_id, record)
            if len(layers) < 2 or len(layers) != len(record.get("attachments", [])):
                raise ValueError("Missing layers")
        except (FileNotFoundError, ValueError, StopIteration) as exc:
            raise HTTPException(404, "Layers unavailable") from exc
        with tempfile.NamedTemporaryFile(
            dir=ctx.history_export_service.temp_root, prefix="ilab-conjure-layers-", suffix=".psd", delete=False,
        ) as stream:
            path = Path(stream.name)
            try:
                write_layered_psd(stream, layers, order=order, hidden=hidden)
                stream.flush()
            except (OSError, KeyError, ValueError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
                stream.close()
                path.unlink(missing_ok=True)
                raise HTTPException(422, "Cannot export these layers as PSD") from exc
            except BaseException:
                stream.close()
                path.unlink(missing_ok=True)
                raise
        return _PsdDownload(path, filename=f"{task_id}-{output_index}.psd",
                            media_type="image/vnd.adobe.photoshop", headers={"Cache-Control": "no-store"})
