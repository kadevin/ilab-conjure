from __future__ import annotations

import asyncio
import base64
from dataclasses import replace
import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

from fastapi.testclient import TestClient
from PIL import Image

from codex_image.atomic_files import atomic_write_bytes
from codex_image.generation.errors import GenerationProviderError
from codex_image.providers.gemini import parse_gemini_generate_content_response
from codex_image.providers.gemini_artwork import ArtworkBudget
from codex_image.providers.registry import default_registry
from codex_image.webui.app import create_app
from codex_image.webui.execution_plan_client import ExecutionPlanImageClient
from codex_image.webui.executor import _execute_stored_task
from codex_image.webui.history_backup_export import HistoryBackupExportService
from codex_image.webui.history_backup_import import HistoryBackupImportService
from codex_image.webui.history_backup_plan import BackupExportScope
from codex_image.webui.output_attachments import attachment_paths
from codex_image.webui.task_outputs import _delete_unselected_task_outputs
from tests.helpers import FakeResponse, FakeTransport
from tests.test_backup_prompt_roundtrip import _DirectExecutor, _planner
from tests.test_nano_banana_3 import _plan as _nb3_plan, _url
from tests.test_gemini_image_protocols import _plan


def _raster(color, fmt="PNG", size=(3, 2)):
    stream = BytesIO()
    Image.new("RGB" if len(color) == 3 else "RGBA", size, color).save(stream, fmt)
    return stream.getvalue()


def _part(data, mime="image/png"):
    return {"inlineData": {"mimeType": mime, "data": base64.b64encode(data).decode()}}


def _parse(task, *candidates):
    return parse_gemini_generate_content_response(
        json.dumps({"candidates": [{"content": {"parts": parts}} for parts in candidates]}).encode(),
        provider_id="relay", canonical_model_id="nano-banana-3",
        protocol_profile="gemini_generate_content", task=task,
    )


BACKGROUND = _raster((0, 0, 0), "JPEG")
FOREGROUND = _raster((255, 0, 0, 128))
TOP = _raster((0, 0, 255, 128))
LAYERS = [_part(BACKGROUND, "image/jpeg"), _part(FOREGROUND), _part(TOP)]
SVG = (b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2">'
       b'<image width="3" height="2" href="data:image/png;base64,' + base64.b64encode(TOP) + b'"/></svg>')
VECTOR = _part(SVG, "image/svg+xml")


class ArtworkTests(unittest.TestCase):
    def test_candidate_order_and_paint_order_exclude_thoughts(self):
        result = _parse("layers", [{"thought": True, **_part(TOP)}, *LAYERS], LAYERS[:2])
        self.assertEqual(len(result.asset_outcomes), 2)
        first, second = result.assets
        self.assertEqual([part.role for part in first.attachments], ["background", "layer", "layer"])
        self.assertEqual([part.image_bytes for part in first.attachments], [BACKGROUND, FOREGROUND, TOP])
        self.assertEqual(len(second.attachments), 2)
        self.assertEqual(first.attachment_warning, "")
        with Image.open(BytesIO(first.image_bytes)) as image:
            self.assertEqual(image.getpixel((0, 0)), (64, 0, 128, 255))
        ordinary, = _parse("standard", LAYERS).assets
        self.assertEqual(ordinary.image_bytes, BACKGROUND)
        self.assertEqual([part.role for part in ordinary.attachments], ["image", "image"])
        self.assertEqual([part.image_bytes for part in ordinary.attachments], [FOREGROUND, TOP])

    def test_broken_layers_keep_surviving_parts_and_report_partial_result(self):
        asset, = _parse("layers", [LAYERS[0], _part(b"bad"), LAYERS[2], _part(_raster((0, 1, 2, 3), size=(2, 1)))]).assets
        self.assertEqual(asset.attachment_warning, "incomplete_layers")
        self.assertEqual(len(asset.attachments), 3)
        self.assertEqual(asset.attachments[1].image_bytes, TOP)
        asset, = _parse("layers", [_part(b"bad"), LAYERS[1]]).assets
        self.assertEqual(asset.attachments[0].role, "layer")
        with self.assertRaises(GenerationProviderError) as failure:
            _parse("layers", [_part(b"bad")])
        self.assertFalse(failure.exception.detail.retryable)

    def test_layer_limits_keep_valid_files_and_report_incomplete_artwork(self):
        asset, = _parse("layers", [LAYERS[0]] + [LAYERS[1]] * 24).assets
        self.assertEqual(len(asset.attachments), 16)
        self.assertEqual(asset.attachment_warning, "incomplete_layers")
        with patch.object(ArtworkBudget, "max_layer_pixels", 6):
            asset, = _parse("layers", [*LAYERS, _part(_raster((0, 0, 0, 0), size=(3, 3)))]).assets
        self.assertEqual(len(asset.attachments), 3)
        self.assertEqual(asset.attachment_warning, "incomplete_layers")
        with patch.object(ArtworkBudget, "max_bytes", len(BACKGROUND) + len(FOREGROUND)):
            asset, = _parse("layers", LAYERS).assets
        self.assertEqual(len(asset.attachments), 2)
        self.assertEqual(asset.attachment_warning, "incomplete_layers")

    def test_native_multiple_images_stay_with_their_own_request(self):
        plan = _nb3_plan({"output.count": 2})
        transport = FakeTransport([
            FakeResponse(status=200, body=json.dumps({"candidates": [{"content": {"parts": parts}}]}).encode())
            for parts in (LAYERS, [_part(TOP)])
        ])
        client = ExecutionPlanImageClient(plan, None, registry=default_registry(transport=transport))
        first = client.generate_image()
        second = client.generate_image()
        self.assertEqual(len(transport.requests), 2)
        self.assertEqual(first.image_bytes, BACKGROUND)
        self.assertEqual([part.image_bytes for part in first.attachments], [FOREGROUND, TOP])
        self.assertEqual(second.image_bytes, TOP)
        self.assertFalse(second.attachments)

    def test_large_result_limits_are_opt_in_only_for_8k(self):
        wide = _raster((1, 2, 3), size=(17_000, 2))
        body = json.dumps({"candidates": [{"content": {"parts": [_part(wide)]}}]}).encode()
        for resolution in ("4K", "8K"):
            plan = _nb3_plan({"canvas.resolution": resolution})
            transport = FakeTransport([FakeResponse(status=200, body=body)])
            client = ExecutionPlanImageClient(plan, None, registry=default_registry(transport=transport))
            if resolution == "8K":
                self.assertEqual(client.generate_image().image_bytes, wide)
            else:
                with self.assertRaises(GenerationProviderError):
                    client.generate_image()
            self.assertEqual(len(transport.requests), 1)

    def test_relay_surplus_does_not_displace_requested_batch_images(self):
        plan = _nb3_plan({"output.count": 2}, ("openai_images", "gemini_openai_images"))
        body = json.dumps({"data": [{"b64_json": part["inlineData"]["data"]} for part in LAYERS]}).encode()
        transport = FakeTransport([FakeResponse(status=200, body=body)])
        client = ExecutionPlanImageClient(plan, None, registry=default_registry(transport=transport))
        first = client.generate_image()
        second = client.generate_image()
        self.assertEqual(len(transport.requests), 1)
        self.assertEqual(first.image_bytes, BACKGROUND)
        self.assertEqual(second.image_bytes, FOREGROUND)
        self.assertEqual(second.attachments[0].image_bytes, TOP)

    def test_openrouter_requests_one_nano_banana_3_image_per_slot(self):
        plan = _nb3_plan({"output.count": 2}, ("openrouter_images", "gemini_openrouter_images"))
        self.assertEqual(plan.protocol_request.repeat_count, 2)
        transport = FakeTransport([
            FakeResponse(status=200, body=json.dumps({"data": [{
                "b64_json": base64.b64encode(image).decode(),
            }]}).encode()) for image in (FOREGROUND, TOP)
        ])
        client = ExecutionPlanImageClient(plan, None, registry=default_registry(transport=transport))
        self.assertEqual([client.generate_image().image_bytes for _ in range(2)], [FOREGROUND, TOP])
        self.assertEqual([json.loads(req["body"])["n"] for req in transport.requests], [1, 1])
        self.assertTrue(all(req["url"].endswith("/images") for req in transport.requests))

    def test_single_artwork_prefers_a_complete_candidate_before_partial_fallback(self):
        for task, candidates, expected, warning in (
            ("svg", [[_part(b"bad")], [VECTOR, _part(TOP)]], [SVG], ""),
            ("svg", [[_part(FOREGROUND)], [VECTOR, _part(TOP)]], [SVG], ""),
            ("svg", [[_part(b"bad")], [_part(TOP)]], [], "missing_svg"),
            ("layers", [[LAYERS[0]], LAYERS], [BACKGROUND, FOREGROUND, TOP], ""),
        ):
            with self.subTest(task=task, warning=warning, expected=len(expected)):
                plan = _nb3_plan({"gemini.task": task}, images=(_url(),))
                body = json.dumps({"candidates": [{"content": {"parts": parts}} for parts in candidates]}).encode()
                transport = FakeTransport([FakeResponse(status=200, body=body)])
                client = ExecutionPlanImageClient(plan, None, registry=default_registry(transport=transport))
                result = client.edit_image()
                self.assertEqual(result.attachment_warning, warning)
                self.assertEqual([item.image_bytes for item in result.attachments], expected)
                if task == "svg":
                    self.assertEqual(result.image_bytes, TOP)
                self.assertEqual(len(transport.requests), 1)

    def test_svg_pairs_by_mime_and_rejects_active_content(self):
        for parts in ([VECTOR, _part(TOP)], [_part(TOP), VECTOR]):
            asset, = _parse("svg", parts).assets
            self.assertEqual(asset.image_bytes, TOP)
            self.assertEqual(asset.attachments[0].image_bytes, SVG)
            self.assertFalse(asset.attachment_warning)
        unsafe = _part(SVG.replace(b"</svg>", b"<script>alert(1)</script></svg>"), "image/svg+xml")
        preview, = _parse("svg", [unsafe, _part(TOP)]).assets
        self.assertEqual(preview.attachment_warning, "missing_svg")
        self.assertFalse(preview.attachments)
        self.assertEqual(_parse("svg", [VECTOR]).assets[0].attachment_warning, "missing_preview")
        with self.assertRaises(GenerationProviderError):
            _parse("standard", [VECTOR])


class StoredArtworkTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        app = create_app(output_root=self.root / "output", input_root=self.root / "input",
                         source_data_root=self.root / "source", history_export_temp_root=self.root / "export",
                         auth_checker=lambda: True, auto_start_queue=False)
        self.http = TestClient(app)
        self.ctx = app.state.ctx
        self.storage = self.ctx.storage

    def _run(self, task, *candidates):
        result = _parse(task, *candidates)
        plan = _plan(profile="gemini_generate_content", codec="gemini_generate_content_image",
                     base_url="https://relay.example/v1beta")
        params = {"gemini.task": task, "output.count": len(candidates)}
        plan = replace(plan, command=replace(plan.command, parameters=params))
        client = ExecutionPlanImageClient(plan, None)
        client._service.execute_plan_once = Mock(return_value=result)
        task_id = self.storage.create_task("generate").task_id
        self.storage.write_metadata(task_id, {
            "task_id": task_id, "status": "queued", "mode": "generate", "prompt": "draw",
            "created_at": "2026-09-16T00:00:00Z", "params": {"n": len(candidates)},
            "generation_snapshot": {"canonical_model_id": "nano-banana-3", "requested_parameters": params},
        })
        self.storage.write_request(task_id, {"prompt": "draw"})
        async def run():
            return await _execute_stored_task(
                task_id=task_id, storage=self.storage, client=client,
                gallery_storage=self.ctx.gallery_storage, reference_asset_storage=self.ctx.reference_asset_storage,
                reference_file_storage=self.ctx.reference_file_storage, batch_delay_seconds=0,
            )
        metadata = asyncio.run(run())
        self.assertEqual(metadata["status"], "completed", metadata)
        self.assertEqual(metadata["generated_count"], len(candidates))
        # A resumed task must not generate an already paid-for slot again.
        self.assertEqual(asyncio.run(run())["outputs"], metadata["outputs"])
        client._service.execute_plan_once.assert_called_once()
        return task_id, metadata

    def test_download_zip_history_and_prune_keep_the_selected_layers(self):
        task_id, metadata = self._run("layers", LAYERS[:2], LAYERS)
        first, second = metadata["outputs"]
        first_paths = attachment_paths(self.storage, task_id, first)
        second_paths = attachment_paths(self.storage, task_id, second)
        before = self.http.get(first["attachments"][0]["url"])
        self.assertEqual(before.status_code, 200)
        self.assertIn("no-store", before.headers["cache-control"])
        metadata["selected_output_indexes"] = [2]
        pruned = _delete_unselected_task_outputs(self.storage, task_id, metadata)
        self.assertTrue(all(not path.exists() for _, path in first_paths))
        self.assertTrue(all(path.exists() for _, path in second_paths))
        record, = pruned["outputs"]
        self.assertEqual(self.http.get(record["attachments"][2]["url"]).content, TOP)
        self.assertEqual(self.http.get(second["attachments"][2]["url"]).status_code, 404)
        psd = self.http.get(f"/api/tasks/{task_id}/outputs/1/layers.psd")
        self.assertEqual(psd.status_code, 200)
        self.assertEqual(psd.headers["content-type"], "image/vnd.adobe.photoshop")
        self.assertEqual(psd.content[:4], b"8BPS")
        with zipfile.ZipFile(BytesIO(self.http.get(record["attachments_zip_url"]).content)) as archive:
            self.assertEqual([archive.read(name) for name in archive.namelist()], [BACKGROUND, FOREGROUND, TOP])
        with zipfile.ZipFile(BytesIO(self.http.get(f"/api/tasks/{task_id}/outputs.zip").content)) as archive:
            self.assertEqual(len(archive.namelist()), 4)
        export = self.ctx.history_export_service.create([task_id], mode="images_with_prompts")
        self.assertEqual(export.image_count, 1)
        with zipfile.ZipFile(self.ctx.history_export_service.claim(export.export_id).path) as archive:
            self.assertEqual(len(archive.namelist()), 5)
        self.storage.delete_task(task_id)
        self.assertTrue(all(not path.exists() for _, path in second_paths))

    def test_standard_extra_images_can_be_downloaded_separately(self):
        _, metadata = self._run("standard", LAYERS)
        record, = metadata["outputs"]
        self.assertEqual([self.http.get(part["url"]).content for part in record["attachments"]], [FOREGROUND, TOP])

    def test_partial_success_and_symlink_isolation(self):
        task_id, metadata = self._run("layers", [LAYERS[0], _part(b"bad"), LAYERS[2]])
        record, = metadata["outputs"]
        self.assertEqual(record["attachment_warning"], "incomplete_layers")
        item, path = attachment_paths(self.storage, task_id, record)[0]
        path.unlink()
        path.symlink_to(self.storage.request_path(task_id))
        self.assertEqual(self.http.get(item["url"]).status_code, 404)
        self.assertEqual(self.http.get(record["attachments_zip_url"]).status_code, 404)

    def test_local_write_failure_keeps_the_preview_and_other_attachments(self):
        def write(path, data, **kwargs):
            if data == FOREGROUND:
                raise OSError("no space")
            atomic_write_bytes(path, data, **kwargs)
        with patch("codex_image.webui.output_attachments.atomic_write_bytes", side_effect=write):
            _, metadata = self._run("layers", LAYERS)
        record, = metadata["outputs"]
        self.assertEqual(record["attachment_warning"], "incomplete_files")
        self.assertEqual([part["index"] for part in record["attachments"]], [1, 3])
        self.assertEqual(self.http.get(record["url"]).status_code, 200)
        self.assertEqual(self.http.get(record["attachments"][-1]["url"]).content, TOP)

    def test_tampering_with_stored_svg_blocks_both_download_routes(self):
        task_id, metadata = self._run("svg", [VECTOR, _part(TOP)])
        record, = metadata["outputs"]
        (item, path), = attachment_paths(self.storage, task_id, record)
        path.write_bytes(SVG.replace(b"</svg>", b"<script>alert(1)</script></svg>"))
        self.assertEqual(self.http.get(item["url"]).status_code, 415)
        self.assertEqual(self.http.get(record["attachments_zip_url"]).status_code, 404)
        self.assertEqual(self.http.get(record["url"]).content, TOP)

    def test_safe_svg_download_preview_and_backup_restore(self):
        task_ids = []
        for parts in ([VECTOR, _part(TOP)], [VECTOR]):
            task_id, metadata = self._run("svg", parts)
            task_ids.append(task_id)
            record, = self.http.get(f"/api/tasks/{task_id}").json()["task"]["outputs"]
            self.assertEqual(self.http.get(record["url"]).content, TOP if len(parts) == 2 else SVG)
            response = self.http.get(record["attachments"][0]["url"])
            self.assertEqual(response.content, SVG)
            with zipfile.ZipFile(BytesIO(self.http.get(record["attachments_zip_url"]).content)) as archive:
                self.assertEqual([archive.read(name) for name in archive.namelist()],
                                 [SVG, TOP] if len(parts) == 2 else [SVG])
            self.assertIn("attachment", response.headers["content-disposition"])
            self.assertIn("sandbox", response.headers["content-security-policy"])
            self.assertIn("img-src data:", response.headers["content-security-policy"])
            self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        task_ids.append(self._run("layers", LAYERS)[0])
        source, target = _planner(self.root / "source-plan"), _planner(self.root / "target")
        source.task_storage = self.storage
        exporter = HistoryBackupExportService(source, self.root / "exports", executor=_DirectExecutor(),
                                              min_free_bytes=0, free_ratio=0)
        job = exporter.create(BackupExportScope("selected", tuple(task_ids)))
        self.assertEqual(job.status, "ready")
        payload = exporter.claim_download(job.job_id).read_bytes()
        importer = HistoryBackupImportService(target, self.root / "imports", min_free_bytes=0, free_ratio=0)
        session = importer.create("backup.zip", len(payload))
        importer.append_chunk(session.session_id, 0, payload, hashlib.sha256(payload).hexdigest())
        preview = importer.validate(session.session_id)
        self.assertFalse(preview.invalid)
        result = importer.restore(session.session_id)
        self.assertFalse(result.failed)
        self.assertEqual(len(result.restored), 3)
        for task_id in task_ids:
            output, = target.task_storage.read_metadata(task_id)["outputs"]
            paths = attachment_paths(target.task_storage, task_id, output)
            self.assertEqual([path.read_bytes() for _, path in paths],
                             [BACKGROUND, FOREGROUND, TOP] if task_id == task_ids[-1] else [SVG])
            self.assertEqual(paths[0][0]["url"], f"/api/tasks/{task_id}/outputs/1/attachments/1")
