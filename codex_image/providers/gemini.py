from __future__ import annotations

import json
import time
from concurrent.futures import CancelledError
from typing import Any, Callable, Mapping
from urllib.parse import urlsplit, urlunsplit

from codex_image.client_types import OPENAI_COMPATIBLE_USER_AGENT
from codex_image.generation.errors import (
    GenerationProviderError,
    provider_error,
    provider_error_from_exception,
)
from codex_image.generation.types import GeneratedAsset, GenerationResult
from codex_image.generation.partial_results import PartialGenerationError
from codex_image.http import UrllibTransport
from codex_image.providers.auth import auth_scheme_for_protocol
from codex_image.providers.contracts import ExecutionPlan
from codex_image.providers.gemini_artwork import ArtworkBudget, gemini_artwork
from codex_image.providers.result_assets import (
    AssetLoadError,
    LoadedAsset,
    download_asset_url,
    load_response_asset,
)


def _field(value: Mapping[str, Any], *names: str) -> Any:
    for name in names:
        if name in value:
            return value[name]
    return None


def _mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _grounding_entry(value: Any) -> dict[str, Any] | None:
    metadata = _mapping(value)
    if not metadata:
        return None
    search_entry = _mapping(_field(metadata, "searchEntryPoint", "search_entry_point"))
    rendered_content = _field(search_entry, "renderedContent", "rendered_content")
    sources: list[dict[str, str]] = []
    chunks = _field(metadata, "groundingChunks", "grounding_chunks")
    if isinstance(chunks, list):
        for chunk in chunks:
            chunk_value = _mapping(chunk)
            image = _mapping(_field(chunk_value, "image"))
            web = _mapping(_field(chunk_value, "web"))
            source = image or web
            if not source:
                continue
            page_uri = _field(source, "uri", "pageUri", "page_uri")
            image_uri = _field(source, "imageUri", "image_uri")
            title = _field(source, "title")
            normalized = {
                key: str(item)
                for key, item in (
                    ("page_uri", page_uri),
                    ("image_uri", image_uri),
                    ("title", title),
                )
                if item
            }
            if normalized:
                sources.append(normalized)
    entry: dict[str, Any] = {}
    if isinstance(rendered_content, str) and rendered_content.strip():
        entry["rendered_content"] = rendered_content
    if sources:
        entry["sources"] = sources
    return entry or None


def parse_gemini_generate_content_response(
    body: bytes | Mapping[str, Any],
    *,
    provider_id: str,
    canonical_model_id: str,
    protocol_profile: str,
    url_loader: Callable[[str], LoadedAsset | bytes] | None = None,
    task: str = "standard",
    large_image: bool = False,
) -> GenerationResult:
    try:
        payload = body if isinstance(body, Mapping) else json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError) as exc:
        raise provider_error(
            "upstream_error",
            provider_id=provider_id,
            canonical_model_id=canonical_model_id,
            protocol_profile=protocol_profile,
            retryable=False,
        ) from exc

    # NB3 native requests use candidateCount=1 and repeat the request for n.
    # A model-provided extra image belongs to this call, not the next slot.
    grouped = canonical_model_id == "nano-banana-3" or task in {"layers", "svg"}
    budget = ArtworkBudget() if grouped else None
    candidate_parts: list[GeneratedAsset | Exception] = []
    outcomes: list[GeneratedAsset | Exception] = []
    completed_at: list[float] = []

    def append_outcome(outcome: GeneratedAsset | Exception) -> None:
        if grouped:
            candidate_parts.append(outcome)
        else:
            outcomes.append(outcome)
            completed_at.append(time.monotonic())

    def finish_candidate() -> None:
        if candidate_parts:
            outcomes.append(gemini_artwork(task, candidate_parts))
            completed_at.append(time.monotonic())
            candidate_parts.clear()

    def append_asset(item: dict[str, Any]) -> None:
        if budget is not None and not budget.reserve_part():
            if not candidate_parts or not isinstance(candidate_parts[-1], Exception):
                append_outcome(AssetLoadError("Too many generated attachments"))
            return
        try:
            loaded = load_response_asset(
                item, url_loader=url_loader, allow_svg=task == "svg",
                allow_embedded_raster=task == "svg", large_image=large_image,
            )
            if budget is not None:
                budget.account(loaded, task)
        except CancelledError as exc:
            if candidate_parts:
                candidate_parts.append(exc)
                finish_candidate()
            assets = [part for part in outcomes if isinstance(part, GeneratedAsset)]
            if assets:
                raise PartialGenerationError(GenerationResult(
                    assets=tuple(assets), asset_outcomes=tuple(outcomes), text_parts=tuple(text_parts),
                    usage=dict(_mapping(_field(payload, "usageMetadata", "usage_metadata"))),
                ), tuple(completed_at)) from exc
            raise
        except Exception as exc:
            failure = AssetLoadError("generated asset could not be loaded")
            failure.__cause__ = exc
            append_outcome(failure)
            return
        asset = GeneratedAsset(image_bytes=loaded.image_bytes, mime_type=loaded.mime_type,
                               width=loaded.width, height=loaded.height)
        append_outcome(asset)

    text_parts: list[str] = []
    grounding: list[dict[str, Any]] = []
    candidates = payload.get("candidates") if isinstance(payload, Mapping) else None
    if isinstance(candidates, list):
        for candidate_index, candidate in enumerate(candidates):
            if budget is not None and candidate_index >= budget.max_candidates:
                if candidate_parts:
                    append_outcome(AssetLoadError("Too many generated candidates"))
                break
            candidate_value = _mapping(candidate)
            content = _mapping(_field(candidate_value, "content"))
            parts = _field(content, "parts")
            if isinstance(parts, list):
                for part in parts:
                    part_value = _mapping(part)
                    if _field(part_value, "thought") is True:
                        continue
                    text = _field(part_value, "text")
                    if isinstance(text, str) and text:
                        text_parts.append(text)
                    inline_data = _mapping(_field(part_value, "inlineData", "inline_data"))
                    encoded = _field(inline_data, "data")
                    mime_type = str(
                        _field(inline_data, "mimeType", "mime_type") or "image/png"
                    )
                    has_inline_image = ("inlineData" in part_value or "inline_data" in part_value)
                    if has_inline_image and mime_type.lower().startswith("image/"):
                        append_asset({"b64_json": encoded, "mime_type": mime_type})
                    file_data = _mapping(_field(part_value, "fileData", "file_data"))
                    file_uri = _field(file_data, "fileUri", "file_uri", "uri", "url")
                    file_mime_type = str(
                        _field(file_data, "mimeType", "mime_type") or ""
                    )
                    if not ("fileData" in part_value or "file_data" in part_value):
                        continue
                    if not file_mime_type or file_mime_type.lower().startswith("image/"):
                        append_asset({"url": str(file_uri or ""), "mime_type": file_mime_type})
            if task in {"layers", "svg"}:
                finish_candidate()
            item = _grounding_entry(
                _field(candidate_value, "groundingMetadata", "grounding_metadata")
            )
            if item:
                grounding.append(item)

    finish_candidate()
    assets = [part for part in outcomes if isinstance(part, GeneratedAsset)]
    if not assets and outcomes:
        raise provider_error(
            "asset_download_failed", provider_id=provider_id,
            canonical_model_id=canonical_model_id, protocol_profile=protocol_profile,
            retryable=False,
        ) from outcomes[0]
    if not assets:
        raise provider_error(
            "upstream_error",
            provider_id=provider_id,
            canonical_model_id=canonical_model_id,
            protocol_profile=protocol_profile,
            retryable=False,
        )

    usage = _mapping(_field(payload, "usageMetadata", "usage_metadata"))
    provider_metadata: dict[str, Any] = {}
    if grounding:
        provider_metadata["grounding"] = grounding
    model_version = _field(payload, "modelVersion", "model_version")
    if model_version:
        provider_metadata["model_version"] = str(model_version)
    return GenerationResult(
        assets=tuple(assets),
        text_parts=tuple(text_parts),
        usage=dict(usage),
        provider_metadata=provider_metadata,
        asset_outcomes=tuple(outcomes),
    )


def _http_error(plan: ExecutionPlan, status: int) -> GenerationProviderError:
    if status in {400, 422}:
        code, public_status = "invalid_parameters", 400
    elif status in {401, 403}:
        code, public_status = "authentication_failed", 502
    elif status == 429:
        code, public_status = "rate_limited", 503
    else:
        code, public_status = "upstream_error", 502
    return provider_error(
        code,
        provider_id=plan.provider.id,
        canonical_model_id=plan.model.id,
        protocol_profile=plan.binding.protocol_profile,
        status_code=public_status,
        retryable=False if status >= 500 else None,
    )


class GeminiGenerateContentAdapter:
    def __init__(self, *, transport=None) -> None:
        self._transport = transport or UrllibTransport()

    def _auth_headers(self, plan: ExecutionPlan) -> dict[str, str]:
        scheme = auth_scheme_for_protocol(plan.binding.protocol_profile)
        if scheme != "x-goog-api-key":
            raise ValueError("Gemini generateContent requires x-goog-api-key authentication")
        return {"x-goog-api-key": plan.provider.api_key}

    def execute(self, plan: ExecutionPlan) -> GenerationResult:
        request = plan.protocol_request
        body = json.dumps(request.json_body or {}, separators=(",", ":")).encode("utf-8")
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": OPENAI_COMPATIBLE_USER_AGENT,
            **self._auth_headers(plan),
        }
        try:
            response = self._transport.request(
                method=request.method,
                url=self._request_url(plan),
                headers=headers,
                body=body,
            )
        except GenerationProviderError:
            raise
        except Exception as exc:
            raise provider_error_from_exception(
                exc,
                provider_id=plan.provider.id,
                canonical_model_id=plan.model.id,
                protocol_profile=plan.binding.protocol_profile,
            ) from exc
        if response.status < 200 or response.status >= 300:
            raise _http_error(plan, response.status)

        return self._parse_response(plan, response.body)

    def _parse_response(self, plan: ExecutionPlan, body: bytes | Mapping[str, Any]) -> GenerationResult:
        task = str(plan.command.parameters.get("gemini.task", "standard"))
        large_image = plan.model.id == "nano-banana-3" and plan.command.parameters.get("canvas.resolution") == "8K"

        def load_url(url: str) -> LoadedAsset:
            return download_asset_url(
                url,
                transport=self._transport,
                provider_base_url=plan.provider.base_url,
                authorization=None,
                allow_svg=task == "svg", allow_embedded_raster=task == "svg",
                large_image=large_image,
            )

        return parse_gemini_generate_content_response(
            body,
            provider_id=plan.provider.id,
            canonical_model_id=plan.model.id,
            protocol_profile=plan.binding.protocol_profile,
            url_loader=load_url,
            task=task, large_image=large_image,
        )

    def _request_url(self, plan: ExecutionPlan) -> str:
        return f"{plan.provider.base_url.rstrip('/')}{plan.protocol_request.path}"


class Change2ProGeminiAdapter(GeminiGenerateContentAdapter):
    """Route a shared OpenAI ``/v1`` provider base to Change2Pro Gemini ``/v1beta``."""

    def _request_url(self, plan: ExecutionPlan) -> str:
        parsed = urlsplit(plan.provider.base_url)
        base_path = parsed.path.rstrip("/")
        if base_path.endswith("/v1") or base_path.endswith("/v1beta"):
            base_path = base_path.rsplit("/", 1)[0]
        root = urlunsplit((parsed.scheme, parsed.netloc, base_path, "", "")).rstrip("/")
        return f"{root}/v1beta{plan.protocol_request.path}"


__all__ = (
    "Change2ProGeminiAdapter",
    "GeminiGenerateContentAdapter",
    "parse_gemini_generate_content_response",
)
