import { getLegacyBridge } from "./state";
import { refreshSegmentedIndicators } from "./segmented-indicator";
import { initAppearanceSettings, closeAppearancePopover } from "./appearance-settings";

let systemSettingsFeatureInitialized = false;
let systemSettingsHeightAnimationToken = 0;
let systemSettingsHeightAnimationTimer: number | undefined;
let systemSettingsReturnFocus: HTMLElement | null = null;
let userConfigBackupOpen = false;
let userConfigBackupControllerActive = false;
let userConfigBackupScrollTop = 0;
let userConfigBackupTrigger: HTMLElement | null = null;
let storagePanelScrollTop = 0;

type SystemSettingsTab = "api" | "network" | "language" | "storage";

const MIN_SYSTEM_SETTINGS_MODAL_EDGE = 30;
const VALID_TABS = new Set<SystemSettingsTab>(["api", "network", "language", "storage"]);

function normalizedTab(tab: any): SystemSettingsTab {
  if (tab === "codex") return "api";
  return VALID_TABS.has(tab) ? tab : "api";
}

function maybeCall(name: string, ...args: any[]): any {
  const method = getLegacyBridge().methods[name];
  if (typeof method === "function") return method(...args);
  return undefined;
}

function systemSettingsPanel(): HTMLElement | null {
  const { els } = getLegacyBridge();
  return els.systemSettingsModal?.querySelector(".system-settings-modal-panel") || null;
}

function shouldAnimateSystemSettingsHeight(): boolean {
  const { els } = getLegacyBridge();
  if (els.systemSettingsModal?.classList.contains("hidden")) return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

function clearSystemSettingsHeightAnimation(panel: HTMLElement): void {
  systemSettingsHeightAnimationToken += 1;
  if (systemSettingsHeightAnimationTimer !== undefined) {
    window.clearTimeout(systemSettingsHeightAnimationTimer);
    systemSettingsHeightAnimationTimer = undefined;
  }
  panel.classList.remove("is-height-animating");
  panel.style.removeProperty("--system-settings-section-height");
  panel.style.height = "";
}

export function positionSystemSettingsModal(): void {
  const { els } = getLegacyBridge();
  const modal = els.systemSettingsModal as HTMLElement | null;
  const panel = systemSettingsPanel();
  if (!modal || !panel || modal.classList.contains("hidden")) return;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
  // Measure against the whole viewport, independent of the previous pane's anchor.
  modal.style.removeProperty("--system-settings-modal-top");
  const panelHeight = panel.getBoundingClientRect().height;
  const centeredTop = Math.floor((viewportHeight - panelHeight) / 2);
  const top = Math.max(MIN_SYSTEM_SETTINGS_MODAL_EDGE, centeredTop);
  modal.style.setProperty("--system-settings-modal-top", `${top}px`);
}

function systemSettingsTargetHeight(panel: HTMLElement): number {
  const style = window.getComputedStyle(panel);
  const borderHeight = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  const naturalHeight = Math.ceil(panel.scrollHeight + borderHeight);
  const maxHeight = parseFloat(style.maxHeight);
  return Number.isFinite(maxHeight) ? Math.min(naturalHeight, Math.ceil(maxHeight)) : naturalHeight;
}

function animateSystemSettingsPanelHeight(panel: HTMLElement, beforeHeight: number): void {
  const afterHeight = systemSettingsTargetHeight(panel);
  if (Math.abs(afterHeight - beforeHeight) < 1) {
    clearSystemSettingsHeightAnimation(panel);
    return;
  }
  systemSettingsHeightAnimationToken += 1;
  const token = systemSettingsHeightAnimationToken;
  // Lay out the content at its destination size while only the outer shell resizes.
  const section = panel.querySelector<HTMLElement>(".system-settings-section:not([hidden])");
  if (section) panel.style.setProperty("--system-settings-section-height", `${section.getBoundingClientRect().height}px`);
  panel.classList.add("is-height-animating");
  panel.style.height = `${beforeHeight}px`;
  panel.getBoundingClientRect();
  window.requestAnimationFrame(() => {
    if (token !== systemSettingsHeightAnimationToken) return;
    panel.style.height = `${afterHeight}px`;
  });
  const cleanup = (event?: TransitionEvent): void => {
    if (event && (event.target !== panel || event.propertyName !== "height")) return;
    if (token !== systemSettingsHeightAnimationToken) return;
    systemSettingsHeightAnimationToken += 1;
    if (systemSettingsHeightAnimationTimer !== undefined) {
      window.clearTimeout(systemSettingsHeightAnimationTimer);
      systemSettingsHeightAnimationTimer = undefined;
    }
    panel.removeEventListener("transitionend", cleanup);
    panel.classList.remove("is-height-animating");
    panel.style.removeProperty("--system-settings-section-height");
    panel.style.height = "";
  };
  panel.addEventListener("transitionend", cleanup);
  systemSettingsHeightAnimationTimer = window.setTimeout(() => cleanup(), 320);
}

export function setSystemSettingsTab(tab: any, options: { refresh?: boolean } = {}): void {
  const selected = normalizedTab(tab);
  const { els } = getLegacyBridge();
  if (userConfigBackupViewIsOpen()) userConfigBackupScrollTop = els.userConfigBackupView.scrollTop;
  const panel = systemSettingsPanel();
  const animateHeight = Boolean(panel && shouldAnimateSystemSettingsHeight());
  const beforeHeight = animateHeight && panel ? panel.getBoundingClientRect().height : 0;
  if (animateHeight && panel) clearSystemSettingsHeightAnimation(panel);
  const buttons = Array.from(els.systemSettingsTabs?.querySelectorAll("[data-system-settings-tab]") || []);
  buttons.forEach((button: any) => {
    const active = button.dataset.systemSettingsTab === selected;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
    button.tabIndex = active ? 0 : -1;
  });
  [
    ["api", els.systemSettingsApiPanel],
    ["network", els.systemSettingsNetworkPanel],
    ["language", els.systemSettingsLanguagePanel],
    ["storage", els.systemSettingsStoragePanel],
  ].forEach(([name, panel]: any[]) => {
    if (!panel) return;
    const active = name === selected;
    panel.hidden = !active;
    panel.setAttribute("aria-hidden", active ? "false" : "true");
  });
  if (selected === "storage" && userConfigBackupOpen) els.userConfigBackupView.scrollTop = userConfigBackupScrollTop;
  if (options.refresh === false) return;
  if (selected === "storage" && !userConfigBackupOpen) maybeCall("refreshSettings");
  if (selected === "network") {
    maybeCall("refreshNetworkEgress");
    maybeCall("refreshLanAccess");
  }
  if (selected === "api") {
    if (!getLegacyBridge().state.apiProviderEditingId) {
      maybeCall("setApiSettingsFeedback", "", "");
      maybeCall("populateApiSettingsForm");
    }
    maybeCall("updateModeSpecificSettings");
  }
  refreshSegmentedIndicators();
  if (animateHeight && panel) animateSystemSettingsPanelHeight(panel, beforeHeight);
}

export function userConfigBackupViewIsOpen(): boolean {
  const { els } = getLegacyBridge();
  return userConfigBackupOpen && !els.systemSettingsStoragePanel?.hidden
    && !els.systemSettingsModal?.classList.contains("hidden");
}

function showStorageChild(backup: boolean): void {
  const { els } = getLegacyBridge();
  for (const child of Array.from(els.systemSettingsStoragePanel?.children || [])) {
    if (!(child instanceof HTMLElement)) continue;
    const visible = (child === els.userConfigBackupView) === backup;
    child.hidden = !visible;
    child.inert = !visible;
    child.setAttribute("aria-hidden", String(!visible));
  }
}

export function openUserConfigBackupView(trigger?: HTMLElement): void {
  const { els } = getLegacyBridge();
  setSystemSettingsTab("storage", { refresh: false });
  if (userConfigBackupOpen) return;
  userConfigBackupTrigger = trigger ?? (
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  );
  const scroll = els.systemSettingsStoragePanel?.querySelector(".system-settings-scroll");
  storagePanelScrollTop = Number(scroll?.scrollTop || 0);
  const panel = systemSettingsPanel();
  const animateHeight = Boolean(panel && shouldAnimateSystemSettingsHeight());
  const beforeHeight = animateHeight && panel ? panel.getBoundingClientRect().height : 0;
  if (animateHeight && panel) clearSystemSettingsHeightAnimation(panel);
  userConfigBackupOpen = true;
  showStorageChild(true);
  els.userConfigBackupView.scrollTop = userConfigBackupScrollTop;
  // Returning from a tab or overview must not restart polling or reset a transfer.
  if (!userConfigBackupControllerActive) {
    userConfigBackupControllerActive = true;
    maybeCall("openUserConfigBackupController");
  }
  refreshSegmentedIndicators();
  if (animateHeight && panel) animateSystemSettingsPanelHeight(panel, beforeHeight);
  (els.userConfigBackupBackButton as HTMLElement | null)?.focus({ preventScroll: true });
}

export function closeUserConfigBackupView(options: { restoreFocus?: boolean } = {}): boolean {
  if (!userConfigBackupOpen) return true;
  const { els } = getLegacyBridge();
  const panel = systemSettingsPanel();
  const animateHeight = Boolean(panel && shouldAnimateSystemSettingsHeight());
  const beforeHeight = animateHeight && panel ? panel.getBoundingClientRect().height : 0;
  if (animateHeight && panel) clearSystemSettingsHeightAnimation(panel);
  if (userConfigBackupViewIsOpen()) userConfigBackupScrollTop = els.userConfigBackupView.scrollTop;
  userConfigBackupOpen = false;
  showStorageChild(false);
  setSystemSettingsTab("storage", { refresh: false });
  const scroll = els.systemSettingsStoragePanel?.querySelector(".system-settings-scroll");
  if (scroll) scroll.scrollTop = storagePanelScrollTop;
  refreshSegmentedIndicators();
  if (animateHeight && panel) animateSystemSettingsPanelHeight(panel, beforeHeight);
  if (options.restoreFocus !== false && userConfigBackupTrigger?.isConnected) {
    userConfigBackupTrigger.focus({ preventScroll: true });
  }
  userConfigBackupTrigger = null;
  return true;
}

export function openSystemSettingsModal(tab: any = "api"): void {
  closeAppearancePopover(false);
  const { els } = getLegacyBridge();
  const modal = els.systemSettingsModal as HTMLElement | null;
  const wasHidden = modal?.classList.contains("hidden") ?? true;
  if (wasHidden) {
    const activeElement = document.activeElement;
    systemSettingsReturnFocus = activeElement instanceof HTMLElement
      && activeElement !== document.body
      && !modal?.contains(activeElement)
      ? activeElement
      : null;
  }
  setSystemSettingsTab(tab);
  modal?.classList.remove("hidden");
  modal?.setAttribute("aria-hidden", "false");
  if (wasHidden) positionSystemSettingsModal();
  refreshSegmentedIndicators();
}

export function closeSystemSettingsModal(options: { force?: boolean } = {}): void {
  // Closing the whole modal still guards transfers, including from another tab.
  if (userConfigBackupControllerActive && !options.force
    && maybeCall("guardUserConfigBackupClose") === false) return;
  closeUserConfigBackupView({ restoreFocus: false });
  if (userConfigBackupControllerActive) maybeCall("closeUserConfigBackupController");
  userConfigBackupControllerActive = false;
  const { els } = getLegacyBridge();
  const modal = els.systemSettingsModal as HTMLElement | null;
  const activeElement = document.activeElement;
  if (modal && activeElement instanceof HTMLElement && modal.contains(activeElement)) {
    const returnFocus = systemSettingsReturnFocus;
    if (returnFocus?.isConnected && !returnFocus.closest("[inert]")) {
      returnFocus.focus({ preventScroll: true });
    }
    if (modal.contains(document.activeElement)) activeElement.blur();
  }
  systemSettingsReturnFocus = null;
  modal?.classList.add("hidden");
  modal?.setAttribute("aria-hidden", "true");
  modal?.style.removeProperty("--system-settings-modal-top");
}

export function openSystemSettingsFromUrl(): void {
  const params = new URLSearchParams(window.location.search);
  if (params.get("settings") !== "1") return;
  const requestedTab = params.get("settingsTab") || params.get("tab");
  const settingsTab = requestedTab && VALID_TABS.has(requestedTab as SystemSettingsTab)
    ? requestedTab
    : "";
  openSystemSettingsModal(settingsTab || "api");
  const url = new URL(window.location.href);
  url.searchParams.delete("settings");
  url.searchParams.delete("settingsTab");
  url.searchParams.delete("tab");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function handleSystemSettingsTabClick(event: Event): void {
  const target = event.target as HTMLElement | null;
  const button = target?.closest?.("[data-system-settings-tab]") as HTMLElement | null;
  if (!button) return;
  event.preventDefault();
  setSystemSettingsTab(button.dataset.systemSettingsTab || "api");
}

function handleSystemSettingsTabKeydown(event: KeyboardEvent): void {
  const button = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-system-settings-tab]");
  if (!button || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = Array.from((getLegacyBridge().els.systemSettingsTabs as HTMLElement).querySelectorAll<HTMLElement>("[data-system-settings-tab]"));
  const index = tabs.indexOf(button);
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
    : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault();
  tabs[next]?.focus({ preventScroll: true });
  setSystemSettingsTab(tabs[next]?.dataset.systemSettingsTab);
}

function handleSystemSettingsResize(): void {
  positionSystemSettingsModal();
}

function handleUserConfigBackupEntry(event: Event): void {
  const trigger = event.currentTarget;
  openUserConfigBackupView(trigger instanceof HTMLElement ? trigger : undefined);
}

function handleSystemSettingsKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !userConfigBackupViewIsOpen()
    || document.querySelector(".confirm-popover:not(.hidden)")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeUserConfigBackupView();
}

export function initSystemSettingsFeature(): void {
  if (systemSettingsFeatureInitialized) return;
  systemSettingsFeatureInitialized = true;
  initAppearanceSettings(() => {
    closeSystemSettingsModal();
    return Boolean(getLegacyBridge().els.systemSettingsModal?.classList.contains("hidden"));
  });
  const { els } = getLegacyBridge();
  els.systemSettingsTabs?.addEventListener("click", handleSystemSettingsTabClick);
  els.systemSettingsTabs?.addEventListener("keydown", handleSystemSettingsTabKeydown);
  els.openUserConfigBackupButton?.addEventListener("click", handleUserConfigBackupEntry);
  els.userConfigBackupBackButton?.addEventListener("click", () => closeUserConfigBackupView());
  window.addEventListener("resize", handleSystemSettingsResize);
  document.addEventListener("keydown", handleSystemSettingsKeydown, true);
  Object.assign(getLegacyBridge().methods, {
    setSystemSettingsTab,
    openSystemSettingsModal,
    openSystemSettingsFromUrl,
    closeSystemSettingsModal,
    openUserConfigBackupView,
    closeUserConfigBackupView,
    userConfigBackupViewIsOpen,
  });
}
