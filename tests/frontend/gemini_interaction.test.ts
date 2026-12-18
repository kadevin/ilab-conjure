import assert from "node:assert/strict";
import test from "node:test";
import { continueGeminiInteraction, taskInteractionId } from "../../codex_image/webui/frontend/src/gemini-interaction";
import { evaluateProviderCredentialSave } from "../../codex_image/webui/frontend/src/api-provider-credentials";
import {
  availableProtocolsForModel, bindingFromProtocol, compatibilityForBinding,
  protocolForBinding, bindingTemplateSuggestion,
} from "../../codex_image/webui/frontend/src/provider-model-bindings";

const snapshot = {
  canonical_model_id: "nano-banana-3", protocol_profile: "gemini_interactions",
  requested_parameters: { "gemini.store_interaction": true },
};
const usage = (id: string) => ({ provider_metadata: { interaction_id: id } });

test("only the originating saved interaction can be continued", () => {
  const task: any = { generation_snapshot: snapshot, tool_usage: usage("turn-2") };
  assert.equal(taskInteractionId(task), "turn-2");
  assert.equal(taskInteractionId(task, 1), "turn-2");
  assert.equal(taskInteractionId({ ...task, generation_snapshot: { ...snapshot, requested_parameters: {} } }), "");
  assert.equal(taskInteractionId({ ...task, generation_snapshot: { ...snapshot, protocol_profile: "gemini_generate_content" } }), "");
  assert.equal(taskInteractionId({ ...task, tool_usage: null }), "");
});

test("multi-output continuation follows the original slot even after other outputs were removed", () => {
  const task: any = { generation_snapshot: snapshot, total_count: 4,
    tool_usage: usage("turn-1"), tool_usages: [usage("turn-1"), usage("turn-4")],
    outputs: [{ index: 1, tool_usage: usage("turn-1") }, { index: 4, tool_usage: usage("turn-4") }] };
  assert.equal(taskInteractionId(task), "");
  assert.equal(taskInteractionId(task, 1), "turn-1");
  assert.equal(taskInteractionId(task, 2), "");
  assert.equal(taskInteractionId(task, 4), "turn-4");
});

test("Google-only bindings round trip and do not expose saved OAuth credentials to API key providers", () => {
  assert.equal(availableProtocolsForModel("nano-banana-2").includes("gemini_interactions"), false);
  const base = { id: "google", api_key_set: true };
  const drafts = (["gemini_vertex_generate_content", "gemini_interactions"] as const).map((protocol) => {
    const binding = bindingFromProtocol("b1", snapshot.canonical_model_id, "gemini-nano-banana-3", protocol);
    assert.equal(protocolForBinding(binding), protocol);
    assert.equal(compatibilityForBinding(binding), "standard");
    return { ...base, bindings: [binding], ...bindingTemplateSuggestion(protocol) };
  });
  assert.equal(drafts[0]?.bindings[0]?.parameter_codec, "gemini_generate_content_image_config");
  assert.equal(drafts[1]?.bindings[0]?.parameter_codec, "gemini_interactions_image");
  assert.equal(evaluateProviderCredentialSave(drafts[0], [drafts[1]]).kind, "key_required");
  assert.equal(evaluateProviderCredentialSave(drafts[1], [drafts[0]]).kind, "key_required");
});

test("continuing a selected result preserves a typed draft and refuses a changed remote binding", () => {
  const previousWindow = (globalThis as any).window;
  const id = snapshot.canonical_model_id;
  const binding = { id: "b1", operations: ["generate"], canonical_model_id: id,
    protocol_profile: snapshot.protocol_profile, remote_model_id: "official-model" };
  const task: any = { task_id: "result", generation_snapshot: { ...snapshot, provider_id: "p1",
    binding_id: binding.id, remote_model_id: binding.remote_model_id }, tool_usage: usage("saved-turn") };
  const state: any = {
    mode: "generate", images: [], referenceFiles: [], taskInputRestoreSeq: 0, selectedModelId: id,
    lastProviderByModel: {}, lastProviderSelectionByModel: {}, parameterDraftsByModel: {},
    generationCatalog: { codex: { mode: "images" }, default_provider_by_model: {},
      providers: [{ id: "p1", available: true, bindings: [binding] }],
      models: [{ id, parameters: ["gemini.task", "gemini.store_interaction", "gemini.previous_interaction_id"].map(key =>
        ({ id: key, value_type: key === "gemini.store_interaction" ? "boolean" : "string", allowed_values: [] })) }] },
  };
  let prompt = "my next change";
  const methods = { getPromptText: () => prompt, setPromptText: (value: string) => { prompt = value; } };
  (globalThis as any).window = { __codexImageWebUI: { state, els: {}, methods } };
  try {
    binding.remote_model_id = "changed-model";
    assert.equal(continueGeminiInteraction(task), false);
    assert.equal(state.taskInputRestoreSeq, 0);
    binding.remote_model_id = "official-model";
    assert.equal(continueGeminiInteraction(task), true);
    assert.equal(state.selectedProviderId, "p1");
    assert.equal(state.interactionBindingKey, "p1::b1");
    assert.equal(state.parameterDraftsByModel[id]["gemini.previous_interaction_id"], "saved-turn");
    assert.equal(state.parameterDraftsByModel[id]["gemini.store_interaction"], true);
    assert.equal(prompt, "my next change");
  } finally {
    (globalThis as any).window = previousWindow;
  }
});
