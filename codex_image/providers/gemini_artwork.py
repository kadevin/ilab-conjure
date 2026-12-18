"""Collect Gemini candidate parts as one artwork before output slots are assigned."""
from __future__ import annotations

from dataclasses import replace
from io import BytesIO

from codex_image.client_types import ImageAttachment
from codex_image.generation.types import GeneratedAsset
from codex_image.providers.result_assets import AssetLoadError, LoadedAsset


class ArtworkBudget:
    """Bound all candidates together, including URL-backed parts outside the JSON limit."""

    max_candidates = 8
    max_parts = 16
    max_bytes = 256 * 1024 * 1024
    max_layer_pixels = 6 * 1024 * 1024  # 2K with headroom for rounded aspect ratios.

    def __init__(self) -> None:
        self.remaining_parts = self.max_parts
        self.remaining_bytes = self.max_bytes

    def reserve_part(self) -> bool:
        if self.remaining_parts <= 0 or self.remaining_bytes <= 0:
            return False
        self.remaining_parts -= 1
        return True

    def account(self, asset: LoadedAsset, task: str) -> None:
        self.remaining_bytes -= len(asset.image_bytes)
        if self.remaining_bytes < 0:
            raise AssetLoadError("Combined attachment size exceeds the supported limit")
        if task == "layers" and (asset.width or 0) * (asset.height or 0) > self.max_layer_pixels:
            raise AssetLoadError("Layer dimensions exceed the supported limit")


def _raster_attachment(part: GeneratedAsset) -> ImageAttachment:
    return ImageAttachment(
        "image", part.image_bytes, part.mime_type.removeprefix("image/"), part.width, part.height,
    )


def raster_artwork(parts: list[GeneratedAsset | Exception]) -> GeneratedAsset | Exception:
    images = [part for part in parts if isinstance(part, GeneratedAsset)]
    if not images:
        return parts[0]
    first = images[0]
    attachments = list(first.attachments)
    for part in images[1:]:
        attachments.append(_raster_attachment(part))
        attachments.extend(part.attachments)
    return replace(
        first, attachments=tuple(attachments),
        attachment_warning="incomplete_files" if len(images) < len(parts) else first.attachment_warning,
    )


def _svg_artwork(parts: list[GeneratedAsset | Exception]) -> GeneratedAsset | Exception:
    vectors = [part for part in parts if isinstance(part, GeneratedAsset) and part.mime_type == "image/svg+xml"]
    previews = [part for part in parts if isinstance(part, GeneratedAsset) and part.mime_type == "image/png"]
    if not vectors and not previews:
        return AssetLoadError("No valid SVG or PNG preview")
    warning = ""
    if not vectors:
        warning = "missing_svg"
    elif not previews:
        warning = "missing_preview"
    elif len(parts) != 2:
        warning = "incomplete_files"
    return replace(
        (previews or vectors)[0],
        attachments=tuple(
            ImageAttachment("svg", asset.image_bytes, "svg", asset.width, asset.height)
            for asset in vectors
        ) + tuple(_raster_attachment(asset) for asset in previews[1:]),
        attachment_warning=warning,
    )


def _compose_layers(parts: list[GeneratedAsset | Exception]) -> GeneratedAsset | Exception:
    from PIL import Image

    attachments: list[ImageAttachment] = []
    canvas = None
    warning = ""
    for index, part in enumerate(parts):
        background = index == 0
        if not isinstance(part, GeneratedAsset) or not (
            part.mime_type == "image/png" or (background and part.mime_type == "image/jpeg")
        ):
            warning = "incomplete_layers"
            continue
        attachments.append(ImageAttachment(
            "background" if background else "layer", part.image_bytes,
            "jpeg" if part.mime_type == "image/jpeg" else "png", part.width, part.height,
        ))
        # Keep each validated original even if its size prevents compositing.
        # Decode only one foreground at a time, in the provider's paint order.
        try:
            with Image.open(BytesIO(part.image_bytes)) as image:
                if canvas is not None and canvas.size != image.size:
                    warning = "incomplete_layers"
                    continue
                layer = image.convert("RGBA")
                if not background and layer.getchannel("A").getextrema()[0] == 255:
                    warning = "incomplete_layers"
                if canvas is None:
                    canvas = layer
                else:
                    canvas.alpha_composite(layer)
        except (OSError, ValueError):
            warning = "incomplete_layers"
    if canvas is None:
        return AssetLoadError("No valid layer images")
    preview = BytesIO()
    canvas.save(preview, format="PNG")
    return GeneratedAsset(
        image_bytes=preview.getvalue(), mime_type="image/png", width=canvas.width, height=canvas.height,
        attachments=tuple(attachments),
        attachment_warning=warning if len(attachments) > 1 else "incomplete_layers",
    )


def gemini_artwork(task: str, parts: list[GeneratedAsset | Exception]) -> GeneratedAsset | Exception:
    if task == "svg":
        return _svg_artwork(parts)
    if task == "layers":
        return _compose_layers(parts)
    return raster_artwork(parts)
