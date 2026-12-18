from __future__ import annotations

import asyncio
import base64
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from codex_image.generation import GeneratedAsset, GenerationCommand, GenerationResult, ImageInput, get_model_manifest
from codex_image.generation.snapshot import generation_snapshot
from codex_image.providers import ProviderConnection, ProviderModelBinding, default_registry
from codex_image.webui.generation_request import preview_generation_command
from codex_image.webui.provider_validation import validate_v2_payload

MODEL = "nano-banana-3"
NATIVE = ("gemini_generate_content", "gemini_generate_content_image")
CONFIG = ("gemini_generate_content", "gemini_generate_content_image_config")
VERTEX = ("gemini_vertex_generate_content", CONFIG[1])
INTERACTIONS = ("gemini_interactions", "gemini_interactions_image")
VERTEX_URL = "https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/google"
DEVELOPER_URL = "https://generativelanguage.googleapis.com/v1beta"


def _png(size=(512, 512), color="white", *, rotate=False):
    buf = BytesIO()
    image = Image.new("RGBA", size, color)
    if rotate:
        exif = Image.Exif()
        exif[274] = 6
        image.save(buf, format="PNG", exif=exif)
    else:
        image.save(buf, format="PNG")
    return buf.getvalue()


def _url(*args, **kwargs):
    return "data:image/png;base64," + base64.b64encode(_png(*args, **kwargs)).decode("ascii")


def _settings(pair=NATIVE, model=MODEL, base_url=DEVELOPER_URL):
    return {
        "schema_version": 2, "active_provider_id": "relay",
        "default_provider_by_model": {model: "relay"},
        "providers": [{
            "id": "relay", "name": "Relay", "base_url": base_url, "api_key": "synthetic-only",
            "concurrency": 2, "bindings": [{
                "id": "b", "canonical_model_id": model, "remote_model_id": "gemini-nano-banana-3",
                "protocol_profile": pair[0], "parameter_codec": pair[1], "operations": ["generate", "edit"],
            }],
        }],
    }


def _plan(params, pair=NATIVE, *, prompt="a landscape", images=(), mask=None):
    binding = ProviderModelBinding(
        "b", "relay", MODEL, "gemini-nano-banana-3", *pair, frozenset({"generate", "edit"}),
    )
    provider = ProviderConnection(
        "relay", "Relay", VERTEX_URL if pair == VERTEX else DEVELOPER_URL, "synthetic", 1, (binding,),
    )
    command = GenerationCommand(
        "edit" if images else "generate", MODEL, "relay", prompt, params,
        image_inputs=tuple(ImageInput(item) for item in images), mask_image=mask,
    )
    return preview_generation_command(command, codex_mode="images", provider_connections=[provider])


class NanoBanana3Tests(unittest.TestCase):
    def test_catalog_and_provider_compatibility(self):
        model = get_model_manifest(MODEL)
        self.assertEqual(model.official_model_id, "gemini-nano-banana-3")
        self.assertEqual(model.parameter("canvas.aspect_ratio").default, "auto")
        self.assertEqual(model.parameter("canvas.resolution").allowed_values, ("1K", "2K", "4K", "8K", "custom"))
        self.assertEqual(model.input_constraints.max_images, 14)
        self.assertTrue(model.input_constraints.supports_mask)
        self.assertFalse(get_model_manifest("nano-banana-2.1").input_constraints.supports_mask)
        for pair, url in ((VERTEX, VERTEX_URL), (INTERACTIONS, DEVELOPER_URL)):
            validate_v2_payload(_settings(pair, base_url=url))
            with self.assertRaisesRegex(ValueError, "unsupported_protocol_model"):
                validate_v2_payload(_settings(pair, model="nano-banana-pro", base_url=url))
            with self.assertRaisesRegex(ValueError, "invalid_.*base_url"):
                validate_v2_payload(_settings(pair, base_url="https://relay.example/v1"))

    def test_both_generate_content_codecs_map_native_options(self):
        for codec in (NATIVE, CONFIG):
            with self.subTest(codec=codec):
                request = _plan({
                    "canvas.aspect_ratio": "auto", "canvas.resolution": "8K", "output.count": 4,
                    "gemini.background": "transparent", "gemini.thinking": "high",
                    "gemini.google_search": True,
                    "gemini.safety_settings": {"HARM_CATEGORY_HARASSMENT": "OFF"},
                }, codec).protocol_request
                self.assertEqual(request.repeat_count, 4)
                self.assertEqual(request.path, "/models/gemini-nano-banana-3:generateContent")
                body = request.json_body
                config = body["generationConfig"]
                self.assertNotIn("responseFormat", config)
                self.assertEqual(config["candidateCount"], 1)
                self.assertEqual(config["imageConfig"], {"background": "TRANSPARENT", "imageSize": "8K"})
                self.assertEqual(config["thinkingConfig"], {"thinkingLevel": "HIGH"})
                self.assertEqual(body["tools"], [{"googleSearch": {"searchTypes": {"webSearch": {}}}}])
                self.assertEqual(body["safetySettings"], [{"category": "HARM_CATEGORY_HARASSMENT", "threshold": "OFF"}])

    def test_vertex_only_dimensions_and_png_options(self):
        params = {"canvas.resolution": "custom", "canvas.custom_size": "1536x768", "gemini.background": "transparent"}
        image = _plan(params, VERTEX).protocol_request.json_body["generationConfig"]["imageConfig"]
        self.assertEqual(image["imageSize"], "1536x768")
        self.assertNotIn("aspectRatio", image)
        self.assertEqual(image["imageOutputOptions"], {"mimeType": "image/png"})
        with self.assertRaisesRegex(ValueError, "vertex_required"):
            _plan(params)
        for value in ("0x0", "64x64", "1000x100", "4800x580", "2049x2049", "10.5x1500", "1x2x3"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "custom_size"):
                _plan({**params, "canvas.custom_size": value}, VERTEX)
        with self.assertRaisesRegex(ValueError, "custom_size"):
            _plan({**params, "canvas.aspect_ratio": "2:3"}, VERTEX)

    def test_presets_require_images_and_do_not_invent_task_enums(self):
        image = _url()
        for task, phrase in (("layers", "full-canvas layers"), ("depth", "depth map"),
                             ("normals", "normal map"), ("segmentation", "segmentation mask")):
            params = {"gemini.task": task}
            with self.subTest(task=task):
                with self.assertRaisesRegex(ValueError, "image_required"):
                    _plan(params)
                body = _plan(params, images=(image,), prompt="").protocol_request.json_body
                self.assertNotIn("task", body["generationConfig"]["imageConfig"])
                self.assertIn(phrase, body["contents"][0]["parts"][-1]["text"])
                with self.assertRaisesRegex(ValueError, "single_output"):
                    _plan({**params, "output.count": 2}, images=(image,))
        with self.assertRaisesRegex(ValueError, "layer_resolution"):
            _plan({"gemini.task": "layers", "canvas.resolution": "4K"}, images=(image,))
        with self.assertRaisesRegex(ValueError, "layer_background"):
            _plan({"gemini.task": "layers", "gemini.background": "transparent"}, images=(image,))

    def test_svg_and_upscale_task_fields_and_exclusions(self):
        image = _url()
        for images in ((), (image,)):
            body = _plan({"gemini.task": "svg"}, images=images).protocol_request.json_body
            self.assertEqual(body["generationConfig"]["imageConfig"]["task"], "SVG_LAYERING")
        upscale = {"gemini.task": "upscale", "canvas.resolution": "4K"}
        body = _plan(upscale, images=(image,), prompt="").protocol_request.json_body
        self.assertEqual(body["generationConfig"]["imageConfig"], {"task": "UPSCALE", "imageSize": "4K"})
        self.assertNotIn("thinkingConfig", body["generationConfig"])
        self.assertEqual([list(part) for part in body["contents"][0]["parts"]], [["inlineData"]])
        for task in ("svg", "upscale"):
            with self.assertRaisesRegex(ValueError, "task_conflict"):
                _plan({"gemini.task": task, "gemini.google_search": True}, images=(image,))
            with self.assertRaisesRegex(ValueError, "task_conflict"):
                _plan({"gemini.task": task}, images=(image,), mask=image)
        with self.assertRaisesRegex(ValueError, "upscale_options"):
            _plan(upscale, images=(image,))
        with self.assertRaisesRegex(ValueError, "upscale_single_image"):
            _plan(upscale, images=(image, image), prompt="")
        for extra in ({"canvas.aspect_ratio": "1:1"}, {"canvas.resolution": "1K"}):
            with self.assertRaisesRegex(ValueError, "upscale_options"):
                _plan({**upscale, **extra}, images=(image,), prompt="")
        upscale["canvas.resolution"] = "8K"
        with self.assertRaisesRegex(ValueError, "upscale_8k_source"):
            _plan(upscale, images=(_url((1920, 1080)),), prompt="")
        _plan(upscale, images=(_url((2048, 2048)),), prompt="")

    def test_mask_validates_orientation_pixels_and_resolution(self):
        image = _url((640, 512), rotate=True)
        mask = _url((512, 640))
        plan = _plan({}, images=(image, _url()), mask=mask)
        parts = plan.protocol_request.json_body["contents"][0]["parts"]
        self.assertEqual(parts[0]["imageMetadata"], {"referenceType": "BASE_IMAGE"})
        self.assertNotIn("imageMetadata", parts[1])
        self.assertEqual(parts[2]["imageMetadata"], {"referenceType": "MASK"})
        self.assertNotIn(mask.split(",")[1], json.dumps(generation_snapshot(plan)))
        for candidate, error in ((_url(), "dimensions"), (_url((512, 640), "black"), "binary"),
                                  (_url((512, 640), "gray"), "binary"), (_url((512, 640), (255, 255, 255, 0)), "binary")):
            with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                _plan({}, images=(image,), mask=candidate)
        with self.assertRaisesRegex(ValueError, "mask_base_transparency"):
            _plan({}, images=(_url(color=(0, 0, 0, 0)),), mask=_url())
        with self.assertRaisesRegex(ValueError, "mask_canvas"):
            _plan({"canvas.resolution": "4K"}, images=(image,), mask=mask)

    def test_relays_reject_incompatible_options_without_leaking_auto_ratio(self):
        for pair in (("openai_images", "gemini_openai_images"), ("t8_images", "gemini_t8_images"),
                     ("openrouter_images", "gemini_openrouter_images")):
            with self.subTest(pair=pair):
                body = _plan({"canvas.aspect_ratio": "auto"}, pair).protocol_request.json_body
                self.assertNotIn("aspect_ratio", body)
                for option in ({"gemini.background": "transparent"}, {"gemini.task": "svg"},
                               {"canvas.resolution": "8K"}, {"gemini.thinking": "high"}):
                    with self.assertRaisesRegex(ValueError, "native_required"):
                        _plan(option, pair)
                if pair[0] != "openai_images":
                    with self.assertRaisesRegex(ValueError, "relay_options"):
                        _plan({"gemini.google_search": True}, pair)
        with self.assertRaisesRegex(ValueError, "interactions_only"):
            _plan({"gemini.store_interaction": True})


class NanoBanana3QueueTests(unittest.TestCase):
    def setUp(self):
        from tests.test_webui_provider_routing import WebUIProviderRoutingTests

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = WebUIProviderRoutingTests()._app(Path(tmp.name), api_settings=_settings())
        self.client = TestClient(self.app)

    def _post(self, params, *, files=None, prompt=None):
        data = {"canonical_model_id": MODEL, "provider_id": "relay", "parameters_json": json.dumps(params)}
        if prompt is not None:
            data["prompt"] = prompt
        response = self.client.post("/api/edit" if files else "/api/generate", data=data, files=files)
        self.assertEqual(response.status_code, 200, response.text[:500])
        return response.json()["task"]

    def test_no_prompt_upscale_and_missing_mask_does_not_run_unmasked(self):
        from codex_image.webui.queue_runtime import _validated_snapshot_plan
        files = {"images": ("base.png", _png(), "image/png")}
        task = self._post({"gemini.task": "upscale", "canvas.resolution": "2K"}, files=files)
        storage = self.app.state.storage
        plan = _validated_snapshot_plan(self.app.state.ctx, storage.read_metadata(task["task_id"]), registry=default_registry())
        self.assertEqual(list(plan.protocol_request.json_body["contents"][0]["parts"][0]), ["inlineData"])
        files["mask"] = ("mask.png", _png(), "image/png")
        task = self._post({}, prompt="change color", files=files)
        metadata = storage.read_metadata(task["task_id"])
        _validated_snapshot_plan(self.app.state.ctx, metadata, registry=default_registry())
        from codex_image.generation.errors import GenerationProviderError
        with self.assertRaises(GenerationProviderError):
            _validated_snapshot_plan(self.app.state.ctx, {**metadata, "mask_file": None}, registry=default_registry())
        storage.input_path(metadata["mask_file"]).unlink()
        with self.assertRaisesRegex(ValueError, "mask_input_missing"):
            _validated_snapshot_plan(self.app.state.ctx, metadata, registry=default_registry())

    def test_prompt_free_upscale_keeps_actual_size_and_history_operation(self):
        inputs = {"images": ("base.png", _png(), "image/png")}
        task = self._post({"gemini.task": "upscale", "canvas.resolution": "4K"}, files=inputs)
        result = GenerationResult(assets=(GeneratedAsset(_png((1024, 768)), "image/png", width=1024, height=768),))
        with patch("codex_image.providers.gemini.GeminiGenerateContentAdapter.execute", return_value=result):
            asyncio.run(self.app.state.queue_manager.run_available_once())
        stored = self.app.state.storage.read_metadata(task["task_id"])
        self.assertEqual(stored["outputs"][0]["size"], "1024x768")
        self.assertEqual(stored["generation_snapshot"]["requested_parameters"]["canvas.resolution"], "4K")
        item, = self.client.get("/api/task-history/tasks").json()["tasks"]
        self.assertEqual(item["gemini_task"], "upscale")
        self.assertEqual(item["prompt_preview"], "")
        self.assertEqual(item["ratio"], "4:3")
        self.assertEqual(item["size"], "1024x768")

    def test_two_requests_fill_two_slots(self):
        calls = []
        def execute(plan):
            calls.append(plan.protocol_request.json_body["generationConfig"]["candidateCount"])
            data = _png(color="red" if len(calls) == 1 else "blue")
            return GenerationResult(assets=(GeneratedAsset(data, "image/png"),))

        task = self._post({"output.count": 2}, prompt="color")
        with patch("codex_image.providers.gemini.GeminiGenerateContentAdapter.execute", side_effect=execute):
            asyncio.run(self.app.state.queue_manager.run_available_once())
        stored = self.app.state.storage.read_metadata(task["task_id"])
        self.assertEqual(calls, [1, 1])
        self.assertEqual(stored["status"], "completed")
        self.assertEqual(stored["generated_count"], 2)
        self.assertEqual(len(set(stored["output_files"])), 2)
        self.assertEqual({self.app.state.storage.output_path(name).read_bytes() for name in stored["output_files"]},
                         {_png(color="red"), _png(color="blue")})
