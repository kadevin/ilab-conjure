import { getLegacyBridge } from "./state";
import { LOCALE_CHANGE_EVENT } from "./i18n";
import {
  applyAuthSourceSelection,
  authSourceDetailText,
  currentAuthSource,
  handleAuthSourceClick,
  isDirectApiMode,
  refreshHealth,
  renderAuthSource,
  setAuthSource,
  sourceLabel,
} from "./auth-source";
import {
  setModeSettingsVariant,
  setModeSpecificElementVisibility,
  updateModeSpecificSettings,
} from "./api-mode-settings";
import {
  activeApiProvider,
  addProviderBinding,
  addApiProvider,
  apiModeLabel,
  backendForAuthSource,
  closeApiSettingsModal,
  codexModeLabel,
  currentApiImageModel,
  currentApiImagesConcurrency,
  currentApiMode,
  currentApiProviderId,
  currentApiProviderLabel,
  currentCodexMode,
  confirmDeleteApiProvider,
  copyApiProvider,
  deleteApiProvider,
  editApiProvider,
  hideApiKeyReveal,
  handleProviderBindingEditorChange,
  mergeApiProviderKeys,
  normalizeApiImagesConcurrency,
  normalizeApiProvider,
  normalizeApiSettings,
  openGenerationProviderSettings,
  openApiSettingsModal,
  persistApiSettings,
  populateApiSettingsForm,
  queueApiSettingsAutosave,
  readApiSettingsForm,
  revealApiKeyWhilePressed,
  renderApiProviderList,
  refreshApiSettings,
  restoreApiSettings,
  cancelApiProviderEdit,
  saveApiSettings,
  saveApiProviderEdit,
  selectApiProvider,
  selectCodexMode,
  setApiKeyRevealVisible,
  setApiSettingsFeedback,
  syncCodexModeNotes,
  syncSvgAuthorModelVisibility,
  taskApiProviderId,
  taskApiProviderLabel,
  taskBackendLabel,
  taskBackendValue,
  reorderApiProviders,
  removeProviderBinding,
  toggleApiProviderSortMode,
  updateApiKeyRevealButton,
  updateProviderBindingCount,
} from "./api-provider-settings";
import { initApiProviderSortFeature } from "./api-provider-sort";
import { initProviderModelDiscovery } from "./provider-model-discovery";

let apiSettingsFeatureInitialized = false;

export function initApiSettingsFeature(): void {
  if (apiSettingsFeatureInitialized) return;
  apiSettingsFeatureInitialized = true;
  const { els, state } = getLegacyBridge();
  els.apiBaseUrl?.addEventListener("input", syncSvgAuthorModelVisibility);
  els.apiSvgAuthorModel?.addEventListener("input", () => {
    els.apiSvgAuthorModel.removeAttribute("aria-invalid");
    syncSvgAuthorModelVisibility();
  });
  els.apiProviderEditor?.addEventListener("input", () => {
    if (els.apiSettingsStatus?.classList.contains("error")) setApiSettingsFeedback("", "");
  });
  initProviderModelDiscovery({
    container: els.apiProviderBindings,
    connectionInputs: [els.apiBaseUrl, els.apiKey],
    getConnection: () => ({
      provider_id: String(state.apiProviderDraft?.id || ""),
      api_key_source_provider_id: String(state.apiProviderDraft?.api_key_source_provider_id || ""),
      base_url: String(els.apiBaseUrl?.value || "").trim(),
      api_key: String(els.apiKey?.value || "").trim(),
    }),
  });
  document.addEventListener(LOCALE_CHANGE_EVENT, () => {
    const bridge = getLegacyBridge();
    renderAuthSource(bridge.state.authStatus);
    syncSvgAuthorModelVisibility();
    if (!bridge.els.systemSettingsModal?.classList.contains("hidden") && !bridge.els.systemSettingsApiPanel?.hidden) {
      setApiSettingsFeedback("", "");
    }
  });
  Object.assign(getLegacyBridge().methods, {
    refreshHealth,
    setAuthSource,
    handleAuthSourceClick,
    renderAuthSource,
    applyAuthSourceSelection,
    authSourceDetailText,
    sourceLabel,
    currentAuthSource,
    isDirectApiMode,
    setModeSpecificElementVisibility,
    setModeSettingsVariant,
    updateModeSpecificSettings,
    normalizeApiProvider,
    normalizeApiImagesConcurrency,
    normalizeApiSettings,
    activeApiProvider,
    addProviderBinding,
    restoreApiSettings,
    persistApiSettings,
    mergeApiProviderKeys,
    refreshApiSettings,
    populateApiSettingsForm,
    queueApiSettingsAutosave,
    readApiSettingsForm,
    currentApiProviderId,
    currentApiProviderLabel,
    addApiProvider,
    confirmDeleteApiProvider,
    copyApiProvider,
    deleteApiProvider,
    editApiProvider,
    hideApiKeyReveal,
    handleProviderBindingEditorChange,
    cancelApiProviderEdit,
    saveApiProviderEdit,
    selectApiProvider,
    selectCodexMode,
    setApiKeyRevealVisible,
    updateApiKeyRevealButton,
    updateProviderBindingCount,
    revealApiKeyWhilePressed,
    renderApiProviderList,
    syncCodexModeNotes,
    reorderApiProviders,
    removeProviderBinding,
    toggleApiProviderSortMode,
    openGenerationProviderSettings,
    openApiSettingsModal,
    closeApiSettingsModal,
    currentApiImageModel,
    currentApiMode,
    currentCodexMode,
    currentApiImagesConcurrency,
    apiModeLabel,
    codexModeLabel,
    backendForAuthSource,
    taskBackendValue,
    taskApiProviderId,
    taskApiProviderLabel,
    taskBackendLabel,
    setApiSettingsFeedback,
    saveApiSettings,
  });
  initApiProviderSortFeature();
}
