import assert from "node:assert/strict";
import test from "node:test";
import { artworkActionsHtml, layeredExportUrl } from "../../codex_image/webui/frontend/src/artwork-files";
import { taskOutputRecords, historyDetailImagesHtml } from "../../codex_image/webui/frontend/src/history-detail-media";
import { nanoBananaTaskTitle } from "../../codex_image/webui/frontend/src/nano-banana";
import { translate } from "../../codex_image/webui/frontend/src/i18n";
import { requestedTransparentBackground } from "../../codex_image/webui/frontend/src/transparency-status";
import type { OutputAttachment } from "../../codex_image/webui/frontend/src/types";

const layer = (index: number): OutputAttachment => ({
  index, role: index === 1 ? "background" : "layer", format: "png",
  width: 1024, height: 1024, url: "https://untrusted.example/image",
});
const output = { index: 3, url: "/outputs/scene.png", attachments: [layer(1), layer(2), layer(3)] };

test("history uses the original slot and ignores imported attachment URLs", () => {
  const task = { task_id: "layered-item", outputs: [{ index: 1, status: "deleted" }, output] };
  const records = taskOutputRecords(task);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.artwork, output);
  const html = artworkActionsHtml(task.task_id, records[0]?.artwork);
  assert.match(html, /data-artwork-open="3"/);
  assert.match(html, /\/api\/tasks\/layered-item\/outputs\/3\/attachments\.zip/);
  assert(!html.includes("untrusted"));
  const detail = historyDetailImagesHtml(task.task_id, records, 0);
  assert(detail.includes(html));
  assert(!detail.includes("untrusted"));
  assert.equal(artworkActionsHtml("old-task", { index: 1 }), "");
});

test("SVG originals download without being injected into the document, with partial results marked", () => {
  const svg = { ...layer(2), role: "svg" as const, format: "svg" as const };
  const markup = artworkActionsHtml('x"><img src=x>', {
    index: 7, attachment_warning: "missing_preview", attachments: [svg],
  });
  assert(markup.includes(translate("artwork.noPreview")));
  assert.match(markup, /\/outputs\/7\/attachments\/2"/);
  assert(!markup.includes("<img"));
  assert(!markup.includes("untrusted"));
  assert(!markup.includes("data-artwork-open"));
  assert(artworkActionsHtml("a", {index: 1, attachment_warning: "missing_svg"}).includes(translate("artwork.noSvg")));
});

test("PSD export follows current order and visibility, excluding unrelated or mismatched files", () => {
  const items = [layer(1), layer(3), layer(2)];
  assert.equal(layeredExportUrl("/a", items, new Set([1])), "/a/layers.psd?order=1,3,2&hidden=1");
  assert.equal(layeredExportUrl("/a", items, new Set([1, 2, 3])), "");
  assert.equal(layeredExportUrl("/a", [layer(1)], new Set()), "");
  assert.equal(layeredExportUrl("/a", [layer(1), { ...layer(2), width: 5 }], new Set()), "");
  assert.equal(layeredExportUrl("/a", [layer(1), { ...layer(2), role: "image" }], new Set()), "");
});

test("the operation labels prompt-free edits and transparent requests are independent of pixel detection", () => {
  const task = { generation_snapshot: { requested_parameters: {
    "gemini.task": "upscale", "gemini.background": "transparent",
  } } };
  assert.equal(nanoBananaTaskTitle(task), translate("gemini.task.upscale"));
  assert.equal(nanoBananaTaskTitle({ gemini_task: "layers" }), translate("gemini.task.layers"));
  assert.equal(nanoBananaTaskTitle({ gemini_task: "standard" }), "");
  assert.equal(requestedTransparentBackground(task), true);
  assert.equal(requestedTransparentBackground({ request: { parameters: { "gemini.background": "auto" } } }), false);
  assert.equal(requestedTransparentBackground({ params: { background: "transparent" } }), true);
});
