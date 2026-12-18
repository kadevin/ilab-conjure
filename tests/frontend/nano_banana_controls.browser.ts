/** Synthetic browser acceptance. No live provider or saved credentials. */
import { loadAcceptanceFrame, prepareFixtureOrigin } from "./browser_acceptance";

const frame = document.querySelector<HTMLIFrameElement>("#historyFrame")!;
const output = document.querySelector<HTMLElement>("#results")!;
const failures: string[] = [];
const errors: string[] = [];
let assertions = 0;
const pause = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
function check(name: string, ok: boolean) {
  assertions++;
  if (!ok) failures.push(name);
}

async function until(predicate: () => boolean) {
  const end = Date.now() + 15000;
  while (!predicate()) {
    if (Date.now() > end) throw new Error("Timed out waiting for " + predicate.toString());
    await pause();
  }
}

async function run() {
  await prepareFixtureOrigin();
  localStorage.clear();
  await loadAcceptanceFrame(frame, "/qa-app", errors);
  const w = frame.contentWindow!, d = frame.contentDocument!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => d.querySelector<T>(selector)!;
  const field = (name: string) => `#modelParameterGrid [data-parameter-id="${name}"]`;
  await until(() => !!w.__codexImageWebUI?.state.generationCatalog);
  const { state, methods } = w.__codexImageWebUI!;
  const id = "nano-banana-3";
  for (const [provider, profile] of [["native", "gemini_generate_content"], ["vertex", "gemini_vertex_generate_content"],
    ["chat1", "gemini_interactions"], ["chat2", "gemini_interactions"], ["relay", "openai_images"]]) {
    state.generationCatalog.providers.push({ id: provider, name: provider, builtin: false, available: true, bindings: [{
      id: `${provider}-binding`, canonical_model_id: id, remote_model_id: "fixture",
      protocol_profile: profile, parameter_codec: "fixture", operations: ["generate", "edit"],
    }] });
  }
  const provider = state.generationCatalog.providers.find((item: any) => item.id === "native")!;
  const binding = provider.bindings[0];
  const previousProviders = state.generationCatalog.providers;
  state.generationCatalog.providers = [{ ...provider, bindings: [{ ...binding, canonical_model_id: "nano-banana-pro" }] }];
  methods.selectModelFamily("gemini-image");
  check("legacy Gemini configuration still opens a configured model", state.selectedModelId === "nano-banana-pro");
  state.generationCatalog.providers = previousProviders;
  methods.selectConcreteModel(id);
  const params = () => methods.currentCanonicalParameters();
  const setTask = (task: string) => {
    const select = find<HTMLSelectElement>(field("gemini.task") + " select");
    select.value = task;
    select.dispatchEvent(new w.Event("change", { bubbles: true }));
  };
  const clickValue = (name: string, index: number) => d.querySelectorAll<HTMLButtonElement>(field(name) + " .radio-btn")[index].click();
  methods.selectGenerationProvider("native");
  clickValue("output.count", 3);
  clickValue("gemini.background", 1);
  clickValue("canvas.resolution", 3);
  check("standard uses four images, transparency and 8K", params()["output.count"] === 4 && params()["gemini.background"] === "transparent" && params()["canvas.resolution"] === "8K");
  setTask("layers");
  check("layers limit output and resolution", params()["output.count"] === 1 && params()["canvas.resolution"] === "2K" && !find(field("gemini.background")));
  setTask("upscale");
  check("upscale hides search, aspect ratio and thinking", ["gemini.google_search", "canvas.aspect_ratio", "gemini.thinking"].every(name => !find(field(name))));
  setTask("standard");
  check("standard draft survives switching modes", params()["output.count"] === 4 && params()["canvas.resolution"] === "8K");
  methods.selectGenerationProvider("relay");
  check("basic relay cannot submit native settings", !find(field("gemini.task")) && !("gemini.background" in params()) && params()["canvas.resolution"] === "1K");
  methods.selectGenerationProvider("vertex");
  clickValue("canvas.resolution", 4);
  const size = find<HTMLInputElement>(field("canvas.custom_size") + " input");
  size.value = "500x500";
  size.dispatchEvent(new w.Event("input"));
  check("invalid size blocks submission", find<HTMLButtonElement>("#runButton").disabled && size.getAttribute("aria-invalid") === "true");
  size.value = "1536 × 1024";
  size.dispatchEvent(new w.Event("input"));
  check("custom dimensions replace aspect ratio", params()["canvas.custom_size"] === "1536x1024" && !("canvas.aspect_ratio" in params()) && !find<HTMLButtonElement>("#runButton").disabled);
  methods.selectGenerationProvider("chat1");
  find<HTMLInputElement>(field("gemini.store_interaction") + " input").click();
  const previous = find<HTMLInputElement>(field("gemini.previous_interaction_id") + " input");
  previous.value = "synthetic";
  previous.dispatchEvent(new w.Event("input"));
  check("store enables the continuation id", params()["gemini.previous_interaction_id"] === "synthetic");
  methods.persistModelSelection();
  check("conversation consent and id stay out of saved controls",
    !(w.localStorage.getItem("codex-image-model-selection-v1") || "").includes("gemini.previous_interaction_id")
      && !(w.localStorage.getItem("codex-image-model-selection-v1") || "").includes("gemini.store_interaction"));
  methods.selectGenerationProvider("chat2");
  check("different binding cannot inherit consent or id", !params()["gemini.store_interaction"] && !("gemini.previous_interaction_id" in params()));
  methods.selectGenerationProvider("chat1");
  check("returning to the original binding preserves the draft", params()["gemini.previous_interaction_id"] === "synthetic");
  find<HTMLInputElement>(field("gemini.store_interaction") + " input").click();
  check("disabling storage clears the previous id", !state.parameterDraftsByModel[id]["gemini.previous_interaction_id"]);
  const storedTask = { mode: "generate", generation_snapshot: {
    canonical_model_id: id, provider_id: "chat1", binding_id: "chat1-binding", protocol_profile: "gemini_interactions",
    requested_parameters: { "gemini.store_interaction": true, "gemini.previous_interaction_id": "old-turn", "canvas.resolution": "2K" },
  } };
  methods.applyTaskOutputParams(storedTask);
  check("browsing history never opts back into storage", !params()["gemini.store_interaction"]
    && !("gemini.previous_interaction_id" in params()) && params()["canvas.resolution"] === "2K");
  methods.adoptTaskParameters(storedTask);
  check("adopting history cannot restore a saved conversation", !params()["gemini.store_interaction"]
    && !state.parameterDraftsByModel[id]["gemini.previous_interaction_id"]
    && storedTask.generation_snapshot.requested_parameters["gemini.store_interaction"]);
  find<HTMLInputElement>(field("gemini.store_interaction") + " input").click();
  find("#newTaskButton").click();
  check("an unlocked fresh task does not inherit cloud storage", !params()["gemini.store_interaction"]);
  methods.selectGenerationProvider("native");
  methods.applyTaskOutputParams({ generation_snapshot: { canonical_model_id: id, provider_id: "native",
    binding_id: "native-binding", requested_parameters: { "canvas.resolution": "4K", "gemini.task": "normals" } } });
  check("historical task restores its own task and resolution", params()["gemini.task"] === "normals" && params()["canvas.resolution"] === "4K");
  setTask("standard");
  find("#outputSettingsLockButton").click();
  find("#outputSettingsLockButton").click();
  check("unlock keeps the restored resolution", params()["canvas.resolution"] === "4K");
  for (const [width, height] of [[1280, 800], [1024, 768], [390, 844]]) {
    frame.style.width = width + "px";
    frame.style.height = height + "px";
    await pause(260);
    if (d.body.classList.contains("mobile-ui")) { find(".mobile-parameters-button").click(); await pause(220); }
    const grid = find("#modelParameterGrid");
    check(`controls visible and contained at ${width}px`, grid.clientWidth > 0 && grid.scrollWidth <= grid.clientWidth + 1 && d.documentElement.scrollWidth <= width + 1);
    const ratios = Array.from(grid.querySelectorAll<HTMLElement>(".nano-banana-ratios .radio-btn"));
    check(`all ratios fit at ${width}px`, ratios.length === 15 && ratios.every(item =>
      item.clientWidth >= 44 && item.scrollWidth <= item.clientWidth + 1 && item.clientHeight >= 30));
    if (d.body.classList.contains("mobile-ui")) find("#mobileParameters .drawer-close-button").click();
  }
  frame.style.width = "1280px";
  frame.style.height = "800px";
  await pause(350);
  const canvas = d.createElement("canvas");
  canvas.width = 768; canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#457b66";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), "image/png"));
  const original = new w.File([blob], "synthetic.png", { type: "image/png" });
  methods.addImageFiles([original]);
  await pause();
  await methods.openImageEditor(0);
  find('[data-image-editor-mode="markup"]').click();
  await until(() => find("#imageEditorModal").classList.contains("mask-mode"));
  const surface = find("#imageEditorKonvaMount .konvajs-content");
  const rect = surface.getBoundingClientRect();
  for (const [type, x] of [["pointerdown", .25], ["pointermove", .75], ["pointerup", .75]] as const) {
    surface.dispatchEvent(new w.PointerEvent(type, { bubbles: true, pointerId: 7, button: 0,
      buttons: type === "pointerup" ? 0 : 1, clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * .5 }));
  }
  await pause();
  find("#imageEditorUndo").click();
  find("#imageEditorRedo").click();
  find("#imageEditorSave").click();
  await until(() => find("#imageEditorModal").classList.contains("hidden"));
  const mask = state.images[0].maskFile;
  check("mask is separate from unmodified base", state.images[0].file === original && mask?.type === "image/png" && !state.images[0].markupFile);
  const bitmap = await w.createImageBitmap(mask);
  check("mask dimensions match original", bitmap.width === 768 && bitmap.height === 512);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = ctx.getImageData(0, 0, 768, 512).data;
  check("white selects edit and black preserves", pixels[4 * (256 * 768 + 384)] === 255 && pixels[0] === 0);
  check("mask is opaque and strictly binary", pixels.every((v, i) => i % 4 === 3 ? v === 255 : [0, 255].includes(v) && v === pixels[i - i % 4]));
  check("mask enforces edit canvas", state.mode === "edit" && params()["canvas.aspect_ratio"] === "auto" && !find(field("canvas.aspect_ratio")) && !find(field("gemini.task") + ' option[value="svg"]'));
  await methods.openImageEditor(0);
  check("saved mask opens in mask mode", find("#imageEditorModal").classList.contains("mask-mode"));
  find("#imageEditorReset").click();
  await pause(250);
  find("#imageEditorSave").click();
  await until(() => find("#imageEditorModal").classList.contains("hidden"));
  check("clearing mask restores original draft", !state.images[0].maskFile && state.images[0].file === original && !!find(field("canvas.aspect_ratio")));
}

void run().catch(error => errors.push(String(error))).then(async () => {
  const report = { passed: !errors.length && !failures.length, assertions, failures, errors };
  output.textContent = JSON.stringify(report);
  await fetch("/qa-results", { method: "POST", headers: { "Content-Type": "application/json" }, body: output.textContent });
});
