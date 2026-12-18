// @ts-nocheck
import { preserveComposerDraft, markComposerBaseline } from "./composer-draft";
import { formatTranslation, translate } from "./i18n";
import { getLegacyBridge } from "./state";
import { taskModelFamilyId, taskOutputSettingsView } from "./task-model-summary";
import { taskRecoveryMessage } from "./task-recovery";
import { taskUpdateIsOlder } from "./state-sync";

const bridge = getLegacyBridge();
const state = bridge.state;
const els = bridge.els;

let taskSelectionInitialized = false;
const HISTORY_TASK_REUSE_HANDOFF_KEY = "codex-image-history-task-reuse-handoff";
let selectedTaskDetailRequestSeq = 0;

function legacyMethod(name, ...args) {
  const method = getLegacyBridge().methods[name];
  if (typeof method !== "function") {
    throw new Error("Legacy method " + name + " is not initialized");
  }
  return method(...args);
}

function setStatus(message, type) { legacyMethod("setStatus", message, type); }
function closePromptPopover() { legacyMethod("closePromptPopover"); }
function markTaskViewed(taskId) { return legacyMethod("markTaskViewed", taskId); }
function applyTaskToForm(task, options = {}) { legacyMethod("applyTaskToForm", task, options); }
function updateTaskSelectionVisuals(taskId) { legacyMethod("updateTaskSelectionVisuals", taskId); }
function renderPreview(task) { legacyMethod("renderPreview", task); }
function taskFailureMessage(task) { return legacyMethod("taskFailureMessage", task); }
function taskRequestPreviewPayload(task) { return legacyMethod("taskRequestPreviewPayload", task); }
function revokeUploadPreviewUrls(sources) { legacyMethod("revokeUploadPreviewUrls", sources); }
function renderImageStrip() { legacyMethod("renderImageStrip"); }
function updateRequestPreview() { legacyMethod("updateRequestPreview"); }
function taskInputUrls(task) { return legacyMethod("taskInputUrls", task); }
function taskOutputUrls(task) { return legacyMethod("taskOutputUrls", task); }
function uploadSource(file) { return legacyMethod("uploadSource", file); }
function gallerySource(item) { return legacyMethod("gallerySource", item); }
function assetSource(item) { return legacyMethod("assetSource", item); }
function inspectTaskParameters(task) { legacyMethod("inspectTaskParameters", task); }
function clearTaskParameterInspection() { legacyMethod("clearTaskParameterInspection"); }
function renderTasks(options = {}) { legacyMethod("renderTasks", options); }
function revealHistoryTaskInSidebar(task) { return legacyMethod("revealHistoryTaskInSidebar", task); }

function applyTaskToFormWithOutputLock(task) {
  const outputSettingsLocked = Boolean(legacyMethod("isOutputSettingsLocked"));
  const outputView = taskOutputSettingsView(task, String(state.selectedModelId || ""), outputSettingsLocked, state.generationCatalog);
  applyTaskToForm(task, {
    preserveOutputSettings: outputView !== "editor",
    preserveComposer: false,
  });
  if (outputView === "locked-summary") {
    clearTaskParameterInspection();
    legacyMethod("showTaskOutputSettings", task);
    return;
  }
  if (outputView === "parameter-inspector") {
    inspectTaskParameters(task);
    return;
  }
  clearTaskParameterInspection();
  legacyMethod("showLockedOutputSettings");
}

function selectedTaskInputRestoreCurrent(taskId, restoreSeq) {
  if (restoreSeq == null) return true;
  return state.taskInputRestoreSeq === restoreSeq && String(state.selectedTaskId) === String(taskId);
}

function applySelectedTaskRequestPreview(task) {
  const requestPayload = taskRequestPreviewPayload(task);
  if (requestPayload && els.requestJson) {
    els.requestJson.textContent = JSON.stringify(requestPayload, null, 2);
  }
}

function applyTaskInputRestoreSources(sources, taskId, restoreSeq) {
  if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) {
    revokeUploadPreviewUrls(sources);
    return false;
  }
  revokeUploadPreviewUrls(state.images);
  state.images = sources.filter(Boolean);
  renderImageStrip();
  updateRequestPreview();
  return true;
}

function renderSelectedTask(task, taskId) {
  const wasBrowsingTasks = getLegacyBridge().methods.closeCompactTasks?.();
  applySelectedTaskRequestPreview(task);
  updateTaskSelectionVisuals(taskId);
  renderPreview(task);
  if (wasBrowsingTasks) getLegacyBridge().methods.showMobilePreview?.();
  if (task.status === "failed") {
    setStatus(taskRecoveryMessage(task), "error");
  } else if (!["running", "cancelling"].includes(String(task.status || ""))) {
    setStatus(formatTranslation("status.loadedTask", { taskId }), "ok");
  }
}

function isLegacyOutputInputUrl(url) {
  return typeof url === "string" && /^\/outputs\/[^/]+\/inputs\//.test(url);
}

function historyInputCandidateUrls(sourceUrl, fallbackUrl) {
  const urls = [];
  const addUrl = (url) => {
    if (url && !urls.includes(url)) urls.push(url);
  };
  if (isLegacyOutputInputUrl(sourceUrl)) {
    addUrl(fallbackUrl);
    addUrl(sourceUrl);
  } else {
    addUrl(sourceUrl);
    addUrl(fallbackUrl);
  }
  return urls;
}

async function loadFullTaskDetail(taskId, { signal } = {}) {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, { signal });
  const data = await response.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (!response.ok) throw new Error(data.detail || translate("notifications.taskMissing"));
  return data.task;
}

async function ensureSelectedTaskDetail(taskId = state.selectedTaskId, { signal } = {}) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!normalizedTaskId) return null;
  const task = state.tasks.find((item) => String(item.task_id) === normalizedTaskId);
  if (!task) return null;
  if (!task.summary_only) return task;
  const detailSeq = ++selectedTaskDetailRequestSeq;
  return loadCurrentTaskDetail(normalizedTaskId, {
    signal,
    isCurrent: () => detailSeq === selectedTaskDetailRequestSeq && String(state.selectedTaskId) === normalizedTaskId,
  });
}

async function loadCurrentTaskDetail(taskId, { signal, isCurrent }) {
  for (let attempt = 0; attempt < 2 && isCurrent(); attempt += 1) {
    signal?.throwIfAborted();
    const expectedTask = state.tasks.find((item) => String(item.task_id) === String(taskId));
    if (!expectedTask || !expectedTask.summary_only) return expectedTask;
    const fullTask = await loadFullTaskDetail(taskId, { signal });
    if (!isCurrent()) return null;
    const current = replaceSelectedTaskDetail(taskId, fullTask, expectedTask);
    if (!current?.summary_only) return current;
    // A changed summary needs fresh detail before restoring composer inputs.
  }
  if (isCurrent()) throw new Error(translate("status.taskChangedDuringLoad"));
  return null;
}

function replaceSelectedTaskDetail(taskId, task, expectedTask) {
  if (!task?.task_id) return task;
  const index = state.tasks.findIndex((item) => String(item.task_id) === String(taskId));
  if (index < 0) return null;
  const current = state.tasks[index];
  const sameSummaryVersion = current.summary_only && current.updated_at
    && current.updated_at === task.updated_at && current.status === task.status;
  if ((current !== expectedTask && !sameSummaryVersion) || taskUpdateIsOlder(current, task)) return current;
  state.tasks.splice(index, 1, task);
  return task;
}

async function restoreTaskReferenceFiles(task, options = {}) {
  const taskId = options.taskId ?? task?.task_id;
  const restoreSeq = options.restoreSeq;
  const referenceFiles = Array.isArray(task?.reference_files) ? task.reference_files : [];
  if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return false;
  state.referenceFiles = [];
  legacyMethod("renderReferenceFiles");
  if (!referenceFiles.length) {
    updateRequestPreview();
    return true;
  }

  state.referenceFiles = referenceFiles.map((item) => ({
    kind: "asset",
    id: String(item?.id || item?.reference_file_id || ""),
    filename: String(item?.filename || ""),
    mime_type: String(item?.mime_type || "application/octet-stream"),
    size_bytes: Number(item?.size_bytes || 0),
    family: item?.family,
    missing: Boolean(item?.missing),
  })).filter((item) => item.id && ["pdf", "spreadsheet", "document", "text"].includes(item.family));
  legacyMethod("renderReferenceFiles");
  updateRequestPreview();
  return true;
}

async function fetchHistoryInputBlob(candidateUrls, sourceUrl) {
  for (const url of candidateUrls) {
    const response = await fetch(url);
    if (response.ok) {
      return response.blob();
    }
  }
  throw new Error(formatTranslation("status.historyInputLoadFailed", { url: candidateUrls[0] || sourceUrl }));
}

function missingRequiredMask(task) {
  return task.generation_snapshot?.canonical_model_id === "nano-banana-3"
    && task.generation_snapshot.requires_mask === true
    && !task.mask_file && !task.local_input_files?.[0]?.maskFile;
}

function showMissingMaskTask(task, taskId) {
  // A backup can include the output but omit an unavailable input. Keep the
  // current form intact instead of turning a masked edit into a full edit.
  renderSelectedTask(task, taskId);
  updateRequestPreview();
  setStatus(translate("imageEditor.maskMissing"), "error");
}

async function restoreTaskInputs(task, options = {}) {
  const taskId = options.taskId ?? task?.task_id;
  const restoreSeq = options.restoreSeq;
  const restoreWithMarkup = async (sources) => {
    if (task.mask_file && sources[0] && !sources[0].maskFile
      && (task.generation_snapshot?.canonical_model_id || task.request?.canonical_model_id) === "nano-banana-3") {
      try {
        const response = await fetch(`/inputs/${encodeURIComponent(task.mask_file)}`);
        if (!response.ok) throw new Error(translate("imageEditor.maskMissing"));
        sources[0] = { ...sources[0], maskFile: new File([await response.blob()], "mask.png", { type: "image/png" }) };
      } catch (error) { revokeUploadPreviewUrls(sources); throw error; }
    }
    if (task.markup_file && sources[0] && !sources[0].markupFile) {
      try {
        const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/markup`);
        if (!response.ok) throw new Error(translate("imageEditor.openFailed"));
        sources[0] = { ...sources[0], markupFile: new File([await response.blob()], "markup.png", { type: "image/png" }) };
      } catch (error) { revokeUploadPreviewUrls(sources); throw error; }
    }
    return applyTaskInputRestoreSources(sources, taskId, restoreSeq);
  };
  if (Array.isArray(task.local_input_files)) {
    return restoreWithMarkup(task.local_input_files.slice());
  }

  if (Array.isArray(task.input_sources) && task.input_sources.length) {
    const restoredSources = [];
    const inputUrls = taskInputUrls(task);
    const inputNames = Array.isArray(task.input_files) ? task.input_files : [];
    let uploadInputIndex = 0;
    const uploadSources = task.input_sources.filter((source) => source?.kind === "upload" && source.image_url);
    if (uploadSources.length && selectedTaskInputRestoreCurrent(taskId, restoreSeq)) {
      setStatus(translate("status.loadingHistoryInputs"), "");
    }
    try {
      for (const [index, source] of task.input_sources.entries()) {
        if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) {
          revokeUploadPreviewUrls(restoredSources);
          return false;
        }
        if (source.kind === "gallery") {
          restoredSources.push(gallerySource(source));
        } else if (source.kind === "asset") {
          restoredSources.push(assetSource(source));
        } else if (source.kind === "upload" && source.image_url) {
          const fallbackUrl = inputUrls[uploadInputIndex];
          const fallbackFileName = inputNames[uploadInputIndex];
          uploadInputIndex += 1;
          const candidateUrls = historyInputCandidateUrls(source.image_url, fallbackUrl);
          const blob = await fetchHistoryInputBlob(candidateUrls, source.image_url);
          const fallbackName = `history-input-${index + 1}`;
          restoredSources.push(uploadSource(new File([blob], source.filename || source.name || fallbackFileName || fallbackName, { type: blob.type || "application/octet-stream" })));
        } else {
          restoredSources.push(source);
        }
      }
    } catch (error) {
      revokeUploadPreviewUrls(restoredSources);
      throw error;
    }
    return restoreWithMarkup(restoredSources);
  }

  const urls = taskInputUrls(task);
  const gallerySources = Array.isArray(task.gallery_refs)
    ? task.gallery_refs.map((ref) => gallerySource(ref))
    : [];
  if (!urls.length) {
    return restoreWithMarkup(gallerySources);
  }

  if (selectedTaskInputRestoreCurrent(taskId, restoreSeq)) {
    setStatus(translate("status.loadingHistoryInputs"), "");
  }
  const inputNames = Array.isArray(task.input_files) ? task.input_files : [];
  const files = [];
  try {
    for (const [index, url] of urls.entries()) {
      if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) {
        revokeUploadPreviewUrls(files);
        return false;
      }
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(formatTranslation("status.historyInputLoadFailed", { url }));
      }
      const blob = await response.blob();
      const fallbackName = `history-input-${index + 1}`;
      files.push(uploadSource(new File([blob], inputNames[index] || fallbackName, { type: blob.type || "application/octet-stream" })));
    }
  } catch (error) {
    revokeUploadPreviewUrls(files);
    throw error;
  }
  return restoreWithMarkup([...files, ...gallerySources]);
}

async function selectTask(taskId) {
  closePromptPopover();
  const leavingHistoryReveal = Boolean(
    state.historyTaskReveal
    && String(state.historyTaskReveal.taskId || "") !== String(taskId || ""),
  );
  if (leavingHistoryReveal) {
    state.historyTaskReveal = null;
    state.historyTaskRevealSeq += 1;
    state.tasksRenderKey = null;
  }
  state.selectedTaskId = taskId;
  if (leavingHistoryReveal) renderTasks({ preserveScroll: true });
  let task = state.tasks.find((item) => String(item.task_id) === String(taskId));
  if (!task) return;
  if (task.summary_only) {
    const detailSeq = ++state.taskInputRestoreSeq;
    updateTaskSelectionVisuals(taskId);
    setStatus(translate("status.loadingHistoryInputs"), "");
    try {
      task = await loadCurrentTaskDetail(taskId, {
        isCurrent: () => selectedTaskInputRestoreCurrent(taskId, detailSeq),
      });
      if (!task) return;
    } catch (error) {
      if (!selectedTaskInputRestoreCurrent(taskId, detailSeq)) return;
      setStatus(error.message || translate("notifications.taskMissing"), "error");
      return;
    }
  }
  const restoreSeq = ++state.taskInputRestoreSeq;
  void markTaskViewed(taskId);
  if (missingRequiredMask(task)) return showMissingMaskTask(task, taskId);
  preserveComposerDraft();
  applyTaskToFormWithOutputLock(task);
  const restoredPrompt = legacyMethod("getPromptText");
  await restoreTaskReferenceFiles(task, { taskId, restoreSeq });
  if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return;
  renderSelectedTask(task, taskId);
  try {
    await restoreTaskInputs(task, { taskId, restoreSeq });
  } catch (error) {
    if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return;
    revokeUploadPreviewUrls(state.images);
    state.images = [];
    renderImageStrip();
    setStatus(error.message, "error");
    return;
  }
  if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return;
  markComposerBaseline(restoredPrompt);
  applySelectedTaskRequestPreview(task);
  if (!["running", "cancelling"].includes(String(task.status || ""))) renderSelectedTask(task, taskId);
  return task;
}

async function editTaskInputs(taskId) {
  const task = await selectTask(taskId);
  if (!task || String(state.selectedTaskId) !== String(taskId)) return;
  legacyMethod("unlockOutputSettings");
  legacyMethod("adoptTaskParameters", task);
  if (taskModelFamilyId(task) === "gpt-image") legacyMethod("applyTaskOutputParams", task);
  updateRequestPreview();
  legacyMethod("showGenerationEditor");
  setStatus(translate("ux.editInputsReady"), "ok");
}

function mainLightboxTaskIds() {
  const root = els.taskHistoryShell || els.sidebarContent || els.taskList;
  if (!root) return [];
  const seen = new Set();
  return Array.from(root.querySelectorAll(".task-card[data-task-id]"))
    .map((card) => String(card.dataset.taskId || ""))
    .filter((taskId) => {
      if (!taskId || seen.has(taskId)) return false;
      seen.add(taskId);
      const task = state.tasks.find((item) => String(item.task_id) === taskId);
      if (!task) return false;
      return taskOutputUrls(task).length > 0
        || (Array.isArray(task.thumbnail_urls) && task.thumbnail_urls.length > 0)
        || Number(task.generated_count || 0) > 0;
    });
}

async function openMainTaskLightboxByDirection(direction, context) {
  const taskIds = mainLightboxTaskIds();
  const currentTaskId = String(context?.taskId || state.selectedTaskId || "");
  const currentIndex = taskIds.indexOf(currentTaskId);
  if (currentIndex < 0) return;
  const step = direction === "previous" ? -1 : 1;
  for (let index = currentIndex + step; index >= 0 && index < taskIds.length; index += step) {
    const taskId = taskIds[index];
    await selectTask(taskId);
    const task = state.tasks.find((item) => String(item.task_id) === taskId);
    const urls = taskOutputUrls(task);
    if (!urls.length) continue;
    const imageIndex = Math.min(Math.max(0, Number(context?.imageIndex) || 0), urls.length - 1);
    window.openLightbox?.(urls[imageIndex], urls, imageIndex, {
      taskId,
      onTaskNavigate: openMainTaskLightboxByDirection,
    });
    return;
  }
}

async function restoreHistoryTaskReuseHandoff() {
  let raw = "";
  try {
    raw = localStorage.getItem(HISTORY_TASK_REUSE_HANDOFF_KEY) || "";
    if (!raw) return;
    localStorage.removeItem(HISTORY_TASK_REUSE_HANDOFF_KEY);
    const parsed = JSON.parse(raw);
    let task = parsed?.task || null;
    const taskId = String(parsed?.task_id || task?.task_id || "");
    if (!taskId) return;
    if (!task?.task_id) {
      task = await loadFullTaskDetail(taskId);
    }
    closePromptPopover();
    state.selectedTaskId = taskId;
    await revealHistoryTaskInSidebar(task);
    const restoreSeq = ++state.taskInputRestoreSeq;
    if (missingRequiredMask(task)) return showMissingMaskTask(task, taskId);
    preserveComposerDraft();
    applyTaskToFormWithOutputLock(task);
    await restoreTaskReferenceFiles(task, { taskId, restoreSeq });
    if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return;
    renderSelectedTask(task, taskId);
    try {
      await restoreTaskInputs(task, { taskId, restoreSeq });
    } catch (error) {
      if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return;
      revokeUploadPreviewUrls(state.images);
      state.images = [];
      renderImageStrip();
      setStatus(error.message || translate("referenceCollector.addFailed"), "error");
      return;
    }
    if (!selectedTaskInputRestoreCurrent(taskId, restoreSeq)) return;
    applySelectedTaskRequestPreview(task);
    renderSelectedTask(task, taskId);
    setStatus(formatTranslation("status.reusedTask", { taskId }), "ok");
  } catch (error) {
    localStorage.removeItem(HISTORY_TASK_REUSE_HANDOFF_KEY);
    setStatus(error.message || translate("taskContext.actionFailed"), "error");
  }
}

export function initTaskSelectionFeature() {
  if (taskSelectionInitialized) return;
  taskSelectionInitialized = true;
  Object.assign(getLegacyBridge().methods, {
    ensureSelectedTaskDetail,
    openMainTaskLightboxByDirection,
    selectTask,
    editTaskInputs,
    restoreHistoryTaskReuseHandoff,
  });
}
