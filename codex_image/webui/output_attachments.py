"""Task-owned companion files. An attachment never occupies a generation slot."""
from __future__ import annotations

from pathlib import Path
import re
from typing import TYPE_CHECKING, Any
from urllib.parse import quote

from codex_image.client_types import ImageResult
from .atomic_files import atomic_write_bytes
from .storage_utils import _task_date_directory

if TYPE_CHECKING:
    from .storage import TaskStorage


_EXTENSIONS = {
    ("background", "jpeg"): "jpg",
    ("background", "png"): "png",
    ("layer", "png"): "png",
    ("svg", "svg"): "svg",
    ("image", "png"): "png",
    ("image", "jpeg"): "jpg",
    ("image", "webp"): "webp",
    ("image", "gif"): "gif",
}


def attachment_filename(task_id: str, slot: int, item: dict[str, Any]) -> str:
    role = str(item.get("role"))
    suffix = _EXTENSIONS.get((role, str(item.get("format"))))
    index = item.get("index")
    if not suffix or type(index) is not int or index < 1 or type(slot) is not int or slot < 1:
        raise ValueError("Invalid output attachment")
    return f"{task_id}-image-{slot}-{index:02d}-{role}.{suffix}"


def set_attachment_urls(task_id: str, record: dict[str, Any]) -> None:
    record.pop("attachments_zip_url", None)
    attachments = record.get("attachments")
    if not isinstance(attachments, list) or not attachments:
        return
    base = f"/api/tasks/{quote(task_id, safe='')}/outputs/{record['index']}/attachments"
    record["attachments"] = [
        {**item, "url": f"{base}/{item['index']}"}
        for item in attachments if isinstance(item, dict) and type(item.get("index")) is int
    ]
    record["attachments_zip_url"] = base + ".zip"


def save_attachments(storage: TaskStorage, task_id: str, record: dict[str, Any], result: ImageResult) -> None:
    if result.attachment_warning:
        record["attachment_warning"] = result.attachment_warning
    if not result.attachments:
        return
    items = []
    for index, asset in enumerate(result.attachments, start=1):
        item = {
            "index": index, "role": asset.role, "format": asset.format,
            "width": asset.width, "height": asset.height,
        }
        try:
            name = attachment_filename(task_id, record["index"], item)
            path = storage.output_root / _task_date_directory(task_id) / name
            path.resolve().relative_to(storage.output_root.resolve())
            atomic_write_bytes(path, asset.image_bytes, mode=0o600)
        except (OSError, ValueError):
            # The preview and the other successful writes are already paid for.
            if record.get("attachment_warning") != "missing_preview":
                record["attachment_warning"] = "incomplete_files"
            continue
        items.append({**item, "file": storage.output_file(path)})
    if items:
        record["attachments"] = items
        set_attachment_urls(task_id, record)


def attachment_paths(
    storage: TaskStorage, task_id: str, record: dict[str, Any], *, verify_svg: bool = True,
) -> list[tuple[dict[str, Any], Path]]:
    items = record.get("attachments")
    if not items:
        return []
    # A pruned result can be renumbered without moving its original files.
    primary = Path(str(record.get("file") or ""))
    match = re.fullmatch(rf"{re.escape(task_id)}-image-([0-9]+)\.[a-z0-9]+", primary.name)
    if not match or not isinstance(items, list):
        raise ValueError("Invalid attachment owner")
    directory = storage.output_root / _task_date_directory(task_id)
    if directory.resolve() != storage.output_root.resolve() / _task_date_directory(task_id):
        raise ValueError("Invalid attachment directory")
    paths = []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Invalid attachment metadata")
        path = directory / attachment_filename(task_id, int(match[1]), item)
        if item.get("file") != path.relative_to(storage.output_root).as_posix() or path.is_symlink():
            raise ValueError("Invalid attachment path")
        if path.is_file():
            if verify_svg and item["role"] == "svg":
                # ZIP exports bypass the individual media route and its SVG check.
                from codex_image.raster_validation import MAX_RASTER_BYTES
                from codex_image.svg_validation import inspect_static_svg
                if path.stat().st_size > MAX_RASTER_BYTES:
                    raise ValueError("SVG exceeds the byte limit")
                inspect_static_svg(path.read_bytes(), allow_embedded_raster=True)
            paths.append((item, path))
    return paths


def backup_attachment_layout(
    task_id: str, metadata: dict[str, Any],
) -> list[tuple[dict[str, Any], dict[str, Any], str]]:
    """Map the backup's flat attachment ordinals to output slots deterministically."""
    layout = []
    outputs = metadata.get("outputs")
    if not isinstance(outputs, list):
        return []
    names: set[str] = set()
    for record in outputs:
        if not isinstance(record, dict) or not record.get("attachments"):
            continue
        items = record["attachments"]
        if record.get("status") != "completed" or not isinstance(items, list):
            raise ValueError("Invalid attachment owner")
        seen: set[int] = set()
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("Invalid attachment")
            name = attachment_filename(task_id, record.get("index"), item)
            if name in names or item["index"] in seen:
                raise ValueError("Duplicate attachment")
            names.add(name)
            seen.add(item["index"])
            layout.append((record, item, name))
    return sorted(layout, key=lambda row: (row[0]["index"], row[1]["index"]))
