"""Synthetic, offline generateContent examples shared by WebUI QA and the probe."""
from __future__ import annotations

import base64
from functools import lru_cache
from io import BytesIO

from PIL import Image, ImageDraw, ImageFont


@lru_cache(maxsize=16)
def sample_png(kind: str, size: int = 1024) -> str:
    """Opaque background, two independently identifiable foregrounds and a mask."""
    if kind == "scene" and size > 1024:
        with Image.open(BytesIO(base64.b64decode(sample_png("scene")))) as source:
            image = source.resize((size, size), Image.Resampling.NEAREST)
    elif kind in {"scene", "edited", "poster"}:
        image = Image.new("RGBA", (size, size))
        for layer in ("background", "pink" if kind == "edited" else "disc", "peak"):
            with Image.open(BytesIO(base64.b64decode(sample_png(layer, size)))) as part:
                image.alpha_composite(part.convert("RGBA"))
        if kind == "poster":
            ImageDraw.Draw(image).text(
                (80, 912), "CONJURE", font=ImageFont.load_default(size=76), anchor="ls", fill="white",
            )
    elif kind in {"depth", "normals"}:
        depth = kind == "depth"
        image = Image.new("RGB", (size, size), "#202020" if depth else "#8080ff")
        pen = ImageDraw.Draw(image)
        pen.ellipse((size // 6, size // 7, size * 5 // 8, size * 17 // 28),
                    fill="#808080" if depth else "#7090fd")
        pen.polygon([(0, size), (size * 2 // 3, size // 3), (size, size * 2 // 3),
                     (size, size)], fill="#eeeeee" if depth else "#ad60f2")
    else:
        color = {"background": "#163b4c", "mask": "#000000"}.get(kind, "#00000000")
        image = Image.new("RGBA", (size, size), color)
        pen = ImageDraw.Draw(image)
        if kind in {"disc", "pink", "mask"}:
            pen.ellipse((size // 6, size // 7, size * 5 // 8, size * 17 // 28),
                        fill={"mask": "white", "pink": "#ef7483"}.get(kind, "#ffc582"))
        elif kind == "peak":
            pen.polygon([(0, size), (size * 2 // 3, size // 3), (size, size * 2 // 3),
                         (size, size)], fill="#54a69c")
        elif kind != "background":
            raise ValueError("Unknown sample")
    stream = BytesIO()
    if kind in {"scene", "mask", "background"} and image.mode != "RGB":
        image = image.convert("RGB")
    image.save(stream, format="PNG")
    return base64.b64encode(stream.getvalue()).decode("ascii")


def synthetic_response(payload: dict) -> dict:
    config = payload.get("generationConfig", {}).get("imageConfig", {})
    parts = payload["contents"][0]["parts"]
    words = " ".join(item.get("text", "") for item in parts).lower()
    task = config.get("task")
    outputs = []

    def image(kind: str, size: int = 1024) -> None:
        outputs.append({"inlineData": {"mimeType": "image/png", "data": sample_png(kind, size)}})

    if task == "SVG_LAYERING":
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">'
            '<g id="landscape"><image width="1024" height="1024" href="data:image/png;base64,'
            + sample_png("scene") + '"/></g><g id="caption"><text x="80" y="912" '
            'font-size="76" fill="white">CONJURE</text></g></svg>'
        )
        outputs.append({"inlineData": {"mimeType": "image/svg+xml",
                                       "data": base64.b64encode(svg.encode()).decode("ascii")}})
        image("poster")
    elif task == "UPSCALE":
        if any("text" in item for item in parts) or "aspectRatio" in config:
            raise ValueError("Upscale received text or aspect ratio")
        image("scene", {"4K": 4096, "8K": 8192}.get(config.get("imageSize"), 2048))
    elif "decompose" in words and "layers" in words:
        for part in ("background", "disc", "peak"):
            image(part)
    elif config.get("background") == "TRANSPARENT":
        image("disc")
    elif any(item.get("imageMetadata", {}).get("referenceType") == "MASK" for item in parts):
        image("edited")
    elif "relative depth map" in words:
        image("depth")
    elif "surface normal map" in words:
        image("normals")
    elif "segmentation" in words:
        image("mask")
    else:
        image("scene", {"2K": 2048, "4K": 4096, "8K": 8192}.get(config.get("imageSize"), 1024))
    return {
        "candidates": [{"finishReason": "STOP", "content": {"role": "model", "parts": outputs}}],
        "modelVersion": "offline-nano-banana-3", "usageMetadata": {"totalTokenCount": 0},
    }
