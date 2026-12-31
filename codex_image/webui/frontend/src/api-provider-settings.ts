import { resetApiAdvancedSettings } from "./api-advanced-settings";
import { updateModeSpecificSettings } from "./api-mode-settings";
import { handleProviderBindingEditorChange as updateBindingEditor } from "./api-provider-binding-editor";
import type {
  ProviderOriginChangeConfirmation,
} from "./api-provider-credentials";
import {
  clearProviderApiKeyInputs,
  evaluateProviderCredentialSave,
  isConfirmedProviderOriginChange,
  usesVertexOAuth,
} from "./api-provider-credentials";
import {
  apiProviderMatchesSearch,
  scrollActiveApiProviderCardIntoView,
  updateApiProviderListPresentation,
} from "./api-provider-list-ui";
import { applyProviderDraft, normalizeApiImagesConcurrency, normalizeApiProvider, normalizeApiSettings, normalizeCodexMode, supportsSvgAuthorModel, withoutApiProvider } from "./api-provider-model";
import { apiSettingsSavePayload, patchApiSettings } from "./api-provider-save";
import {
  cancelApiProviderSortInteraction,
  isCompleteProviderOrder,
} from "./api-provider-sort";
import { refreshHealth } from "./auth-source";
import { formatTranslation, translate } from "./i18n";
import { refreshGenerationCatalog } from "./model-catalog";
import {
  availableProtocolsForModel,
  bindingFromProtocol,
  openProviderBindingCard,
  readProviderBindingCards,
  renderProviderBindingCards,
  validateProviderBindingOverlaps
} from "./provider-model-bindings";
import { providerBindingSelectionKey, selectedProviderBinding } from "./provider-selection";
import { getLegacyBridge } from "./state";
import {
  API_SETTINGS_STORAGE_KEY,
  DEFAULT_API_BASE_URL,
  DEFAULT_API_IMAGE_MODEL,
  DEFAULT_API_IMAGES_CONCURRENCY,
  DEFAULT_API_MODE
} from "./state-defaults";
import { closeSystemSettingsModal, openSystemSettingsModal, positionSystemSettingsModal } from "./system-settings";
export { normalizeApiImagesConcurrency, normalizeApiProvider, normalizeApiSettings } from "./api-provider-model";

const bridge = getLegacyBridge();
const state = bridge.state;
const els = bridge.els;
let apiSettingsAutosaveTimerId: number | null = null;
let apiSettingsSaving = false;

function legacyMethod(name: string, ...args: any[]): any {
  const method = getLegacyBridge().methods[name];
  if (typeof method !== "function") {
    throw new Error("Legacy method " + name + " is not initialized");
  }
  return method(...args);
}

function setStatus(message: any, type?: any): void { legacyMethod("setStatus", message, type); }
function updateRequestPreview(): void { legacyMethod("updateRequestPreview"); }
function closePromptPopover(): void { legacyMethod("closePromptPopover"); }
function openConfirmPopover(...args: any[]): void { legacyMethod("openConfirmPopover", ...args); }

function appendProviderIdentity(target: HTMLElement, provider: any, className: string): void {
  const icon = String(provider?.icon_emoji || "").trim();
  if (icon) {
    const emoji = document.createElement("span");
    emoji.className = "api-provider-emoji";
    emoji.setAttribute("aria-hidden", "true");
    emoji.textContent = icon;
    target.append(emoji);
  }
  const label = document.createElement("span");
  label.className = className;
  label.textContent = provider?.name || provider?.id || "";
  target.append(label);
}

function providerById(providerId: any, settings: any = state.apiSettings): any {
  const normalized = normalizeApiSettings(settings);
  return normalized.providers.find((provider: any) => provider.id === providerId) || normalized.providers[0];
}

function providerMode(provider: any): string {
  const binding = provider?.bindings?.find?.((item: any) => item.canonical_model_id === "gpt-image-2") || provider?.bindings?.[0];
  return binding?.protocol_profile === "openai_responses" ? "responses" : DEFAULT_API_MODE;
}

export function updateProviderBindingCount(): void {
  const count = readProviderBindingCards(els.apiProviderBindings).length;
  setElementText(els.providerBindingsCount, `(${count})`);
}

function providerHasApiKey(provider: any): boolean {
  return Boolean(provider?.api_key || provider?.api_key_set);
}

function providerKeyLabel(provider: any): string {
  if (!providerHasApiKey(provider)) return translate("apiSettings.keyNotSet");
  return provider.api_key_masked || translate("apiSettings.keySaved");
}

function providerMetaLabel(provider: any): string {
  const count = `${translate("apiSettings.modelBindings")} (${provider?.bindings?.length || 0})`;
  const names = (provider?.bindings || []).map((binding: any) =>
    state.generationCatalog?.models?.find((model: any) => model.id === binding.canonical_model_id)?.display_name);
  return [count, ...new Set(names.filter(Boolean))].join(" · ");
}

function uniqueCopiedProviderId(provider: any): string {
  const base = String(provider?.id || provider?.name || "provider")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    || "provider";
  const existing = new Set((state.apiSettings.providers || []).map((item: any) => item.id));
  const root = `${base}-copy`;
  if (!existing.has(root)) return root;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${root}-${index}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `provider-${Date.now()}`;
}

function copiedProviderName(provider: any): string {
  const sourceName = String(provider?.name || provider?.id || translate("apiSettings.newProvider")).trim();
  const rootName = formatTranslation("apiSettings.copyProviderName", { name: sourceName });
  const existing = new Set((state.apiSettings.providers || []).map((item: any) => String(item.name || "").trim()));
  if (!existing.has(rootName)) return rootName;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${rootName} ${index}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${rootName} ${Date.now()}`;
}

function setElementText(element: any, value: any): void {
  if (element) element.textContent = String(value ?? "");
}

export function setApiKeyRevealVisible(visible: boolean): void {
  if (!els.apiKey) return;
  const canReveal = Boolean(els.apiKey.value);
  const shouldReveal = Boolean(visible && canReveal);
  els.apiKey.type = shouldReveal ? "text" : "password";
  els.apiKeyRevealButton?.setAttribute("aria-pressed", shouldReveal ? "true" : "false");
  const label = translate(shouldReveal ? "apiSettings.hideApiKey" : "apiSettings.showApiKey");
  els.apiKeyRevealButton?.setAttribute("aria-label", label);
  els.apiKeyRevealButton?.setAttribute("title", label);
  els.apiKeyRevealButton?.classList.toggle("active", shouldReveal);
}

export function hideApiKeyReveal(): void {
  setApiKeyRevealVisible(false);
}

export function updateApiKeyRevealButton(): void {
  if (!els.apiKeyRevealButton) return;
  const canReveal = Boolean(els.apiKey?.value);
  if (canReveal) els.apiKey?.removeAttribute("aria-invalid");
  if (!canReveal) hideApiKeyReveal();
  els.apiKeyRevealButton.disabled = !canReveal;
  const label = translate("apiSettings.showApiKey");
  els.apiKeyRevealButton.setAttribute("aria-label", label);
  els.apiKeyRevealButton.setAttribute("title", label);
}

export function revealApiKeyWhilePressed(event?: Event): void {
  if (!els.apiKey?.value || els.apiKeyRevealButton?.disabled) return;
  event?.preventDefault();
  setApiKeyRevealVisible(true);
}

function scrollApiProviderEditorIntoView(): void {
  window.requestAnimationFrame(() => {
    els.apiProviderEditor?.parentElement?.scrollTo({ top: 0 });
  });
}

function setApiProviderEditorVisible(visible: boolean): void {
  els.apiProviderSection?.classList.toggle("editing", visible);
  els.apiProviderSection?.setAttribute("aria-hidden", visible ? "true" : "false");
  if (visible) els.apiProviderSection?.setAttribute("inert", "");
  else els.apiProviderSection?.removeAttribute("inert");
  els.apiProviderEditor?.classList.toggle("hidden", !visible);
  els.apiProviderEditor?.setAttribute("aria-hidden", visible ? "false" : "true");
  els.apiProviderDetail?.classList.toggle("hidden", visible);

  if (els.editApiProviderButton) els.editApiProviderButton.disabled = visible;
  if (els.addApiProviderButton) els.addApiProviderButton.disabled = visible;
  if (els.copyApiProviderButton) els.copyApiProviderButton.disabled = visible;
  if (els.sortApiProvidersButton) els.sortApiProvidersButton.disabled = visible;
  if (els.deleteApiProviderButton) {
    els.deleteApiProviderButton.disabled = visible || normalizeApiSettings(state.apiSettings).providers.length <= 1;
  }
  if (!visible) hideApiKeyReveal();
}

function apiProviderEditorActive(): boolean {
  return Boolean(state.apiProviderEditingId && state.apiProviderDraft);
}

export function syncSvgAuthorModelVisibility(): void {
  const official = supportsSvgAuthorModel(els.apiBaseUrl?.value);
  const input = els.apiSvgAuthorModel;
  if (input) {
    input.placeholder = formatTranslation("apiSettings.svgAuthorDefault", { model: input.dataset.defaultModel });
    setElementText(els.apiSvgAuthorModelSummary, input.value.trim() || input.placeholder);
    if (!official) input.removeAttribute("aria-invalid");
  }
  els.apiSvgAuthorModelField?.classList.toggle("hidden", !official);
}

function draftProviderFromForm(): any {
  const draft = state.apiProviderDraft || activeApiProvider();
  const bindingCards = readProviderBindingCards(els.apiProviderBindings);
  return normalizeApiProvider({
    ...draft,
    name: els.apiProviderName?.value || draft.name,
    icon_emoji: els.apiProviderIconEmoji ? els.apiProviderIconEmoji.value : draft.icon_emoji,
    base_url: els.apiBaseUrl?.value || DEFAULT_API_BASE_URL,
    svg_author_model: els.apiSvgAuthorModel?.value ?? draft.svg_author_model,
    api_key: els.apiKey?.value || "",
    concurrency: normalizeApiImagesConcurrency(els.apiImagesConcurrency?.value),
    bindings: bindingCards,
    default_model_ids: bindingCards.filter((binding) => binding.is_default).map((binding) => binding.canonical_model_id),
    api_key_set: Boolean(draft.api_key_set || draft.api_key || draft.api_key_source_provider_id),
    api_key_masked: draft.api_key_masked,
    api_key_source_provider_id: draft.api_key_source_provider_id,
  }, 0);
}

function writeProviderForm(provider: any): void {
  if (els.apiProviderName) els.apiProviderName.value = provider.name || "";
  if (els.apiProviderIconEmoji) els.apiProviderIconEmoji.value = provider.icon_emoji || "";
  if (els.apiBaseUrl) els.apiBaseUrl.value = provider.base_url || DEFAULT_API_BASE_URL;
  if (els.apiSvgAuthorModel) {
    els.apiSvgAuthorModel.value = provider.svg_author_model || "";
    els.apiSvgAuthorModel.removeAttribute("aria-invalid");
  }
  if (els.apiSvgAuthorModelField) els.apiSvgAuthorModelField.open = Boolean(provider.svg_author_model);
  syncSvgAuthorModelVisibility();
  if (els.apiImagesConcurrency) els.apiImagesConcurrency.value = String(normalizeApiImagesConcurrency(provider.concurrency ?? provider.images_concurrency));
  if (els.apiKey) {
    els.apiKey.value = provider.api_key || "";
    els.apiKey.removeAttribute("aria-invalid");
    els.apiKey.dataset.vertexOAuth = String(usesVertexOAuth(provider));
    if (provider.api_key_set && !provider.api_key) els.apiKey.dataset.i18nAttr = "placeholder:apiSettings.savedKeyPlaceholder";
    else delete els.apiKey.dataset.i18nAttr;
    els.apiKey.placeholder = provider.api_key_set && !provider.api_key
      ? translate("apiSettings.savedKeyPlaceholder")
      : usesVertexOAuth(provider) ? "OAuth 2.0" : "sk-...";
  }
  hideApiKeyReveal();
  updateApiKeyRevealButton();
  renderProviderBindingCards(
    els.apiProviderBindings,
    provider.bindings || [],
    state.generationCatalog?.models || [],
    provider.id,
    defaultsForProviderDraft(provider),
  );
  updateProviderBindingCount();
  resetApiAdvancedSettings();
}

function defaultsForProviderDraft(provider: any): Record<string, string> {
  const defaults = { ...(state.apiSettings.default_provider_by_model || {}) };
  Object.keys(defaults).forEach((modelId) => {
    if (defaults[modelId] === provider.id) delete defaults[modelId];
  });
  (provider.default_model_ids || []).forEach((modelId: string) => { defaults[modelId] = provider.id; });
  return defaults;
}

export function renderApiProviderList(): void {
  cancelApiProviderSortInteraction(true);
  const settings = normalizeApiSettings(state.apiSettings);
  state.apiSettings = settings;
  const sorting = Boolean(state.apiProviderSortMode && settings.providers.length > 1);
  const searchQuery = updateApiProviderListPresentation(settings.providers.length, sorting);
  setElementText(els.apiProviderCount, `(${settings.providers.length})`);
  if (els.sortApiProvidersButton) {
    const canSort = settings.providers.length > 1;
    els.sortApiProvidersButton.classList.toggle("hidden", !canSort);
    els.sortApiProvidersButton.classList.toggle("active", sorting);
    els.sortApiProvidersButton.disabled = apiProviderEditorActive() || !canSort;
    els.sortApiProvidersButton.textContent = translate(sorting ? "apiSettings.finishSortProviders" : "apiSettings.sortProviders");
    els.sortApiProvidersButton.setAttribute("aria-pressed", sorting ? "true" : "false");
  }
  els.addApiProviderButton?.classList.toggle("hidden", sorting || apiProviderEditorActive());
  if (!els.apiProviderList) return;
  els.apiProviderList.classList.toggle("is-sorting", sorting);
  els.apiProviderList.setAttribute("role", sorting ? "list" : "listbox");
  if (sorting) {
    const rows = settings.providers.map((provider: any) => {
      const row = document.createElement("div");
      row.className = `api-provider-sort-row${provider.id === settings.active_provider_id ? " active" : ""}`;
      row.dataset.apiProviderId = provider.id;
      row.setAttribute("role", "listitem");
      const content = document.createElement("div");
      content.className = "api-provider-sort-content";
      const name = document.createElement("strong");
      name.className = "api-provider-sort-name";
      appendProviderIdentity(name, provider, "api-provider-choice-label");
      const meta = document.createElement("span");
      meta.textContent = providerMetaLabel(provider);
      content.append(name, meta);
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "api-provider-sort-handle";
      handle.dataset.apiProviderId = provider.id;
      handle.dataset.apiProviderSortHandle = "";
      const handleLabel = formatTranslation("apiSettings.sortProviderHandleAria", {
        provider: provider.name || provider.id,
      });
      handle.setAttribute("aria-label", handleLabel);
      handle.setAttribute("title", handleLabel);
      const grip = document.createElement("span");
      grip.className = "api-provider-sort-grip";
      grip.setAttribute("aria-hidden", "true");
      for (let dotIndex = 0; dotIndex < 6; dotIndex += 1) {
        grip.append(document.createElement("span"));
      }
      handle.append(grip);
      row.append(content, handle);
      return row;
    });
    els.apiProviderList.replaceChildren(...rows);
    return;
  }
  const visibleProviders = settings.providers.filter((provider: any) => apiProviderMatchesSearch(provider, searchQuery));
  const buttons = visibleProviders.map((provider: any) => {
    const button = document.createElement("button");
    const active = provider.id === settings.active_provider_id;
    button.type = "button";
    button.className = `api-provider-choice${active ? " active" : ""}`;
    button.dataset.apiProviderId = provider.id;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", active ? "true" : "false");
    const name = document.createElement("strong");
    name.className = "api-provider-choice-name";
    appendProviderIdentity(name, provider, "api-provider-choice-label");
    const meta = document.createElement("span");
    meta.textContent = providerMetaLabel(provider);
    button.title = [name.textContent, meta.textContent].join(" · ");
    button.append(name, meta);
    if (active) {
      const check = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      check.classList.add("api-provider-choice-check");
      check.setAttribute("viewBox", "0 0 24 24");
      check.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M9 16.2 4.8 12l-1.6 1.6L9 19.4 21 7.4l-1.6-1.6Z");
      check.append(path);
      button.append(check);
    }
    return button;
  });
  if (!buttons.length) {
    const empty = document.createElement("div");
    empty.className = "api-provider-search-empty";
    empty.textContent = translate("apiSettings.noProviderSearchResults");
    els.apiProviderList.replaceChildren(empty);
    return;
  }
  els.apiProviderList.replaceChildren(...buttons);
  if (!searchQuery) scrollActiveApiProviderCardIntoView(settings.active_provider_id, "center");
}

function renderApiProviderDetail(): void {
  const provider = activeApiProvider();
  setElementText(els.apiProviderDetailName, provider.name || provider.id);
  setElementText(els.apiProviderDetailBaseUrl, provider.base_url || DEFAULT_API_BASE_URL);
  if (els.apiProviderDetailName) els.apiProviderDetailName.title = provider.name || provider.id;
  if (els.apiProviderDetailBaseUrl) els.apiProviderDetailBaseUrl.title = provider.base_url || DEFAULT_API_BASE_URL;
  setElementText(els.apiProviderDetailKey, providerKeyLabel(provider));
  setElementText(els.apiProviderDetailConcurrency, normalizeApiImagesConcurrency(provider.concurrency ?? provider.images_concurrency));
}

function renderApiProviderEditor(): void {
  const editing = apiProviderEditorActive();
  const wasEditing = els.apiProviderEditor && !els.apiProviderEditor.classList.contains("hidden");
  setApiProviderEditorVisible(editing);
  if (editing) {
    const isNew = Boolean(state.apiProviderDraftIsNew);
    const titleKey = isNew ? "apiSettings.newProviderTitle" : "apiSettings.editProvider";
    if (els.apiProviderEditorTitle) els.apiProviderEditorTitle.dataset.i18n = titleKey;
    setElementText(els.apiProviderEditorTitle, translate(titleKey));
    writeProviderForm(state.apiProviderDraft);
  }
  if (wasEditing !== editing && !els.systemSettingsApiPanel?.hidden) positionSystemSettingsModal();
}

export function activeApiProvider(): any {
  const settings = normalizeApiSettings(state.apiSettings);
  state.apiSettings = settings;
  return settings.providers.find((provider: any) => provider.id === settings.active_provider_id) || settings.providers[0];
}

export function restoreApiSettings(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(API_SETTINGS_STORAGE_KEY) || "{}");
    state.apiSettings = normalizeApiSettings(saved);
  } catch {
    state.apiSettings = normalizeApiSettings();
  }
}

export function persistApiSettings(): void {
  try {
    localStorage.setItem(API_SETTINGS_STORAGE_KEY, JSON.stringify({
      codex_mode: state.apiSettings.codex_mode,
      active_provider_id: state.apiSettings.active_provider_id,
      default_provider_by_model: state.apiSettings.default_provider_by_model,
      providers: state.apiSettings.providers.map((provider: any) => ({
        id: provider.id,
        name: provider.name,
        icon_emoji: provider.icon_emoji || "",
        concurrency: provider.concurrency,
        bindings: provider.bindings,
        api_key_set: provider.api_key_set,
        api_key_masked: provider.api_key_masked,
      })),
    }));
  } catch {
    // Browser storage may be unavailable in restricted contexts.
  }
}

export function mergeApiProviderKeys(serverSettings: any): any {
  const localById = new Map<string, any>((state.apiSettings.providers || []).map((provider: any) => [provider.id, provider]));
  const normalized = normalizeApiSettings(serverSettings);
  normalized.providers = normalized.providers.map((provider: any) => {
    const local = localById.get(provider.id);
    return local?.api_key ? { ...provider, api_key: local.api_key } : provider;
  });
  return normalized;
}

export async function refreshApiSettings(options: { afterRestore?: boolean } = {}): Promise<void> {
  try {
    const response = await fetch("/api/api-settings");
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || translate("apiSettings.loadFailed"));
    state.apiSettings = mergeApiProviderKeys(data.settings || {});
    populateApiSettingsForm({ preserveEditor: true });
    if (options.afterRestore && apiProviderEditorActive()) {
      setApiSettingsFeedback(translate("userConfigBackup.settingsUpdatedDraftKept"), "");
    }
    renderAuthSourceAfterProviderChange();
  } catch (error: any) {
    setApiSettingsFeedback(error.message || translate("apiSettings.loadFailed"), "error");
  }
}

export function populateApiSettingsForm(options: { preserveEditor?: boolean } = {}): void {
  const provider = activeApiProvider();
  if (els.apiProviderQuick) {
    els.apiProviderQuick.innerHTML = "";
    state.apiSettings.providers.forEach((item: any) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name || item.id;
      els.apiProviderQuick.append(option);
    });
    els.apiProviderQuick.value = provider.id;
  }
  if (els.apiProvider) {
    els.apiProvider.innerHTML = "";
    state.apiSettings.providers.forEach((item: any) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name || item.id;
      els.apiProvider.append(option);
    });
    els.apiProvider.value = provider.id;
  }
  renderApiProviderList();
  renderApiProviderDetail();
  if (!options.preserveEditor || !apiProviderEditorActive()) renderApiProviderEditor();
  updateModeSpecificSettings();
}

export function readApiSettingsForm(options: any = {}): any {
  const settings = normalizeApiSettings(state.apiSettings);
  state.apiSettings = options.applyProviderDraft ? applyApiProviderDraft(settings) : normalizeApiSettings(settings);
  return state.apiSettings;
}

export function currentApiProviderId(): string {
  if (state.selectedProviderId && state.selectedProviderId !== "codex") return state.selectedProviderId;
  return activeApiProvider().id;
}

export function currentApiProviderLabel(): string {
  const selected = state.generationCatalog?.providers.find((provider: any) => provider.id === state.selectedProviderId);
  if (selected) return String(selected.name || selected.id);
  const provider = activeApiProvider();
  return String(provider.name || provider.id || "").trim() || provider.id;
}

export function addApiProvider(): void {
  if (apiSettingsSaving) return;
  if (apiProviderEditorActive()) {
    setApiSettingsFeedback(translate("apiSettings.finishEditFirst"), "error");
    return;
  }
  state.apiProviderSortMode = false;
  const id = `provider-${Date.now()}`;
  state.apiProviderEditingId = id;
  state.apiProviderDraftIsNew = true;
  state.apiProviderDraft = normalizeApiProvider({
    id,
    name: translate("apiSettings.newProvider"),
    base_url: DEFAULT_API_BASE_URL,
    concurrency: DEFAULT_API_IMAGES_CONCURRENCY,
    bindings: [bindingFromProtocol(`${id}-gpt-image-2`, "gpt-image-2", DEFAULT_API_IMAGE_MODEL, "openai_images")],
  }, state.apiSettings.providers.length);
  populateApiSettingsForm();
  setApiSettingsFeedback(translate("apiSettings.newDraftStatus"), "running");
  scrollApiProviderEditorIntoView();
  els.apiProviderName?.focus();
}

export function copyApiProvider(): void {
  if (apiSettingsSaving) return;
  if (apiProviderEditorActive()) {
    setApiSettingsFeedback(translate("apiSettings.finishEditFirst"), "error");
    return;
  }
  state.apiProviderSortMode = false;
  const provider = activeApiProvider();
  const copiesSavedKey = providerHasApiKey(provider);
  const id = uniqueCopiedProviderId(provider);
  state.apiProviderEditingId = id;
  state.apiProviderDraftIsNew = true;
  state.apiProviderDraft = normalizeApiProvider({
    ...provider,
    bindings: provider.bindings.map((binding: any, index: number) => ({ ...binding, id: `${id}-binding-${index + 1}` })),
    id,
    name: copiedProviderName(provider),
    copiedSvgAuthorModel: provider.svg_author_model,
    api_key: "",
    api_key_set: copiesSavedKey,
    api_key_masked: provider.api_key_masked || "",
    api_key_source_provider_id: copiesSavedKey ? provider.id : "",
  }, state.apiSettings.providers.length);
  populateApiSettingsForm();
  setApiSettingsFeedback(translate(copiesSavedKey ? "apiSettings.copyProviderStatus" : "apiSettings.copyProviderWithoutKeyStatus"), "running");
  scrollApiProviderEditorIntoView();
  els.apiProviderName?.focus();
}

export async function deleteApiProvider(): Promise<void> {
  if (apiSettingsSaving) return;
  if (apiProviderEditorActive()) {
    setApiSettingsFeedback(translate("apiSettings.finishEditFirst"), "error");
    return;
  }
  const activeId = state.apiSettings.active_provider_id;
  const candidate = withoutApiProvider(state.apiSettings, activeId);
  if (!candidate) return;
  if (!await saveApiSettings({ auto: true, candidateSettings: candidate })) {
    els.deleteApiProviderButton?.focus({ preventScroll: true });
    return;
  }
  // A failed write leaves both the list and generation selection untouched.
  Object.entries(state.lastProviderByModel || {}).forEach(([modelId, providerId]) => {
    if (providerId === activeId) delete state.lastProviderByModel[modelId];
  });
  Object.entries(state.lastProviderSelectionByModel || {}).forEach(([modelId, selection]) => {
    if (String(selection).startsWith(`${activeId}::`)) delete state.lastProviderSelectionByModel[modelId];
  });
  getLegacyBridge().methods.persistModelSelection?.();
  if (state.apiSettings.providers.length <= 1) state.apiProviderSortMode = false;
  populateApiSettingsForm();
  renderAuthSourceAfterProviderChange();
  scrollActiveApiProviderCardIntoView(activeApiProvider().id, "nearest");
  (els.apiProviderList as HTMLElement | null)?.querySelector<HTMLElement>("[aria-selected='true']")?.focus({ preventScroll: true });
}

export function confirmDeleteApiProvider(anchor: any = els.deleteApiProviderButton): void {
  if (apiSettingsSaving) return;
  if (apiProviderEditorActive()) {
    setApiSettingsFeedback(translate("apiSettings.finishEditFirst"), "error");
    return;
  }
  if (state.apiSettings.providers.length <= 1) return;
  const provider = activeApiProvider();
  openConfirmPopover(anchor || els.deleteApiProviderButton, {
    title: translate("apiSettings.deleteProviderTitle"),
    message: formatTranslation("apiSettings.deleteProviderMessage", {
      provider: provider.name || provider.id,
    }),
    detail: translate("apiSettings.deleteProviderDetail"),
    confirmText: translate("action.delete"),
    onConfirm: () => deleteApiProvider(),
  });
}

export function openApiSettingsModal(): void {
  if (apiProviderEditorActive()) {
    openSystemSettingsModal("api");
    return;
  }
  closePromptPopover();
  state.apiProviderEditingId = null;
  state.apiProviderDraft = null;
  state.apiProviderDraftIsNew = false;
  if (els.apiProviderSearch) els.apiProviderSearch.value = "";
  populateApiSettingsForm();
  setApiSettingsFeedback("", "");
  openSystemSettingsModal("api");
  scrollActiveApiProviderCardIntoView(activeApiProvider().id, "center");
}

export function openGenerationProviderSettings(): void {
  openApiSettingsModal();
}

export function closeApiSettingsModal(): void {
  closeSystemSettingsModal();
}

export function selectApiProvider(providerId: any, anchor?: HTMLElement | null): void {
  if (apiSettingsSaving) return;
  const id = String(providerId || "").trim();
  if (!id) return;
  if (apiProviderEditorActive()) {
    setApiSettingsFeedback(translate("apiSettings.finishEditFirst"), "error");
    return;
  }
  if (state.apiProviderSortMode) return;
  const provider = providerById(id);
  const providerChanged = provider.id !== activeApiProvider().id;
  if (!providerChanged && provider.id === currentApiProviderId()) return;
  const continueSwitch = () => {
    state.apiSettings = normalizeApiSettings({
      ...state.apiSettings,
      active_provider_id: provider.id,
    });
    populateApiSettingsForm();
    scrollActiveApiProviderCardIntoView(provider.id, "nearest");
    persistApiSettings();
    legacyMethod("selectGenerationProvider", provider.id);
    renderAuthSourceAfterProviderChange();
    if (providerChanged) queueApiSettingsAutosave({ silent: true });
  };
  void anchor;
  continueSwitch();
}

export function editApiProvider(): void {
  if (apiSettingsSaving) return;
  if (apiProviderEditorActive()) return;
  state.apiProviderSortMode = false;
  const provider = activeApiProvider();
  state.apiProviderEditingId = provider.id;
  state.apiProviderDraftIsNew = false;
  state.apiProviderDraft = normalizeApiProvider({
    ...provider,
    default_model_ids: Object.keys(state.apiSettings.default_provider_by_model || {})
      .filter((modelId) => state.apiSettings.default_provider_by_model[modelId] === provider.id),
  }, 0);
  populateApiSettingsForm();
  setApiSettingsFeedback(translate("apiSettings.editDraftStatus"), "running");
  scrollApiProviderEditorIntoView();
  els.apiProviderName?.focus();
}

export function cancelApiProviderEdit(): void {
  if (apiSettingsSaving) return;
  if (!apiProviderEditorActive()) return;
  els.systemSettingsApiTab?.focus({ preventScroll: true });
  state.apiProviderEditingId = null;
  state.apiProviderDraft = null;
  state.apiProviderDraftIsNew = false;
  populateApiSettingsForm();
  setApiSettingsFeedback("", "");
  scrollActiveApiProviderCardIntoView(activeApiProvider().id, "center");
}

export function toggleApiProviderSortMode(): void {
  if (apiSettingsSaving) return;
  if (apiProviderEditorActive()) {
    setApiSettingsFeedback(translate("apiSettings.finishEditFirst"), "error");
    return;
  }
  const settings = normalizeApiSettings(state.apiSettings);
  if (settings.providers.length <= 1) return;
  cancelApiProviderSortInteraction(true);
  state.apiProviderSortMode = !state.apiProviderSortMode;
  renderApiProviderList();
  if (!state.apiProviderSortMode) scrollActiveApiProviderCardIntoView(settings.active_provider_id, "center");
  setApiSettingsFeedback(state.apiProviderSortMode ? translate("apiSettings.sortProviderModeStatus") : "", state.apiProviderSortMode ? "running" : "");
}

function focusedApiProviderSortId(): string {
  if (!state.apiProviderSortMode) return "";
  const handle = (document.activeElement as HTMLElement | null)?.closest<HTMLButtonElement>(
    "button[data-api-provider-sort-handle][data-api-provider-id]",
  );
  return handle?.dataset.apiProviderId || "";
}

function focusApiProviderSortHandle(providerId: string): void {
  if (!providerId) return;
  window.requestAnimationFrame(() => {
    const escapedId = CSS.escape(providerId);
    (els.apiProviderList as HTMLElement | null)
      ?.querySelector<HTMLButtonElement>(`button[data-api-provider-sort-handle][data-api-provider-id="${escapedId}"]`)
      ?.focus({ preventScroll: true });
  });
}

export function reorderApiProviders(orderedIds: readonly string[], focusProviderId = ""): boolean {
  if (apiSettingsSaving) return false;
  if (!state.apiProviderSortMode || apiProviderEditorActive() || !Array.isArray(orderedIds)) return false;
  const settings = normalizeApiSettings(state.apiSettings);
  const currentIds = settings.providers.map((provider: any) => provider.id);
  const candidate = orderedIds.map((id) => String(id || ""));
  if (!isCompleteProviderOrder(candidate, currentIds)) return false;
  if (candidate.every((id, index) => id === currentIds[index])) return false;
  const providersById = new Map<string, any>(
    settings.providers.map((provider: any) => [provider.id, provider]),
  );
  const providers = candidate.map((id) => providersById.get(id));
  state.apiSettings = normalizeApiSettings({
    ...settings,
    providers,
    active_provider_id: settings.active_provider_id,
  });
  persistApiSettings();
  renderApiProviderList();
  setApiSettingsFeedback(translate("apiSettings.sortProviderStatus"), "running");
  queueApiSettingsAutosave();
  focusApiProviderSortHandle(focusProviderId);
  return true;
}

export async function saveApiProviderEdit(): Promise<void> {
  if (!apiProviderEditorActive()) return;
  await saveApiSettings();
}

export function addProviderBinding(): void {
  if (!apiProviderEditorActive()) return;
  const draft = draftProviderFromForm();
  const models = state.generationCatalog?.models || [];
  const model = models.find((item: any) => !draft.bindings.some((binding: any) => binding.canonical_model_id === item.id))
    || models[0];
  if (!model) {
    setApiSettingsFeedback(translate("apiSettings.catalogRequiredForBinding"), "error");
    return;
  }
  const bindingId = `${draft.id}-binding-${Date.now()}`;
  const protocol = availableProtocolsForModel(model.id)[0];
  if (!protocol) {
    setApiSettingsFeedback(translate("apiSettings.catalogRequiredForBinding"), "error");
    return;
  }
  draft.bindings.push(bindingFromProtocol(
    bindingId,
    model.id,
    model.official_model_id || model.id,
    protocol,
    [...model.operations],
  ));
  if (!state.apiSettings.default_provider_by_model?.[model.id]) {
    draft.default_model_ids = [...new Set([...(draft.default_model_ids || []), model.id])];
  }
  state.apiProviderDraft = draft;
  renderProviderBindingCards(
    els.apiProviderBindings,
    draft.bindings,
    models,
    draft.id,
    defaultsForProviderDraft(draft),
  );
  openProviderBindingCard(els.apiProviderBindings, bindingId, { focus: true });
  updateProviderBindingCount();
}

export function removeProviderBinding(bindingId: string): void {
  if (!apiProviderEditorActive()) return;
  const draft = draftProviderFromForm();
  if (draft.bindings.length <= 1) {
    setApiSettingsFeedback(translate("apiSettings.keepOneBinding"), "error");
    return;
  }
  draft.bindings = draft.bindings.filter((binding: any) => binding.id !== bindingId);
  syncCredentialScheme(draft);
  state.apiProviderDraft = draft;
  renderProviderBindingCards(
    els.apiProviderBindings,
    draft.bindings,
    state.generationCatalog?.models || [],
    draft.id,
    defaultsForProviderDraft(draft),
  );
  updateProviderBindingCount();
}

function renderAuthSourceAfterProviderChange(): void {
  legacyMethod("renderAuthSource", state.authStatus);
  legacyMethod("renderProviderSelection");
  updateModeSpecificSettings();
  updateRequestPreview();
}

export function currentApiImageModel(): string {
  const provider = activeApiProvider();
  const binding = provider.bindings?.find((item: any) => item.canonical_model_id === state.selectedModelId)
    || provider.bindings?.find((item: any) => item.canonical_model_id === "gpt-image-2")
    || provider.bindings?.[0];
  return String(binding?.remote_model_id || provider.image_model || DEFAULT_API_IMAGE_MODEL).trim() || DEFAULT_API_IMAGE_MODEL;
}

export function currentApiMode(): string {
  const binding = selectedProviderBinding();
  if (binding) return String(binding.protocol_profile).includes("responses") ? "responses" : "images";
  return activeApiProvider().api_mode === "responses" ? "responses" : DEFAULT_API_MODE;
}

export function currentCodexMode(): string {
  const binding = selectedProviderBinding();
  if (state.selectedProviderId === "codex" && binding) {
    return binding.protocol_profile === "codex_responses" ? "responses" : "images";
  }
  state.apiSettings = normalizeApiSettings(state.apiSettings);
  return normalizeCodexMode(state.apiSettings.codex_mode);
}

export function currentApiImagesConcurrency(): number {
  const provider = activeApiProvider();
  return normalizeApiImagesConcurrency(provider.concurrency ?? provider.images_concurrency);
}

export function apiModeLabel(mode: any): string {
  return mode === "responses" ? "Responses" : translate("apiSettings.modeImagesShort");
}

export function codexModeLabel(mode: any): string {
  return mode === "responses" ? "Codex Responses" : "Codex Image";
}

function backendDisplayLabel(backend: string): string {
  if (backend === "codex_images") return "Codex Image";
  if (backend === "codex_responses") return "Codex Responses";
  if (backend === "openai_images") return "API Image";
  if (backend === "openai_responses") return "API Responses";
  return backend;
}

function backendModeLabel(backend: string): string {
  if (backend === "codex_images" || backend === "openai_images") return "Image";
  if (backend === "codex_responses" || backend === "openai_responses") return "Responses";
  return "";
}

export function syncCodexModeNotes(): void {
  // Kept as a no-op bridge for older extension hooks. Codex protocol selection now lives in the provider menu.
}

export function selectCodexMode(mode: any, anchor?: HTMLElement | null): boolean {
  if (apiSettingsSaving) return false;
  const normalized = normalizeCodexMode(mode);
  void anchor;
  state.apiSettings = normalizeApiSettings({ ...state.apiSettings, codex_mode: normalized });
  legacyMethod("syncCodexCatalogMode", normalized);
  legacyMethod("selectGenerationProvider", providerBindingSelectionKey("codex", `codex-gpt-image-2-${normalized}`));
  legacyMethod("renderProviderSelection");
  updateModeSpecificSettings();
  updateRequestPreview();
  persistApiSettings();
  queueApiSettingsAutosave();
  return true;
}

export function queueApiSettingsAutosave(options: { silent?: boolean } = {}): void {
  if (apiSettingsSaving || apiProviderEditorActive()) return;
  if (apiSettingsAutosaveTimerId !== null) {
    window.clearTimeout(apiSettingsAutosaveTimerId);
  }
  setApiSettingsFeedback(options.silent ? "" : translate("apiSettings.autoSaving"), options.silent ? "" : "running");
  apiSettingsAutosaveTimerId = window.setTimeout(() => {
    apiSettingsAutosaveTimerId = null;
    void saveApiSettings({ auto: true, silent: options.silent });
  }, 260);
}

export function backendForAuthSource(authSource: any, apiMode: any = currentApiMode(), codexMode: any = currentCodexMode()): string {
  if (authSource === "api") {
    return apiMode === "responses" ? "openai_responses" : "openai_images";
  }
  return codexMode === "responses" ? "codex_responses" : "codex_images";
}

export function taskBackendValue(task: any): string {
  return String(task?.backend || task?.requested_backend || "").trim();
}

export function taskApiProviderId(task: any): string {
  return String(
    task?.api_provider_id
    || task?.params?.api_provider_id
    || task?.request?.webui_api_provider_id
    || task?.request?.api_provider_id
    || task?.provider_id
    || "",
  ).trim();
}

export function taskApiProviderLabel(task: any): string {
  const providerId = taskApiProviderId(task);
  const providerName = String(
    task?.api_provider_name
    || task?.params?.api_provider_name
    || task?.request?.webui_api_provider_name
    || task?.request?.api_provider_name
    || task?.provider
    || "",
  ).trim();
  const configuredProvider = providerId ? state.apiSettings.providers.find((provider: any) => provider.id === providerId) : null;
  const label = providerName || configuredProvider?.name || providerId;
  if (!label) return "";
  return !providerId || label === providerId ? label : `${label} (${providerId})`;
}

export function taskBackendLabel(task: any): string {
  const backend = taskBackendValue(task);
  const provider = taskApiProviderLabel(task);
  const backendLabel = backendDisplayLabel(backend);
  if (provider && backend.startsWith("openai_")) {
    return [provider, backendModeLabel(backend)].filter(Boolean).join(" · ");
  }
  return [backendLabel, provider].filter(Boolean).join(" · ");
}

export function setApiSettingsFeedback(message: any, type: any = ""): void {
  [els.apiSettingsStatus].filter(Boolean).forEach((statusElement: any) => {
    statusElement.textContent = message;
    statusElement.className = `api-settings-feedback settings-action-status ${type || ""}`.trim();
  });
}

function saveButtons(): any[] {
  return [els.saveApiProviderEditButton].filter(Boolean);
}

function setSaveButtonsDisabled(disabled: boolean): void {
  saveButtons().forEach((button) => { button.disabled = disabled; });
}

function setSaveButtonText(stateName: "saving" | "saved" | "failed" | "default"): void {
  const providerText = {
    saving: translate("apiSettings.saving"),
    saved: translate("apiSettings.savedShort"),
    failed: translate("apiSettings.saveFailedShort"),
    default: translate("action.save"),
  }[stateName];
  if (els.saveApiProviderEditButton) els.saveApiProviderEditButton.textContent = providerText;
}

export async function saveApiSettings(options: any = {}): Promise<boolean> {
  if (apiSettingsSaving) return false;
  const autoSave = Boolean(options.auto);
  const silent = autoSave && Boolean(options.silent);
  if (autoSave && apiProviderEditorActive()) return true;
  // An immediate deletion includes any pending selection in its one write.
  if (apiSettingsAutosaveTimerId !== null) {
    window.clearTimeout(apiSettingsAutosaveTimerId);
    apiSettingsAutosaveTimerId = null;
  }
  const sortFocusId = autoSave ? focusedApiProviderSortId() : "";
  if (state.apiSettingsSaveTimerId) {
    window.clearTimeout(state.apiSettingsSaveTimerId);
    state.apiSettingsSaveTimerId = null;
  }
  const previousSettings = normalizeApiSettings(state.apiSettings);
  const previousEditingId = state.apiProviderEditingId;
  const previousDraft = apiProviderEditorActive() ? draftProviderFromForm() : null;
  const previousDraftIsNew = state.apiProviderDraftIsNew;
  let confirmedOriginChange: ProviderOriginChangeConfirmation | null = null;
  if (!autoSave && apiProviderEditorActive()) {
    const svgModel = els.apiSvgAuthorModel?.value.trim();
    if (svgModel && supportsSvgAuthorModel(els.apiBaseUrl?.value) && /[^A-Za-z0-9_.:-]/.test(svgModel)) {
      els.apiSvgAuthorModelField.open = true;
      els.apiSvgAuthorModel.setAttribute("aria-invalid", "true");
      setApiSettingsFeedback(translate("apiSettings.invalidSvgAuthorModel"), "error");
      els.apiSvgAuthorModel.focus();
      return false;
    }
    const bindings = readProviderBindingCards(els.apiProviderBindings);
    const invalidBinding = bindings.find((binding) => !binding.canonical_model_id
      || !binding.remote_model_id || !binding.operations.length);
    if (!bindings.length || invalidBinding) {
      setApiSettingsFeedback(translate("apiSettings.bindingRequiredFields"), "error");
      if (invalidBinding) {
        openProviderBindingCard(els.apiProviderBindings, invalidBinding.id, { focus: true });
        if (!invalidBinding.remote_model_id) {
          (els.apiProviderBindings as HTMLElement | null)?.querySelector<HTMLInputElement>(
            `[data-binding-id="${CSS.escape(invalidBinding.id)}"] [data-binding-remote-model]`,
          )?.focus();
        }
      }
      return false;
    }
    const overlap = validateProviderBindingOverlaps(bindings);
    if (overlap) {
      setApiSettingsFeedback(formatTranslation("apiSettings.bindingOverlap", {
        model: overlap.canonicalModelId,
        operation: overlap.operation,
      }), "error");
      openProviderBindingCard(els.apiProviderBindings, overlap.secondBindingId, { focus: true });
      return false;
    }
    const providerDraft = draftProviderFromForm();
    const credentialDecision = evaluateProviderCredentialSave(
      providerDraft,
      previousSettings.providers,
    );
    if (credentialDecision.kind === "key_required") {
      els.apiKey?.setAttribute("aria-invalid", "true");
      setApiSettingsFeedback(translate("apiSettings.apiKeyRequired"), "error");
      els.apiKey?.focus();
      return false;
    }
    const requestedConfirmation = options.originChangeConfirmation || null;
    if (credentialDecision.kind === "confirm_origin_change") {
      if (!isConfirmedProviderOriginChange(credentialDecision, requestedConfirmation)) {
        openConfirmPopover(els.saveApiProviderEditButton, {
          title: translate("apiSettings.originChangeTitle"),
          message: translate("apiSettings.originChangeMessage"),
          detail: formatTranslation("apiSettings.originChangeDetail", {
            previousOrigin: credentialDecision.previousOrigin,
            nextOrigin: credentialDecision.nextOrigin,
          }),
          cancelText: translate("apiSettings.enterNewKey"),
          confirmText: translate("apiSettings.keepKeyAndSave"),
          focusCancel: true,
          onCancel: () => els.apiKey?.focus(),
          onConfirm: () => saveApiSettings({
            originChangeConfirmation: {
              providerId: credentialDecision.providerId,
              previousOrigin: credentialDecision.previousOrigin,
              nextOrigin: credentialDecision.nextOrigin,
            },
          }),
        });
        return false;
      }
      confirmedOriginChange = requestedConfirmation;
    }
    els.apiKey?.removeAttribute("aria-invalid");
  }
  const settings = options.candidateSettings || readApiSettingsForm({ applyProviderDraft: !autoSave });
  persistApiSettings();
  const payload = apiSettingsSavePayload(settings, confirmedOriginChange);
  if (!autoSave) {
    setSaveButtonsDisabled(true);
    setSaveButtonText("saving");
  }
  if (!silent) setApiSettingsFeedback(translate(autoSave ? "apiSettings.autoSaving" : "apiSettings.savingStatus"), "running");
  apiSettingsSaving = true;
  const panel = els.systemSettingsApiPanel as HTMLElement | null;
  const previousFocus = document.activeElement as HTMLElement | null;
  panel?.setAttribute("inert", "");
  panel?.setAttribute("aria-busy", "true");
  try {
    const data = await patchApiSettings(payload);
    state.apiSettings = clearProviderApiKeyInputs(normalizeApiSettings(data.settings || {}));
    state.apiProviderEditingId = null;
    state.apiProviderDraft = null;
    state.apiProviderDraftIsNew = false;
    persistApiSettings();
    populateApiSettingsForm();
    focusApiProviderSortHandle(sortFocusId);
    if (!silent) setApiSettingsFeedback(autoSave ? translate("apiSettings.autoSaved") : formatTranslation("apiSettings.savedSummary", {
      codex: codexModeLabel(currentCodexMode()),
      provider: activeApiProvider().name,
      mode: apiModeLabel(currentApiMode()),
      model: currentApiImageModel(),
      concurrency: currentApiImagesConcurrency(),
    }), "ok");
    if (!autoSave) setSaveButtonText("saved");
    state.apiSettingsSaveTimerId = window.setTimeout(() => {
      if (!autoSave) setSaveButtonText("default");
      state.apiSettingsSaveTimerId = null;
    }, 1600);
    if (!silent) setStatus(translate("apiSettings.savedStatus"), "ok");
    await refreshGenerationCatalog();
    await refreshHealth();
    updateRequestPreview();
    return true;
  } catch (error: any) {
    state.apiSettings = previousSettings;
    state.apiProviderEditingId = previousEditingId;
    state.apiProviderDraft = previousDraft;
    state.apiProviderDraftIsNew = previousDraftIsNew;
    persistApiSettings();
    populateApiSettingsForm();
    focusApiProviderSortHandle(sortFocusId);
    setApiSettingsFeedback(error.message || translate("apiSettings.saveFailed"), "error");
    if (!autoSave) setSaveButtonText("failed");
    setStatus(error.message || translate("apiSettings.saveFailed"), "error");
    return false;
  } finally {
    apiSettingsSaving = false;
    panel?.removeAttribute("inert");
    panel?.removeAttribute("aria-busy");
    if (!autoSave) setSaveButtonsDisabled(false);
    if (previousFocus?.isConnected && panel?.contains(previousFocus)
      && !previousFocus.closest("[inert], .hidden")) previousFocus.focus({ preventScroll: true });
    if (!autoSave && !state.apiSettingsSaveTimerId && els.saveApiProviderEditButton?.textContent !== translate("action.save")) {
      state.apiSettingsSaveTimerId = window.setTimeout(() => {
        setSaveButtonText("default");
        state.apiSettingsSaveTimerId = null;
      }, 1600);
    }
  }
}

function applyApiProviderDraft(settings: any): any {
  if (!apiProviderEditorActive()) return normalizeApiSettings(settings);
  const result = applyProviderDraft(settings, draftProviderFromForm());
  state.apiProviderEditingId = null;
  state.apiProviderDraft = null;
  state.apiProviderDraftIsNew = false;
  return result;
}

function syncCredentialScheme(draft: any): void {
  if (!els.apiKey) return;
  const vertex = usesVertexOAuth(draft);
  if ((els.apiKey.dataset.vertexOAuth === "true") === vertex) return;
  els.apiKey.dataset.vertexOAuth = String(vertex);
  els.apiKey.value = "";
  draft.api_key = "";
  draft.api_key_source_provider_id = "";
  delete els.apiKey.dataset.i18nAttr;
  els.apiKey.placeholder = vertex ? "OAuth 2.0" : "API Key";
  updateApiKeyRevealButton();
}

export function handleProviderBindingEditorChange(event: Event): void {
  updateBindingEditor(event, {
    state: { apiProviderDraftIsNew: state.apiProviderDraftIsNew, generationCatalog: state.generationCatalog },
    els: { apiBaseUrl: els.apiBaseUrl, apiProviderBindings: els.apiProviderBindings },
    updateProviderBindingCount,
  });
  const target = event.target as Element | null;
  if (target?.matches("[data-binding-protocol], [data-binding-model], [data-binding-compatibility]")) {
    syncSvgAuthorModelVisibility();
  }
  if (target?.matches("[data-binding-protocol], [data-binding-model]")) {
    syncCredentialScheme(draftProviderFromForm());
  }
}
