"""Nano Banana 3 task rules shared by generateContent and Interactions."""
from __future__ import annotations

import base64
from io import BytesIO
import re
from typing import TYPE_CHECKING

from codex_image.providers.contracts import ProviderModelBinding

from .types import GenerationCommand

if TYPE_CHECKING:
    from codex_image.raster_validation import RasterInspection


_PRESETS = {
    "layers": (
        "Decompose the first image into separate full-canvas layers in back-to-front order. "
        "Return a clean, filled-in background first, then each subject and text layer as a "
        "separate transparent image. Preserve original positions, dimensions and alignment."
    ),
    "depth": (
        "Create a grayscale relative depth map of the first image. Render nearby surfaces "
        "white and distant surfaces black, with smooth gradients and no lighting or texture."
    ),
    "normals": (
        "Create a camera-space surface normal map aligned with the first image. Encode "
        "the XYZ components in RGB, with camera-facing areas (128,128,255). Remove shading and texture."
    ),
    "segmentation": (
        "Segment the requested objects in the first image, or its main subject if unspecified. "
        "Return a pixel-aligned segmentation mask with white foreground and black background."
    ),
}

PROMPT_OPTIONAL_TASKS = frozenset({*_PRESETS, "upscale"})

_NATIVE_CODECS = {
    "gemini_generate_content_image",
    "gemini_generate_content_image_config",
    "gemini_interactions_image",
}


def nano_banana_3_prompt(command: GenerationCommand) -> str:
    task = command.parameters.get("gemini.task", "standard")
    if task == "upscale":
        return ""
    preset = _PRESETS.get(task)
    if not preset:
        return command.prompt
    return "\n\n".join(filter(None, (preset, command.prompt.strip())))


def _valid_canvas(width: int, height: int) -> bool:
    return 512**2 <= width * height <= 2048**2 and max(width, height) <= 8 * min(width, height)


def _image(data_url: str) -> tuple[RasterInspection, bytes]:
    from codex_image.raster_validation import MAX_RASTER_BYTES, inspect_raster_image

    header, separator, encoded = data_url.partition(",")
    if not separator or not header.lower().endswith(";base64") or len(encoded) > ((MAX_RASTER_BYTES + 2) // 3) * 4:
        raise ValueError("nano_banana_invalid_image")
    data = base64.b64decode(encoded, validate=True)
    info = inspect_raster_image(data, max_frames=1)
    if header.lower() != f"data:{info.mime_type};base64":
        raise ValueError("nano_banana_invalid_image")
    return info, data


def _validate_mask(base_url: str, mask_url: str) -> None:
    from PIL import Image, ImageOps

    base, base_data = _image(base_url)
    if not _valid_canvas(base.width, base.height):
        raise ValueError("nano_banana_mask_size")
    mask, mask_data = _image(mask_url)
    if mask.mime_type != "image/png" or not _valid_canvas(mask.width, mask.height):
        raise ValueError("nano_banana_mask_png")
    with Image.open(BytesIO(base_data)) as source, Image.open(BytesIO(mask_data)) as overlay:
        source = ImageOps.exif_transpose(source).convert("RGBA")
        overlay = ImageOps.exif_transpose(overlay).convert("RGBA")
        if source.size != overlay.size:
            raise ValueError("nano_banana_mask_dimensions")
        if source.getchannel("A").getextrema()[0] != 255:
            raise ValueError("nano_banana_mask_base_transparency")
        colors = {color for _, color in overlay.getcolors(maxcolors=2) or []}
        white = (255, 255, 255, 255)
        if white not in colors or not colors <= {white, (0, 0, 0, 255)}:
            raise ValueError("nano_banana_mask_binary")


def validate_nano_banana_3(command: GenerationCommand, binding: ProviderModelBinding) -> None:
    params = command.parameters
    task = params.get("gemini.task", "standard")
    resolution = params.get("canvas.resolution", "2K" if task == "upscale" else "1K")
    ratio = params.get("canvas.aspect_ratio", "auto")
    background = params.get("gemini.background", "auto")
    thinking = params.get("gemini.thinking", "medium")
    search = params.get("gemini.google_search")
    store = params.get("gemini.store_interaction")
    previous = params.get("gemini.previous_interaction_id", "")
    if command.legacy_compat_parameters:
        raise ValueError("nano_banana_legacy_parameters")
    if (store or previous) and binding.protocol_profile != "gemini_interactions":
        raise ValueError("nano_banana_interactions_only")
    if previous and (not store or task == "svg" or not previous.strip()):
        raise ValueError("nano_banana_previous_interaction")
    if binding.parameter_codec not in _NATIVE_CODECS:
        if (task != "standard" or background != "auto" or thinking != "medium" or command.mask_image
                or resolution not in ("1K", "2K", "4K")):
            raise ValueError("nano_banana_native_required")
        if binding.parameter_codec != "gemini_openai_images" and (search or params.get("gemini.safety_settings")):
            raise ValueError("nano_banana_relay_options")
    if task != "standard" and params.get("output.count", 1) != 1:
        raise ValueError("nano_banana_single_output")
    if task in PROMPT_OPTIONAL_TASKS and not command.image_inputs:
        raise ValueError("nano_banana_image_required")
    if task not in PROMPT_OPTIONAL_TASKS and not command.prompt.strip():
        raise ValueError("nano_banana_prompt_required")
    if resolution == "custom":
        if binding.protocol_profile != "gemini_vertex_generate_content":
            raise ValueError("nano_banana_vertex_required")
        match = re.fullmatch(r"([1-9][0-9]{0,4})x([1-9][0-9]{0,4})", params.get("canvas.custom_size", ""))
        if ratio != "auto" or not match or not _valid_canvas(*map(int, match.groups())):
            raise ValueError("nano_banana_custom_size")
    if task in ("svg", "upscale") and (search or command.mask_image):
        raise ValueError("nano_banana_task_conflict")
    if task == "layers" and resolution not in ("1K", "2K", "custom"):
        raise ValueError("nano_banana_layer_resolution")
    if task == "layers" and background != "auto":
        raise ValueError("nano_banana_layer_background")
    if command.mask_image:
        if not command.image_inputs or command.operation != "edit":
            raise ValueError("nano_banana_mask_base_required")
        if resolution not in ("1K", "2K") or ratio != "auto":
            raise ValueError("nano_banana_mask_canvas")
        _validate_mask(command.image_inputs[0].data_url, command.mask_image)
    if task == "svg":
        for image in command.image_inputs:
            info, _ = _image(image.data_url)
            if info.image_format not in ("JPEG", "PNG", "WEBP"):
                raise ValueError("nano_banana_svg_image_format")
    if task == "upscale":
        if len(command.image_inputs) != 1:
            raise ValueError("nano_banana_upscale_single_image")
        if (command.prompt.strip() or command.instructions or ratio != "auto" or background != "auto"
                or thinking != "medium" or resolution not in ("2K", "4K", "8K")):
            raise ValueError("nano_banana_upscale_options")
        info, _ = _image(command.image_inputs[0].data_url)
        short, long = sorted((info.width, info.height))
        if short < 16 or long > 8 * short:
            raise ValueError("nano_banana_upscale_dimensions")
        if resolution == "8K" and short * long <= 2048 * 1024 and long < 4096:
            raise ValueError("nano_banana_upscale_8k_source")
