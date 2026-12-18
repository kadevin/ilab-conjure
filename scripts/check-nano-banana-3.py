#!/usr/bin/env python3
"""Offline by default. Opt in to a billable probe using only synthetic inputs."""
from __future__ import annotations

import argparse
import base64
import getpass
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import time

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from codex_image.generation.errors import GenerationProviderError
from codex_image.generation.types import GenerationCommand, ImageInput
from codex_image.http import HTTPResponse, UrllibTransport
from codex_image.providers.contracts import ProviderConnection, ProviderModelBinding
from codex_image.providers.gemini_advanced import valid_vertex_base_url
from codex_image.providers.registry import default_registry
from codex_image.webui.generation_request import preview_generation_command
from scripts.nano_banana_fixture import sample_png, synthetic_response

MODEL = "gemini-nano-banana-3"
CASES = ("standard", "transparent", "mask", "layers", "svg", "upscale", "8k")


class ProbeTransport:
    def __init__(self, live: bool):
        self.live = live
        self.status = None

    def request(self, *, method, url, headers, body) -> HTTPResponse:
        if self.live:
            response = UrllibTransport(timeout=600).request(method=method, url=url, headers=headers, body=body)
        else:
            response = HTTPResponse(200, json.dumps(synthetic_response(json.loads(body))).encode(), {})
        self.status = response.status
        return response


def _file(kind: str) -> str:
    return "data:image/png;base64," + sample_png(kind)


def _alpha(data: bytes) -> bool:
    with Image.open(BytesIO(data)) as image:
        low, high = image.convert("RGBA").getchannel("A").getextrema()
        return low < 255 and high > 0


def _check_mask(data: bytes) -> dict:
    with Image.open(BytesIO(data)) as image:
        if image.size != (1024, 1024):
            return {"same_size": False}
        with Image.open(BytesIO(base64.b64decode(sample_png("scene")))) as original:
            red, green, blue = ImageChops.difference(original.convert("RGB"), image.convert("RGB")).split()
            delta = ImageChops.lighter(ImageChops.lighter(red, green), blue)
        with Image.open(BytesIO(base64.b64decode(sample_png("mask")))) as mask:
            region = mask.convert("L")
            return {
                "same_size": True,
                "outside_changed_pixels": sum(delta.histogram(ImageChops.invert(region))[1:]),
                "inside_changed_pixels": sum(delta.histogram(region)[1:]),
            }


def probe(case: str, provider: ProviderConnection, *, live: bool) -> dict:
    edit = case in {"mask", "layers", "upscale"}
    prompts = {
        "standard": "Draw a peach-colored sun above a teal mountain on navy blue.",
        "transparent": "Draw a single isolated orange disc on a transparent background.",
        "mask": "Change the sun from orange to pink, keeping the mountain unchanged.",
        "layers": "Separate the sky, the sun and the mountain into three images.",
        "svg": 'Create a layered poster with editable text "CONJURE" and a mountain.',
        "upscale": "",
        "8k": "Draw a peach-colored sun above a teal mountain on navy blue.",
    }
    params = {
        "gemini.task": case if case in {"layers", "svg", "upscale"} else "standard",
        "canvas.resolution": {"upscale": "2K", "8k": "8K"}.get(case, "1K"),
        "output.count": 1,
    }
    if case == "transparent":
        params["gemini.background"] = "transparent"
    if case == "8k":
        params["canvas.aspect_ratio"] = "1:1"
    command = GenerationCommand(
        operation="edit" if edit else "generate", canonical_model_id="nano-banana-3",
        provider_id=provider.id, prompt=prompts[case], parameters=params,
        image_inputs=(ImageInput(_file("scene")),) if edit else (),
        mask_image=_file("mask") if case == "mask" else None,
    )
    transport = ProbeTransport(live)
    report = {"case": case, "result": "fail"}
    start = time.monotonic()
    try:
        plan = preview_generation_command(command, codex_mode="images", provider_connections=[provider])
        result = default_registry(transport=transport).protocol(plan.binding.protocol_profile).execute(plan)
        asset = result.assets[0]
        report.update(mime=asset.mime_type, width=asset.width, height=asset.height,
                      files=[{"role": file.role, "format": file.format, "width": file.width, "height": file.height}
                             for file in asset.attachments])
        passed = len(result.assets) == 1 and not asset.attachment_warning
        if case == "transparent":
            report["alpha"] = _alpha(asset.image_bytes)
            passed &= asset.mime_type == "image/png" and report["alpha"]
        elif case == "layers":
            passed &= (len(asset.attachments) >= 2 and asset.attachments[0].role == "background"
                       and all(a.role == "layer" and _alpha(a.image_bytes) for a in asset.attachments[1:]))
        elif case == "svg":
            passed &= (asset.mime_type == "image/png" and any(a.role == "svg" for a in asset.attachments))
        elif case == "mask":
            report.update(_check_mask(asset.image_bytes))
            passed &= report["same_size"] and report.get("inside_changed_pixels", 0) > 0
        elif case == "upscale":
            passed &= (asset.width, asset.height) == (2048, 2048)
        elif case == "8k":
            passed &= (asset.width, asset.height) == (8192, 8192)
        if passed:
            report["result"] = "pass"
            if case == "mask" and report.get("outside_changed_pixels", 0):
                report["result"] = "review"
    except GenerationProviderError as exc:
        report["error"] = exc.detail.code
    except (KeyError, ValueError, IndexError, OSError, RuntimeError):
        report["error"] = "invalid_response_or_request"
    report.update(http=transport.status, seconds=round(time.monotonic() - start, 2))
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Send billable requests to Google. No automatic retry.")
    parser.add_argument("--case", action="append", choices=CASES, help="Repeat to run multiple cases.")
    parser.add_argument("--vertex-project", help="Use a Vertex global project with an OAuth access token.")
    args = parser.parse_args()
    if args.live and not args.case:
        parser.error("--live requires explicit --case selection; layers and SVG may incur multiple image charges")
    vertex = bool(args.vertex_project)
    base = "https://generativelanguage.googleapis.com/v1beta"
    if vertex:
        base = f"https://aiplatform.googleapis.com/v1/projects/{args.vertex_project}/locations/global/publishers/google"
        if not valid_vertex_base_url(base):
            parser.error("Invalid project ID")
    key = "offline"
    if args.live:
        name = "CONJURE_VERTEX_ACCESS_TOKEN" if vertex else "GEMINI_API_KEY"
        key = os.environ.get(name, "").strip() or getpass.getpass(f"{name} (hidden): ").strip()
        if not key:
            parser.error("A credential is required for live requests")
    binding = ProviderModelBinding(
        "probe", "probe", "nano-banana-3", MODEL,
        "gemini_vertex_generate_content" if vertex else "gemini_generate_content",
        "gemini_generate_content_image_config" if vertex else "gemini_generate_content_image",
        frozenset({"generate", "edit"}),
    )
    provider = ProviderConnection("probe", "Probe", base, key, 1, (binding,))
    reports = []
    for case in dict.fromkeys(args.case or CASES[:-1]):
        report = probe(case, provider, live=args.live)
        reports.append(report)
        if report.get("http") in (401, 403, 429):
            break
    print(json.dumps({"mode": "live" if args.live else "offline", "model": MODEL,
                      "protocol": binding.protocol_profile, "checks": reports}, indent=2))
    return int(any(item["result"] == "fail" for item in reports))


if __name__ == "__main__":
    raise SystemExit(main())
