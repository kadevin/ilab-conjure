import { artworkActionsHtml, artworkDialog, openArtwork } from "./artwork-files";
import { continueGeminiInteraction, taskInteractionId } from "./gemini-interaction";
import { translate } from "./i18n";
import { restoreNanoBananaParameters } from "./model-parameters";
import { selectConcreteModel } from "./model-selection";
import { isNanoBananaProfile, NANO_BANANA_3 } from "./nano-banana";
import { eligibleProviderBindings, selectGenerationProvider } from "./provider-selection";
import { getLegacyBridge } from "./state";
import type { WebUITask } from "./types";
import { escapeHtml } from "./webui-utils";

function editBindings() {
  const catalog = getLegacyBridge().state.generationCatalog;
  return catalog?.providers && catalog.models ? eligibleProviderBindings(catalog, NANO_BANANA_3, "edit")
    .filter(entry => isNanoBananaProfile(entry.binding.protocol_profile)) : [];
}

export function artworkPreviewKey(task: WebUITask): string {
  return JSON.stringify([
    editBindings().length > 0,
    task.outputs?.map(output => [output.attachment_warning, output.attachments?.map(item => [item.index, item.role]),
      Boolean(taskInteractionId(task, output.index)), output.has_transparency]),
  ]);
}

function canChangeDraft(): boolean {
  const { methods } = getLegacyBridge();
  if (!methods.isOutputSettingsLocked?.()) return true;
  methods.setStatus?.(translate("output.lock.lockedHint"), "error");
  return false;
}

export function syncArtworkTools(card: HTMLElement, task: WebUITask, index: number, url: string): void {
  const host = card.querySelector(".preview-overlay");
  if (!host) return;
  host.querySelector(".artwork-tools")?.remove();
  const files = artworkActionsHtml(task.task_id, task.outputs?.find(item => item.index === index));
  const edit = editBindings().length > 0;
  const continuation = Boolean(taskInteractionId(task, index));
  if (!files && !edit && !continuation) return;
  const row = document.createElement("div");
  row.className = "artwork-actions artwork-tools";
  row.innerHTML = `${files}
    ${edit ? `<button type="button" data-artwork-edit>${escapeHtml(translate("artwork.process"))}</button>` : ""}
    ${continuation ? `<button type="button" data-artwork-continue>${escapeHtml(translate("artwork.continue"))}</button>` : ""}`;
  row.addEventListener("click", event => {
    event.stopPropagation();
    const target = event.target as Element;
    if (target.closest("[data-artwork-open]")) openArtwork(task, index);
    if (target.closest("[data-artwork-edit]") && canChangeDraft()) openTools(url);
    if (target.closest("[data-artwork-continue]") && canChangeDraft() && !continueGeminiInteraction(task, index)) {
      getLegacyBridge().methods.setStatus?.(translate("modelSelection.providerUnavailable"), "error");
    }
  });
  host.prepend(row);
}

function openTools(url: string): void {
  const { state, methods, els } = getLegacyBridge();
  const entries = editBindings();
  if (!entries.length) {
    methods.setStatus?.(translate("modelSelection.providerUnavailable"), "error");
    return;
  }
  const choices = [
    ["cutout", translate("artwork.cutout")], ["mask", translate("imageEditor.mask")],
    ["layers", translate("gemini.task.layers")], ["svg", "SVG"],
    ["upscale", translate("gemini.task.upscale")], ["depth", translate("gemini.task.depth")],
    ["normals", translate("gemini.task.normals")], ["segmentation", translate("gemini.task.segmentation")],
  ];
  const overlay = artworkDialog(translate("artwork.process"), `
    <div class="artwork-source">
      <img src="${escapeHtml(url)}" class="transparency-grid" alt="">
      <div><strong>Nano Banana 3</strong><p>${escapeHtml(translate("artwork.draftHint"))}</p></div>
    </div>
    <label class="artwork-provider">${escapeHtml(translate("modelSelection.provider"))}<select></select></label>
    <div class="artwork-choices">
      ${choices.map(([id, label]) => `<button type="button" data-operation="${id}">${escapeHtml(label)}</button>`).join("")}
    </div>
    <span class="artwork-error" role="alert"></span>`);
  const select = overlay.querySelector("select")!;
  entries.forEach(({ selectionKey, provider, binding }) => {
    const multiple = entries.some(entry => entry.provider.id === provider.id && entry.binding.id !== binding.id);
    const label = multiple ? `${provider.name} · ${binding.display_name || binding.remote_model_id} (${binding.protocol_profile})` : provider.name;
    select.add(new Option(label, selectionKey, false, selectionKey === state.lastProviderSelectionByModel[NANO_BANANA_3]));
  });
  overlay.querySelector(".artwork-choices")!.addEventListener("click", async event => {
    const button = (event.target as Element).closest("button");
    const operation = button?.dataset.operation;
    if (!operation || select.disabled) return;
    const error = overlay.querySelector<HTMLElement>(".artwork-error")!;
    error.textContent = "";
    select.disabled = true;
    const buttons = overlay.querySelectorAll<HTMLButtonElement>("[data-operation]");
    buttons.forEach(item => { item.disabled = true; });
    try {
      const file: File = await methods.imageFileFromUrl(url, "conjure.png");
      if (!overlay.isConnected) return;
      if (file.size > 50 * 1024 * 1024) {
        error.textContent = translate("referenceFiles.errorTooLarge");
        return;
      }
      const entry = editBindings().find(item => item.selectionKey === select.value);
      if (!entry || methods.isOutputSettingsLocked?.()) {
        error.textContent = translate(entry ? "output.lock.lockedHint" : "modelSelection.providerUnavailable");
        return;
      }
      // The file is local and readable. Preserve the previous composer before changing inputs.
      state.taskInputRestoreSeq += 1;
      methods.clearImages();
      methods.clearTaskParameterInspection?.();
      methods.setPromptText(operation === "cutout" ? translate("artwork.cutoutPrompt")
        : operation === "svg" ? translate("artwork.svgPrompt") : "");
      methods.addImageFiles([file]);
      if (state.selectedModelId !== NANO_BANANA_3) selectConcreteModel(NANO_BANANA_3);
      selectGenerationProvider(entry.selectionKey);
      restoreNanoBananaParameters({
        "gemini.task": ["cutout", "mask"].includes(operation) ? "standard" : operation,
        "gemini.background": operation === "cutout" ? "transparent" : "auto",
        "gemini.store_interaction": false,
        "canvas.aspect_ratio": "auto",
        "canvas.resolution": operation === "upscale" ? "2K" : "1K",
        "output.count": 1,
      }, entry.provider.id, entry.binding.id);
      methods.updatePromptCount?.();
      methods.refreshOutputSettingsLock?.();
      overlay.remove();
      window.requestAnimationFrame(() => {
        if (operation === "mask") methods.openImageEditor?.(0, { mask: true });
        else els.promptEditor?.focus();
      });
    } catch {
      error.textContent = translate("imageEditor.loadForEditFailed");
    } finally {
      select.disabled = false;
      buttons.forEach(item => { item.disabled = false; });
    }
  });
}
