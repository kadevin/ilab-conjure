from __future__ import annotations

import base64
import contextlib
from io import BytesIO, StringIO
import json
from pathlib import Path
import runpy
import struct
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

from codex_image.providers.result_assets import AssetLoadError, load_response_asset
from codex_image.svg_validation import inspect_static_svg
from codex_image.webui.layer_export import write_layered_psd
from codex_image.webui.task_index import project_task_generation_snapshot


ROOT = Path(__file__).resolve().parents[1]
PROBE = ROOT / "scripts" / "check-nano-banana-3.py"


class NanoBananaExportTests(unittest.TestCase):
    def test_layered_psd_retains_hidden_planes_and_matches_composited_paint_order(self):
        with TemporaryDirectory() as tmp:
            layers = []
            for index, color in enumerate(["navy", "orange", "teal"], 1):
                path = Path(tmp) / f"{index}.png"
                image = Image.new("RGBA", (5, 3), color)
                if index != 1:
                    image.putpixel((0, 0), (0, 0, 0, 0))
                image.save(path)
                layers.append(({"index": index, "role": "layer" if index > 1 else "background"}, path))
            stream = BytesIO()
            write_layered_psd(stream, layers, order="1,3,2", hidden="1")
            raw = stream.getvalue()
            self.assertEqual(raw[:4], b"8BPS")
            self.assertEqual(struct.unpack_from(">h", raw, 42), (-3,))
            self.assertEqual(raw[44 + 18 + 4 * 6 + 8 + 2] & 2, 2)  # Background visibility flag.
            with Image.open(stream) as psd:
                self.assertEqual(psd.size, (5, 3))
                self.assertEqual(psd.mode, "RGBA")
                self.assertEqual([row[0] for row in psd.layers], ["Background", "Layer 3", "Layer 2"])
                self.assertEqual(psd.getpixel((0, 0)), (0, 0, 0, 0))
                self.assertEqual(psd.getpixel((1, 1)), (255, 165, 0, 255))
                # Pillow initially reports frame 1 for the merged composite.
                psd.seek(2)
                self.assertEqual(psd.getpixel((1, 1))[:3], (0, 128, 128))
                psd.seek(1)
                self.assertEqual(psd.getpixel((1, 1))[:3], (0, 0, 128))
            for order, hidden in [("1,1,3", ""), ("3,2", ""), ("", "4"), ("", "1,2,3"), ("", "2,2")]:
                with self.subTest(order=order, hidden=hidden), self.assertRaises(ValueError):
                    write_layered_psd(BytesIO(), layers, order=order, hidden=hidden)
            Image.new("RGB", (4, 3)).save(layers[-1][1])
            with self.assertRaisesRegex(ValueError, "dimensions"):
                write_layered_psd(BytesIO(), layers)

    def test_embedded_svg_requires_explicit_opt_in_and_valid_static_raster(self):
        stream = BytesIO()
        Image.new("RGB", (5, 3), "teal").save(stream, "PNG")
        png = "data:image/png;base64," + base64.b64encode(stream.getvalue()).decode()
        def svg(source, *, count=1, extra=""):
            return ('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="3">'
                    + f'<image href="{source}" {extra}/>' * count + "</svg>").encode()
        item = {"mimeType": "image/svg+xml", "b64_json": base64.b64encode(svg(png)).decode()}
        for flags in ({}, {"allow_svg": True}, {"allow_embedded_raster": True}):
            with self.assertRaises(AssetLoadError):
                load_response_asset(item, **flags)
        asset = load_response_asset(item, allow_svg=True, allow_embedded_raster=True)
        self.assertEqual(asset.image_bytes, svg(png))
        for bad in [
            svg("https://invalid.example/image.png"), svg(png.replace("png", "jpeg")),
            svg(png, extra='onload="alert(1)"'), svg(png, count=33),
            svg("data:image/svg+xml;base64,PHN2Zy8+"), svg("data:image/png;base64,ZmFrZQ=="),
            svg(png, extra='xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#x"'),
        ]:
            with self.assertRaises(ValueError):
                inspect_static_svg(bad, allow_embedded_raster=True)

    def test_selective_size_limit_does_not_allow_animations_or_change_other_results(self):
        stream = BytesIO()
        Image.new("RGB", (3, 3), "navy").save(
            stream, "GIF", save_all=True, append_images=[Image.new("RGB", (3, 3), "orange")],
        )
        item = {"b64_json": base64.b64encode(stream.getvalue()).decode()}
        self.assertEqual(load_response_asset(item).mime_type, "image/gif")
        with self.assertRaises(AssetLoadError):
            load_response_asset(item, large_image=True)
        stream = BytesIO()
        Image.new("RGB", (5, 3)).save(stream, "PNG")
        encoded = {"b64_json": base64.b64encode(stream.getvalue()).decode()}
        with patch("codex_image.providers.result_assets.MAX_ASSET_BYTES", 32):
            with self.assertRaises(AssetLoadError):
                load_response_asset(encoded)
            self.assertEqual(load_response_asset(encoded, large_image=True).width, 5)

    def test_summary_only_includes_the_operation_not_cloud_state(self):
        task = {"canonical_model_id": "nano-banana-3", "requested_parameters": {
            "gemini.task": "layers", "gemini.previous_interaction_id": "private", "gemini.store_interaction": True,
        }}
        self.assertEqual(project_task_generation_snapshot(task)["requested_parameters"], {"gemini.task": "layers"})
        self.assertNotIn("requested_parameters", project_task_generation_snapshot({**task, "canonical_model_id": "nano-banana-2"}))

    def test_probe_offline_all_cases_even_with_credentials_in_environment(self):
        for options in ([], ["--vertex-project", "example-project"]):
            out = StringIO()
            with (
                self.subTest(options=options),
                patch.object(sys, "argv", [str(PROBE), *options]),
                patch("socket.socket.connect", side_effect=AssertionError("Network disabled")),
                patch("socket.getaddrinfo", side_effect=AssertionError("DNS disabled")),
                patch("getpass.getpass", side_effect=AssertionError("Unexpected prompt")),
                patch.dict("os.environ", {"GEMINI_API_KEY": "secret-test", "CONJURE_VERTEX_ACCESS_TOKEN": "secret-test"}),
                contextlib.redirect_stdout(out),
            ):
                probe = runpy.run_path(str(PROBE))
                self.assertEqual(probe["main"](), 0)
            self.assertNotIn("secret-test", out.getvalue())
            self.assertNotIn("data:image", out.getvalue())
            report = json.loads(out.getvalue())
            self.assertEqual(report["mode"], "offline")
            self.assertEqual(len(report["checks"]), 6)
            self.assertEqual({check["result"] for check in report["checks"]}, {"pass"})
            mask = next(item for item in report["checks"] if item["case"] == "mask")
            self.assertEqual(mask["outside_changed_pixels"], 0)

    def test_probe_rejects_implicit_billable_cases_and_invalid_target_before_credentials(self):
        probe = runpy.run_path(str(PROBE))
        for args in (["--live"], ["--live", "--case", "standard", "--vertex-project", "../bad"]):
            with (
                self.subTest(args=args), patch.object(sys, "argv", [str(PROBE), *args]),
                patch("getpass.getpass", side_effect=AssertionError("Unexpected prompt")),
                contextlib.redirect_stderr(StringIO()), self.assertRaises(SystemExit) as error,
            ):
                probe["main"]()
            self.assertEqual(error.exception.code, 2)
