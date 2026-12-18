import { composerHasChanges, markComposerBaseline, preserveComposerDraft } from "./composer-draft";
import { renderCurrentModelParameters, setParameterValue } from "./model-parameters";
import { selectConcreteModel } from "./model-selection";
import { eligibleProviderBindings, selectGenerationProvider } from "./provider-selection";
import { getLegacyBridge } from "./state";
import type { WebUITask } from "./types";

const MODEL = "nano-banana-3";
const PROFILE = "gemini_interactions";

export function taskInteractionId(task: WebUITask | null | undefined, outputIndex?: number): string {
  if (!task) return "";
  const snapshot = task.generation_snapshot;
  if (snapshot?.canonical_model_id !== MODEL || snapshot.protocol_profile !== PROFILE
      || snapshot.requested_parameters?.["gemini.store_interaction"] !== true) return "";
  const outputs = Array.isArray(task.outputs) ? task.outputs : [];
  const selected = outputs.find((item, index) => Number(item.index ?? index + 1) === outputIndex);
  const multiple = Math.max(outputs.length, Number(task.total_count || 0), task.tool_usages?.length || 0) > 1;
  const usages = multiple && outputIndex !== undefined ? [selected?.tool_usage] : [
    task.tool_usage,
    ...(Array.isArray(task.tool_usages) ? task.tool_usages : []),
    ...outputs.map((output) => output?.tool_usage),
  ];
  const ids = new Set<string>();
  for (const usage of usages) {
    const metadata = usage?.provider_metadata;
    if (!metadata || typeof metadata !== "object") continue;
    const entries = "requests" in metadata && Array.isArray(metadata.requests) ? metadata.requests : [metadata];
    for (const entry of entries) {
      const id = entry?.interaction_id;
      if (typeof id === "string" && id.trim()) ids.add(id);
    }
  }
  // Independent generations can each have a different parent. Never guess.
  return ids.size === 1 ? [...ids][0]! : "";
}

export function continueGeminiInteraction(task: WebUITask, outputIndex?: number): boolean {
  const id = taskInteractionId(task, outputIndex);
  const { state, methods, els } = getLegacyBridge();
  const catalog = state.generationCatalog;
  const snapshot = task.generation_snapshot;
  if (!id || !snapshot || !catalog) return false;
  const target = eligibleProviderBindings(catalog, MODEL, "generate").find(({ provider, binding }) =>
    provider.id === snapshot.provider_id && binding.id === snapshot.binding_id
    && binding.protocol_profile === PROFILE && binding.remote_model_id === snapshot.remote_model_id);
  if (!target) return false;

  // Stash any unsent attachments with the existing draft recovery mechanism.
  // A follow-up turn starts with no copies of the previous turn's inputs.
  const changed = composerHasChanges();
  const keepText = changed && !state.images.length && !state.referenceFiles.length;
  if (changed && !keepText) preserveComposerDraft();
  state.taskInputRestoreSeq += 1;
  methods.revokeUploadPreviewUrls?.(state.images);
  state.images = [];
  state.referenceFiles = [];
  if (!keepText) methods.setPromptText?.("");
  methods.renderImageStrip?.();
  methods.renderReferenceFiles?.();
  methods.unlockOutputSettings?.();
  methods.clearTaskParameterInspection?.();
  methods.setMode?.("generate");
  if (state.selectedModelId !== MODEL) selectConcreteModel(MODEL);
  selectGenerationProvider(target.selectionKey);
  setParameterValue(MODEL, "gemini.task", "standard");
  setParameterValue(MODEL, "gemini.store_interaction", true);
  setParameterValue(MODEL, "gemini.previous_interaction_id", id);
  renderCurrentModelParameters();
  methods.updateRequestPreview?.();
  methods.updatePromptCount?.();
  if (!keepText) markComposerBaseline();
  els.promptEditor?.focus();
  return true;
}
