import type { CatalogModel, GenerationCatalog } from "./types";
import { getLegacyBridge } from "./state";

/** GPT Image knowledge is derived from the generation catalog (fetched at boot),
 * never from a hardcoded model list. The catalog's `gpt-image` family is the
 * single source of truth for which canonical models share GPT Image controls. */
export function catalogGptImageModels(catalog: GenerationCatalog | null | undefined): CatalogModel[] {
  return (catalog?.models || []).filter((model) => model.family_id === "gpt-image");
}

/** True when `modelId` is a member of the catalog's GPT Image family.
 * When `catalog` is null (unloaded or failed), the fallback treats known
 * versioned ids — `gpt-image-2` and any `gpt-image-2.<n>-*` variant — as GPT
 * Image, preserving the legacy pre-catalog behavior without pinning releases. */
export function isGptImageModel(catalog: GenerationCatalog | null | undefined, modelId: unknown): boolean {
  const id = String(modelId || "");
  if (!id) return false;
  if (catalog) return catalogGptImageModels(catalog).some((model) => model.id === id);
  return id === "gpt-image-2" || /^gpt-image-2\.\d+-/.test(id);
}

/** True when the catalog model exposes a GPT parameter (e.g. "gpt.complexity").
 * Version capabilities are read from catalog parameter definitions, never from
 * id string pinning. */
export function gptModelHasParameter(catalog: GenerationCatalog | null | undefined, modelId: string | null | undefined, parameterId: string): boolean {
  const model = catalog?.models.find((item) => item.id === modelId);
  if (!model) return false;
  return model.parameters.some((parameter) => parameter.id === parameterId);
}

/** True when the catalog model is a GPT Image family member carrying every
 * listed parameter — e.g. the 2.6 generation ("gpt.complexity"). With no
 * catalog, falls back to the versioned-id pattern for continuity. */
export function gptModelAtLeast26(catalog: GenerationCatalog | null | undefined, modelId: string | null | undefined): boolean {
  if (catalog) return gptModelHasParameter(catalog, modelId, "gpt.complexity");
  return /^gpt-image-2\.[6-9]|^gpt-image-[3-9]/.test(String(modelId || ""));
}

/** The live generation catalog when the UI bridge is up; null in bare-module
 * contexts (tests, workers) where callers pass an explicit catalog instead. */
export function currentGenerationCatalog(): GenerationCatalog | null {
  try {
    return getLegacyBridge().state.generationCatalog;
  } catch {
    return null;
  }
}
