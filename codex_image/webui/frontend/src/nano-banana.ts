import type { CatalogParameterDefinition } from "./types";
import { translate } from "./i18n";

export const NANO_BANANA_3 = "nano-banana-3";

export function isNanoBananaProfile(profile = ""): boolean {
  return ["gemini_generate_content", "gemini_change2pro_generate_content",
    "gemini_vertex_generate_content", "gemini_interactions"].includes(profile);
}

export function nanoBananaDimensionsValid(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width * height >= 512 ** 2 && width * height <= 2048 ** 2
    && Math.max(width, height) <= 8 * Math.min(width, height);
}

export function validNanoBananaSize(value: unknown): boolean {
  const match = typeof value === "string" && /^([1-9]\d{0,3})x([1-9]\d{0,3})$/.exec(value);
  return !!match && nanoBananaDimensionsValid(Number(match[1]), Number(match[2]));
}

export function nanoBananaOptionLabel(id: string, value: unknown): string {
  if (id === "gemini.task") return value === "svg" ? "SVG" : translate(`gemini.task.${value}`);
  if (id === "gemini.background" && value !== "auto") return translate(`gemini.background.${value}`);
  if (id === "gemini.thinking" && value === "minimal") return translate("gemini.minimal");
  if (id === "gemini.thinking" || ((id === "gemini.background" || id === "canvas.aspect_ratio") && value === "auto")) {
    return translate(`history.quality.${value}`);
  }
  if (id === "canvas.resolution" && value === "custom") return translate("output.sizeCustom");
  return String(value);
}

export function nanoBananaTaskTitle(task: any): string {
  const operation = task?.gemini_task || task?.generation_snapshot?.requested_parameters?.["gemini.task"];
  return nanoBananaPromptOptional(operation) ? nanoBananaOptionLabel("gemini.task", operation) : "";
}

export function nanoBananaPromptOptional(task: unknown): boolean {
  return ["upscale", "layers", "depth", "normals", "segmentation"].includes(String(task));
}

// Keep the user's original draft intact. The editor and the outgoing request share these constraints.
export function nanoBananaControls(draft: Record<string, unknown>, profile: string, masked: boolean) {
  const values = { ...draft };
  const native = isNanoBananaProfile(profile);
  const interactions = profile === "gemini_interactions";
  const hidden = new Set<string>();
  const omit = (...keys: string[]) => {
    for (const key of keys) {
      hidden.add(key);
      delete values[key];
    }
  };
  if (!native) {
    omit("gemini.task", "gemini.background", "gemini.thinking");
    if (profile !== "openai_images") omit("gemini.google_search", "gemini.safety_settings");
  }
  const task = String(values["gemini.task"] || "standard");
  const upscale = task === "upscale";
  const maskActive = native && masked && !upscale && task !== "svg";
  const layers = task === "layers";
  if (!interactions) omit("gemini.store_interaction");
  const safety = values["gemini.safety_settings"];
  if (interactions && safety && typeof safety === "object") {
    // An imported custom preset may use a threshold unavailable on Interactions.
    values["gemini.safety_settings"] = Object.fromEntries(
      Object.entries(safety).filter(([, threshold]) => threshold !== "BLOCK_NONE"),
    );
  }
  if (!interactions || task === "svg" || !values["gemini.store_interaction"]) omit("gemini.previous_interaction_id");
  if (task !== "standard") values["output.count"] = 1;
  if (task === "layers" || upscale) omit("gemini.background");
  if (upscale) omit("gemini.thinking");
  if (upscale || task === "svg") omit("gemini.google_search");

  const resolutions = maskActive || layers ? ["1K", "2K"] : upscale ? ["2K", "4K", "8K"] : ["1K", "2K", "4K"];
  if (!upscale && !maskActive && native) {
    if (!layers) resolutions.push("8K");
    if (profile === "gemini_vertex_generate_content") resolutions.push("custom");
  }
  if (!resolutions.includes(String(values["canvas.resolution"]))) {
    values["canvas.resolution"] = maskActive || upscale || layers ? "2K" : "1K";
  }
  if (values["canvas.resolution"] !== "custom") omit("canvas.custom_size");
  else omit("canvas.aspect_ratio");
  if (upscale || maskActive) values["canvas.aspect_ratio"] = "auto";

  function definitions(items: CatalogParameterDefinition[]) {
    const order = ["gemini.task", "output.count", "canvas.aspect_ratio", "canvas.resolution", "canvas.custom_size",
      "gemini.background", "gemini.thinking", "gemini.safety_settings", "gemini.google_search"];
    const rank = (id: string) => order.includes(id) ? order.indexOf(id) : order.length;
    const visible = items.filter(item => !hidden.has(item.id));
    if (native) visible.sort((a, b) => rank(a.id) - rank(b.id));
    return visible.map(item => {
      if (item.id === "canvas.resolution") return { ...item, allowed_values: resolutions, full_width: native };
      if (item.id === "gemini.thinking" && layers) return { ...item, full_width: true };
      if (item.id === "canvas.aspect_ratio" && (upscale || maskActive)) return null;
      if (item.id === "output.count" && task !== "standard") return null;
      if (item.id === "gemini.task") {
        const allowed = item.allowed_values.filter(option => !masked || option === task || !["upscale", "svg"].includes(String(option)));
        return { ...item, allowed_values: allowed, full_width: task !== "standard" };
      }
      return item;
    }).filter((item): item is CatalogParameterDefinition => !!item);
  }
  const previous = String(values["gemini.previous_interaction_id"] || "").trim();
  if (previous) values["gemini.previous_interaction_id"] = previous;
  else delete values["gemini.previous_interaction_id"];
  return { values, definitions, task };
}
