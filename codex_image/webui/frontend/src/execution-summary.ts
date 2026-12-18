import { nanoBananaOptionLabel } from "./nano-banana";
import { currentGenerationSelection } from "./generation-request";
import { getLegacyBridge } from "./state";
import { formatTranslation, translate } from "./i18n";
export function updateExecutionSummary(): void {
  const element = document.getElementById("executionSummary");
  if (!element) return;
  const selection = currentGenerationSelection();
  const { state } = getLegacyBridge();
  const model = state.generationCatalog?.models.find(item => item.id === selection.canonicalModelId);
  const provider = state.generationCatalog?.providers.find(item => item.id === selection.providerId);
  const p = selection.parameters;
  const size = String(p["canvas.size"] || p["canvas.custom_size"] || nanoBananaOptionLabel("canvas.aspect_ratio", p["canvas.aspect_ratio"] || "")).replace(/(\d+)x(\d+)/i, "$1 × $2");
  const resolution = p["canvas.custom_size"] ? "" : String(p["output.resolution"] || p["canvas.resolution"] || "");
  const task = p["gemini.task"] && p["gemini.task"] !== "standard" ? nanoBananaOptionLabel("gemini.task", p["gemini.task"]) : "";
  element.textContent = [translate("ux.execution"), model?.display_name || translate("modelSelection.providerUnavailable"), provider?.name, task, size, resolution, formatTranslation("ux.imageCount", { count: Number(p["output.count"] || 1) }), (p["gpt.background"] || p["gemini.background"]) === "transparent" ? translate("output.transparentBackground") : ""].filter(Boolean).join(" · ");
  element.title = element.textContent;
  element.dataset.modelId = selection.canonicalModelId;
  element.dataset.providerId = selection.providerId;
  element.dataset.parameters = JSON.stringify(p);
}
