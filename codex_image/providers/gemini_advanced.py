"""Google-only Nano Banana 3 transports and the Interactions wire format."""
from __future__ import annotations

import base64
import json
import re
from dataclasses import replace
from typing import Any, Mapping

from codex_image.generation.nano_banana_3 import nano_banana_3_prompt, validate_nano_banana_3
from codex_image.generation.types import GenerationCommand, GenerationResult, ModelManifest

from .codecs.gemini_image import (
    _GeminiImageCodec,
    _decode_data_url,
    _safety_settings,
)
from .contracts import ExecutionPlan, ProtocolRequest, ProviderModelBinding
from .gemini import GeminiGenerateContentAdapter, _http_error


def valid_vertex_base_url(url: str) -> bool:
    return bool(re.fullmatch(
        r"https://aiplatform\.googleapis\.com/v1/projects/(?:[a-z][a-z0-9-]*[a-z0-9]|[0-9]+)"
        r"/locations/global/publishers/google/?", url,
    ))


def valid_interactions_base_url(url: str) -> bool:
    return url.removesuffix("/") == "https://generativelanguage.googleapis.com/v1beta"


class VertexGenerateContentAdapter(GeminiGenerateContentAdapter):
    def _auth_headers(self, plan: ExecutionPlan) -> dict[str, str]:
        if (
            plan.binding.protocol_profile != "gemini_vertex_generate_content"
            or not valid_vertex_base_url(plan.provider.base_url)
            or not re.fullmatch(r"/models/[a-zA-Z0-9_.-]+:generateContent", plan.protocol_request.path)
            or plan.protocol_request.method != "POST"
            or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", plan.provider.api_key)
        ):
            raise _http_error(plan, 400)
        return {"Authorization": f"Bearer {plan.provider.api_key}"}


def _image_input(data_url: str, reference_type: str = "") -> dict[str, Any]:
    mime_type, data = _decode_data_url(data_url)
    image: dict[str, Any] = {
        "type": "image", "mime_type": mime_type, "data": base64.b64encode(data).decode("ascii")
    }
    if reference_type:
        image["annotations"] = [{"type": "image_metadata", "reference_type": reference_type}]
    return image


class GeminiInteractionsImageCodec(_GeminiImageCodec):
    def encode(
        self, command: GenerationCommand, model: ModelManifest, binding: ProviderModelBinding,
    ) -> ProtocolRequest:
        validate_nano_banana_3(command, binding)
        params = command.parameters
        task = params.get("gemini.task", "standard")
        prompt = nano_banana_3_prompt(command)
        inputs = [
            _image_input(image.data_url, "base_image" if command.mask_image and index == 0 else "")
            for index, image in enumerate(command.image_inputs)
        ]
        if command.mask_image:
            inputs.insert(1, _image_input(command.mask_image, "mask"))
        if prompt:
            inputs.append({"type": "text", "text": prompt})

        image_format = {
            "type": "image",
            "image_size": params.get("canvas.resolution", "2K" if task == "upscale" else "1K"),
        }
        ratio = params.get("canvas.aspect_ratio")
        if ratio and ratio != "auto" and task != "upscale":
            image_format["aspect_ratio"] = ratio
        config: dict[str, Any] = {}
        if task in {"svg", "upscale"}:
            config["image_config"] = {"task": "svg_layering" if task == "svg" else "upscale"}
        if task != "upscale":
            config["thinking_level"] = params.get("gemini.thinking", "medium")
        if task not in {"upscale", "layers"}:
            image_format["background"] = params.get("gemini.background", "auto")
        if task not in {"svg", "standard"} or image_format.get("background") == "transparent":
            image_format["mime_type"] = "image/png"

        body: dict[str, Any] = {
            "model": binding.remote_model_id,
            "input": inputs,
            "store": params.get("gemini.store_interaction") is True,
            "response_format": image_format,
            "generation_config": config,
        }
        if task in {"svg", "layers"} or command.mask_image:
            body["response_modalities"] = ["text", "image"]
        previous = params.get("gemini.previous_interaction_id")
        if previous:
            body["previous_interaction_id"] = previous
        if params.get("gemini.google_search") is True:
            body["tools"] = [{"type": "google_search", "search_types": ["web_search"]}]
        safety = []
        for item in _safety_settings(params.get("gemini.safety_settings")):
            if item["threshold"] == "HARM_BLOCK_THRESHOLD_UNSPECIFIED":
                continue
            if item["threshold"] == "BLOCK_NONE":
                raise ValueError("Interactions does not support BLOCK_NONE")
            safety.append({
                "type": item["category"].removeprefix("HARM_CATEGORY_").lower(),
                "threshold": item["threshold"].lower(),
            })
        if safety:
            body["safety_settings"] = safety
        return ProtocolRequest(
            method="POST", path="/interactions", content_type="application/json",
            json_body=body, repeat_count=int(params.get("output.count", 1)),
        )


class GeminiInteractionsAdapter(GeminiGenerateContentAdapter):
    def _auth_headers(self, plan: ExecutionPlan) -> dict[str, str]:
        if (
            plan.binding.protocol_profile != "gemini_interactions"
            or not valid_interactions_base_url(plan.provider.base_url)
            or plan.protocol_request.path != "/interactions"
            or plan.protocol_request.method != "POST"
        ):
            raise _http_error(plan, 400)
        return {**super()._auth_headers(plan), "Api-Revision": "2026-05-20"}

    def _parse_response(self, plan: ExecutionPlan, body: bytes | Mapping[str, Any]) -> GenerationResult:
        try:
            payload = body if isinstance(body, Mapping) else json.loads(body)
        except ValueError as exc:
            raise _http_error(plan, 502) from exc
        if not isinstance(payload, dict) or payload.get("status", "completed") != "completed":
            raise _http_error(plan, 502)
        steps = payload.get("steps")
        if not isinstance(steps, list):
            raise _http_error(plan, 502)
        # Exclude user_input and thought steps. Keep all model parts in response
        # order so a layered artwork remains a single logical output.
        parts: list[dict[str, Any]] = []
        grounding: list[dict[str, Any]] = []
        for step in steps:
            if not isinstance(step, dict):
                continue
            if step.get("type") == "google_search_result" and not step.get("is_error"):
                sources = step.get("result")
                grounding.append({
                    "searchEntryPoint": {"renderedContent": step.get("search_suggestions")},
                    "groundingChunks": [
                        {"web": {"uri": item.get("url"), "title": item.get("title")}}
                        for item in sources if isinstance(item, dict)
                    ] if isinstance(sources, list) else [],
                })
            if step.get("type") != "model_output":
                continue
            content = step.get("content")
            if not isinstance(content, list):
                continue
            for item in content:
                if not isinstance(item, dict):
                    continue
                if item.get("type") == "text":
                    parts.append({"text": item.get("text")})
                elif item.get("type") == "image":
                    if item.get("uri") and not item.get("data"):
                        parts.append({"file_data": {"file_uri": item["uri"], "mime_type": item.get("mime_type")}})
                    else:
                        parts.append({"inline_data": {"data": item.get("data"), "mime_type": item.get("mime_type")}})
        result = super()._parse_response(plan, {
            "candidates": [
                {"content": {"parts": parts}},
                *({"groundingMetadata": entry} for entry in grounding),
            ],
            "usageMetadata": payload.get("usage"),
            "modelVersion": payload.get("model_version"),
        })
        interaction_id = payload.get("id")
        if (
            (plan.protocol_request.json_body or {}).get("store") is True
            and isinstance(interaction_id, str) and interaction_id.strip()
        ):
            return replace(result, provider_metadata={**result.provider_metadata, "interaction_id": interaction_id})
        return result
