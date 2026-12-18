import assert from "node:assert/strict";
import test from "node:test";
import { nanoBananaControls, nanoBananaPromptOptional, validNanoBananaSize } from "../../codex_image/webui/frontend/src/nano-banana";
import { maskPixelsFromOverlay, overlayPixelsFromMask } from "../../codex_image/webui/frontend/src/image-editor-mask";

const native = "gemini_generate_content";
const vertex = "gemini_vertex_generate_content";
const draft = {
  "canvas.aspect_ratio": "3:2", "canvas.resolution": "8K", "canvas.custom_size": "1536x1024",
  "gemini.task": "standard", "gemini.thinking": "high", "gemini.background": "transparent",
  "gemini.google_search": true, "gemini.safety_settings": { category: "OFF" },
  "gemini.store_interaction": true, "gemini.previous_interaction_id": "previous", "output.count": 4,
};

test("special tasks enforce their own controls without overwriting the standard draft", () => {
  for (const task of ["layers", "upscale", "depth", "normals", "segmentation", "svg"]) {
    const controls = nanoBananaControls({ ...draft, "gemini.task": task }, native, false);
    assert.equal(controls.values["output.count"], 1);
    assert.equal(nanoBananaPromptOptional(task), task !== "svg");
    if (["upscale", "svg"].includes(task)) assert.equal(controls.values["gemini.google_search"], undefined);
    if (task === "layers") assert.equal(controls.values["canvas.resolution"], "2K");
    if (["upscale", "layers"].includes(task)) assert.equal(controls.values["gemini.background"], undefined);
  }
  const standard = nanoBananaControls(draft, native, false).values;
  assert.equal(standard["output.count"], 4);
  assert.equal(standard["gemini.google_search"], true);
  assert.equal(standard["canvas.resolution"], "8K");
  assert.equal(standard["canvas.custom_size"], undefined);
  assert.equal(standard["gemini.previous_interaction_id"], undefined);
});

test("custom sizes are bounded by area and ratio, and only apply on Vertex", () => {
  for (const size of ["512x512", "2048x2048", "4096x512", "1536x1024"]) assert.equal(validNanoBananaSize(size), true);
  for (const size of ["511x512", "4097x512", "2048x2049", "0x500", "01000x1024", "Auto"]) assert.equal(validNanoBananaSize(size), false);
  const custom = { ...draft, "canvas.resolution": "custom" };
  const v = nanoBananaControls(custom, vertex, false);
  assert.equal(v.values["canvas.aspect_ratio"], undefined);
  assert.equal(v.values["canvas.custom_size"], "1536x1024");
  const g = nanoBananaControls(custom, native, false);
  assert.equal(g.values["canvas.custom_size"], undefined);
  assert.equal(g.values["canvas.resolution"], "1K");
  assert.equal(g.values["canvas.aspect_ratio"], "3:2");
  const mask = nanoBananaControls(custom, vertex, true);
  assert.equal(mask.values["canvas.resolution"], "2K");
  assert.equal(mask.values["canvas.aspect_ratio"], "auto");
  assert.equal(mask.values["canvas.custom_size"], undefined);
});

test("relay protocols never receive native-only controls, and only OpenAI Images maps safety and search", () => {
  for (const profile of ["openai_images", "openrouter_images", "t8_images"]) {
    const { values } = nanoBananaControls({ ...draft, "gemini.task": "layers" }, profile, false);
    assert.equal(values["output.count"], 4);
    assert.equal(values["canvas.resolution"], "1K");
    for (const id of ["gemini.task", "gemini.thinking", "gemini.background", "gemini.store_interaction", "gemini.previous_interaction_id"]) {
      assert.equal(id in values, false);
    }
    assert.equal("gemini.safety_settings" in values, profile === "openai_images");
    assert.equal("gemini.google_search" in values, profile === "openai_images");
  }
});

test("interaction history requires storage and never applies to SVG", () => {
  const profile = "gemini_interactions";
  const imported = { ...draft, "gemini.safety_settings": { one: "BLOCK_NONE", two: "BLOCK_LOW_AND_ABOVE" } };
  assert.deepEqual(nanoBananaControls(imported, profile, false).values["gemini.safety_settings"], { two: "BLOCK_LOW_AND_ABOVE" });
  assert.equal(imported["gemini.safety_settings"].one, "BLOCK_NONE");
  assert.equal(nanoBananaControls(draft, profile, false).values["gemini.previous_interaction_id"], "previous");
  for (const extra of [{ "gemini.store_interaction": false }, { "gemini.task": "svg" }, { "gemini.previous_interaction_id": "  " }]) {
    assert.equal("gemini.previous_interaction_id" in nanoBananaControls({ ...draft, ...extra }, profile, false).values, false);
  }
});

test("mask preview round-trips opaque black and white without keeping overlay colors or anti-aliased alpha", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 127, 0, 0, 0, 128, 0, 0, 0, 0]);
  assert.equal(maskPixelsFromOverlay(data), true);
  const expected = [255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255];
  assert.deepEqual([...data], expected);
  overlayPixelsFromMask(data);
  assert.equal(data[7], 0);
  assert.equal(data[3], 255);
  assert.equal(maskPixelsFromOverlay(data), true);
  assert.deepEqual([...data], expected);
  assert.equal(maskPixelsFromOverlay(new Uint8ClampedArray(16)), false);
});
