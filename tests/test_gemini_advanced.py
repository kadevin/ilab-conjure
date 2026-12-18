from __future__ import annotations

import asyncio
import base64
from contextlib import chdir
from dataclasses import asdict, replace
import io
import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from codex_image.generation.catalog import get_model_manifest
from codex_image.generation.errors import GenerationProviderError
from codex_image.generation.service import redacted_protocol_request
from codex_image.generation.types import GenerationCommand, ImageInput
from codex_image.providers.contracts import ExecutionPlan, ProviderConnection, ProviderModelBinding
from codex_image.providers.registry import default_registry
from codex_image.webui.auth_routing import _api_client_from_settings
from codex_image.webui.provider_model_discovery import ModelDiscoveryError, _discovery_connection
from codex_image.webui.provider_responses import response_record
from codex_image.webui.provider_settings import ProviderSettings
from codex_image.webui.queue_runtime import _validated_snapshot_plan
from tests.helpers import FakeResponse, FakeTransport, TEST_PNG_BASE64, TEST_PNG_BYTES


VERTEX = "https://aiplatform.googleapis.com/v1/projects/example-id/locations/global/publishers/google"
GEMINI = "https://generativelanguage.googleapis.com/v1beta"
MODEL = get_model_manifest("nano-banana-3")
IMAGE = {"type": "image", "mime_type": "image/png", "data": TEST_PNG_BASE64}
REPLY = {"id": "turn_2", "status": "completed", "steps": [
    {"type": "user_input", "content": [IMAGE]},
    {"type": "thought", "content": [IMAGE]},
    {"type": "model_output", "content": [{"type": "text", "text": "done"}, IMAGE]},
], "usage": {"total_tokens": 71}}


def plan_for(*, vertex=False, params=None, prompt="draw", images=(), mask=None):
    profile = "gemini_vertex_generate_content" if vertex else "gemini_interactions"
    codec_id = "gemini_generate_content_image_config" if vertex else "gemini_interactions_image"
    binding = ProviderModelBinding("b1", "p1", MODEL.id, MODEL.official_model_id, profile, codec_id,
                                   frozenset({"generate", "edit"}))
    provider = ProviderConnection("p1", "Google", VERTEX if vertex else GEMINI,
                                  "test-access-token" if vertex else "test-api-key", 1, (binding,))
    command = GenerationCommand(
        "edit" if images else "generate", MODEL.id, "p1", prompt, params or {},
        image_inputs=tuple(ImageInput(image) for image in images), mask_image=mask,
    )
    request = default_registry().codec(codec_id).encode(command, MODEL, binding)
    return ExecutionPlan(command, MODEL, provider, binding, request)


def execute(plan, reply=REPLY):
    transport = FakeTransport([FakeResponse(200, json.dumps(reply).encode())])
    result = default_registry(transport=transport).protocol(plan.binding.protocol_profile).execute(plan)
    return result, transport.requests[0]


def solid_png(color="white"):
    out = io.BytesIO()
    Image.new("RGB", (512, 512), color).save(out, "PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()


class GeminiAdvancedTests(unittest.TestCase):
    def test_vertex_custom_size_uses_only_bearer(self):
        plan = plan_for(vertex=True, params={"canvas.resolution": "custom", "canvas.custom_size": "1232x1024"})
        reply = {"candidates": [{"content": {"parts": [{"inline_data": IMAGE}]}}]}
        result, request = execute(plan, reply)
        self.assertEqual(result.assets[0].image_bytes, TEST_PNG_BYTES)
        self.assertEqual(request["headers"]["Authorization"], "Bearer test-access-token")
        self.assertNotIn("x-goog-api-key", request["headers"])
        self.assertEqual(request["url"], VERTEX + "/models/gemini-nano-banana-3:generateContent")
        self.assertEqual(json.loads(request["body"])["generationConfig"]["imageConfig"]["imageSize"], "1232x1024")

    def test_invalid_destinations_never_touch_transport(self):
        transport = FakeTransport([])
        for vertex, bad_urls in (
            (True, [GEMINI, VERTEX.replace("global", "us-east1"), VERTEX.replace("https", "http"),
                    VERTEX.replace(".com", ".com.attacker.test"), VERTEX + "?extra", VERTEX + "/../other"]),
            (False, [VERTEX, GEMINI + "/proxy", GEMINI.replace(".com", ".com@relay.test")]),
        ):
            plan = plan_for(vertex=vertex)
            protocol = default_registry(transport=transport).protocol(plan.binding.protocol_profile)
            for url in bad_urls:
                with self.subTest(url=url), self.assertRaises(GenerationProviderError):
                    protocol.execute(replace(plan, provider=replace(plan.provider, base_url=url)))
            with self.assertRaises(GenerationProviderError):
                protocol.execute(replace(plan, protocol_request=replace(plan.protocol_request, path="/models")))
        self.assertFalse(transport.requests)

    def test_interactions_default_no_store_and_model_steps_only(self):
        result, request = execute(plan_for())
        self.assertFalse(json.loads(request["body"])["store"])
        self.assertNotIn("interaction_id", result.provider_metadata)
        self.assertEqual(request["url"], GEMINI + "/interactions")
        self.assertEqual(request["headers"]["Api-Revision"], "2026-05-20")
        self.assertEqual(request["headers"]["x-goog-api-key"], "test-api-key")
        self.assertNotIn("Authorization", request["headers"])
        self.assertEqual(result.text_parts, ("done",))
        self.assertEqual(len(result.assets), 1)
        self.assertEqual(result.usage, {"total_tokens": 71})
        for reply in ({"steps": [{"type": "user_input", "content": [IMAGE]}]}, {**REPLY, "status": "failed"}):
            with self.assertRaises(GenerationProviderError):
                execute(plan_for(), reply)

    def test_opt_in_followup_and_tools(self):
        plan = plan_for(params={
            "gemini.store_interaction": True, "gemini.previous_interaction_id": "turn_1",
            "gemini.background": "transparent", "canvas.resolution": "4K", "gemini.thinking": "high",
            "gemini.google_search": True, "output.count": 2,
            "gemini.safety_settings": {"HARM_CATEGORY_HARASSMENT": "BLOCK_ONLY_HIGH"},
        })
        search = {
            "type": "google_search_result",
            "result": [{"url": "https://example.org", "title": "Reference"}],
            "search_suggestions": "<div>Sources</div>",
        }
        result, request = execute(plan, {**REPLY, "steps": [search, *REPLY["steps"]]})
        self.assertEqual(result.provider_metadata["grounding"], [{
            "rendered_content": "<div>Sources</div>",
            "sources": [{"page_uri": "https://example.org", "title": "Reference"}],
        }])
        body = json.loads(request["body"])
        self.assertTrue(body["store"])
        self.assertEqual(body["previous_interaction_id"], "turn_1")
        self.assertEqual(body["generation_config"], {"thinking_level": "high"})
        self.assertEqual(body["tools"], [{"type": "google_search", "search_types": ["web_search"]}])
        self.assertEqual(body["safety_settings"], [{"type": "harassment", "threshold": "block_only_high"}])
        self.assertEqual(body["response_format"], {
            "type": "image", "image_size": "4K", "mime_type": "image/png", "background": "transparent",
        })
        self.assertEqual(plan.protocol_request.repeat_count, 2)
        self.assertEqual(result.provider_metadata["interaction_id"], "turn_2")
        with self.assertRaises(ValueError):
            plan_for(params={"gemini.previous_interaction_id": "turn_1"})

    def test_mask_and_upscale_and_svg(self):
        image = solid_png("red")
        mask = solid_png()
        plan = plan_for(images=(image,), mask=mask)
        parts = plan.protocol_request.json_body["input"]
        self.assertEqual([item["annotations"][0]["reference_type"] for item in parts[:2]], ["base_image", "mask"])
        self.assertEqual(parts[-1], {"type": "text", "text": "draw"})
        self.assertNotIn(mask.split(",")[1], json.dumps(redacted_protocol_request(plan).json_body))
        upscale = plan_for(images=(image,), prompt="", params={"gemini.task": "upscale"}).protocol_request.json_body
        self.assertEqual(len(upscale["input"]), 1)
        self.assertEqual(upscale["generation_config"], {"image_config": {"task": "upscale"}})
        self.assertEqual(upscale["response_format"]["image_size"], "2K")
        svg = plan_for(params={"gemini.task": "svg"}).protocol_request.json_body
        self.assertEqual(svg["generation_config"]["image_config"]["task"], "svg_layering")
        self.assertEqual(svg["response_modalities"], ["text", "image"])

    def test_raw_log_has_no_image_data_or_interaction_id(self):
        record = response_record(FakeResponse(200, json.dumps(REPLY).encode()), {"url": GEMINI + "/interactions"})
        self.assertNotIn(TEST_PNG_BASE64, json.dumps(record))
        self.assertNotIn("turn_2", json.dumps(record))

    def test_queue_keeps_injected_transport_and_separate_conversation_ids(self):
        from fastapi.testclient import TestClient
        from tests.test_webui_provider_routing import WebUIProviderRoutingTests

        plan = plan_for()
        provider = asdict(plan.provider)
        provider["bindings"] = [{**asdict(plan.binding), "operations": ["generate", "edit"]}]
        settings = {"providers": [provider], "schema_version": 2, "default_provider_by_model": {MODEL.id: "p1"}}
        transport = FakeTransport([
            FakeResponse(200, json.dumps({**REPLY, "id": turn}).encode())
            for turn in ("turn-A", "turn-B", "turn-C")
        ])
        with tempfile.TemporaryDirectory() as directory, chdir(directory), patch(
            "socket.socket.connect", side_effect=AssertionError("Unexpected network connection")
        ), patch("socket.getaddrinfo", side_effect=AssertionError("Unexpected DNS lookup")):
            app = WebUIProviderRoutingTests()._app(Path(directory), api_settings=settings)
            client = TestClient(app)

            def generate(params):
                response = client.post("/api/generate", data={
                    "prompt": "synthetic test", "canonical_model_id": MODEL.id, "provider_id": "p1",
                    "parameters_json": json.dumps({"gemini.store_interaction": True, **params}),
                })
                self.assertEqual(response.status_code, 200)
                task_id = response.json()["task"]["task_id"]
                asyncio.run(app.state.queue_manager.run_available_once())
                task = client.get(f"/api/tasks/{task_id}").json()["task"]
                self.assertEqual(task["status"], "completed")
                return [output["tool_usage"]["provider_metadata"]["interaction_id"] for output in task["outputs"]]

            with patch.object(app.state.ctx.network_egress_manager, "transport", return_value=transport):
                turns = generate({"output.count": 2})
                self.assertEqual(turns, ["turn-A", "turn-B"])
                self.assertEqual(generate({"gemini.previous_interaction_id": turns[1]}), ["turn-C"])
            self.assertEqual(len(transport.requests), 3)
            self.assertEqual(json.loads(transport.requests[2]["body"])["previous_interaction_id"], "turn-B")

    def test_saved_token_cannot_be_reused_for_different_auth(self):
        vertex = plan_for(vertex=True)
        with tempfile.TemporaryDirectory() as directory:
            store = ProviderSettings(Path(directory) / "test.json")
            provider = asdict(vertex.provider)
            provider["bindings"] = [{**asdict(vertex.binding), "operations": ["generate", "edit"]}]
            settings = {"providers": [provider], "schema_version": 2, "default_provider_by_model": {MODEL.id: "p1"}}
            store.write(settings)
            saved = store.read()
            with self.assertRaisesRegex(ValueError, "Vertex OAuth"):
                _api_client_from_settings(store.provider_settings())
            with self.assertRaises(ModelDiscoveryError):
                _discovery_connection({"base_url": VERTEX, "protocol": "gemini", "provider_id": "p1"}, saved)
            provider.pop("api_key")
            provider["base_url"] = GEMINI
            provider["preserve_api_key_on_origin_change"] = True
            provider["bindings"] = [{**asdict(plan_for().binding), "operations": ["generate", "edit"]}]
            with self.assertRaisesRegex(ValueError, "api_key_required"):
                store.write(settings)
            with self.assertRaisesRegex(ValueError, "api_key_required"):
                store.replace_snapshot({**settings, "providers": [{**provider, "api_key": vertex.provider.api_key}]})
            snapshot = {"provider_id": "p1", "provider_base_url": VERTEX, "protocol_profile": "gemini_generate_content"}
            with self.assertRaises(GenerationProviderError):
                _validated_snapshot_plan(SimpleNamespace(api_settings=store), {"generation_snapshot": snapshot},
                                         registry=default_registry())
            self.assertNotIn(vertex.provider.api_key, json.dumps(store.public_settings()))


if __name__ == "__main__":
    unittest.main()
