import { translate } from "./i18n";
import type { OutputAttachment, TaskOutputRecord, WebUITask } from "./types";
import { escapeHtml } from "./webui-utils";

function artworkIcon(name: string): string {
  return `<svg data-ui-icon="${name}" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/static/icons/ui.svg?v=1#${name}"/></svg>`;
}

// Use task-owned endpoints even for records imported from a backup.
function outputBase(taskId: string, index: number): string {
  return `/api/tasks/${encodeURIComponent(taskId)}/outputs/${index}`;
}

function artworkFiles(output: TaskOutputRecord): OutputAttachment[] {
  if (!Array.isArray(output.attachments)) return [];
  return output.attachments.filter(item => item && Number.isSafeInteger(item.index) && item.index > 0);
}

function artworkWarning(output: TaskOutputRecord): string {
  if (!output.attachment_warning) return "";
  const label = output.attachment_warning === "missing_svg" ? translate("artwork.noSvg")
    : output.attachment_warning === "missing_preview" ? translate("artwork.noPreview")
      : translate("artwork.incomplete");
  return `<span class="artwork-warning">${escapeHtml(label)}</span>`;
}

export function artworkActionsHtml(taskId: string, output?: TaskOutputRecord): string {
  if (!taskId || !output || !Number.isSafeInteger(output.index) || !(Number(output.index) > 0)) return "";
  const items = artworkFiles(output);
  if (!items.length && !output.attachment_warning) return "";
  const base = outputBase(taskId, output.index!);
  const vectors = items.filter(item => item.role === "svg");
  const pictures = items.filter(item => item.role !== "svg");
  const title = pictures.some(item => item.role === "layer" || item.role === "background")
    ? translate("imageEditor.layers") : translate("artwork.extras");
  const download = escapeHtml(translate("preview.download"));
  return `<div class="artwork-actions">
    ${artworkWarning(output)}
    ${pictures.length ? `<button type="button" data-artwork-open="${output.index}">${escapeHtml(title)} · ${pictures.length}</button>` : ""}
    ${vectors.map(item => `<a download href="${base}/attachments/${item.index}">${download} SVG${vectors.length > 1 ? " " + item.index : ""}</a>`).join("")}
    ${items.length ? `<a download href="${base}/attachments.zip" aria-label="${escapeHtml(translate("preview.downloadAll"))}">ZIP</a>` : ""}
  </div>`;
}

export function artworkDialog(title: string, content: string): HTMLDivElement {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay artwork-dialog";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", title);
  overlay.innerHTML = `<section class="modal-panel">
    <header class="modal-heading">
      <h2>${escapeHtml(title)}</h2>
      <button type="button" class="drawer-close-button ghost-button" aria-label="${escapeHtml(translate("action.close"))}">${artworkIcon("close")}</button>
    </header>${content}</section>`;
  overlay.addEventListener("click", event => {
    if (event.target === overlay || (event.target as Element).closest(".drawer-close-button")) overlay.remove();
  });
  document.body.append(overlay);
  return overlay;
}

export function layeredExportUrl(base: string, items: OutputAttachment[], hidden: Set<number>): string {
  if (items.length < 2 || items.length > 16 || !items.some(item => !hidden.has(item.index))
      || items.some(item => !["background", "layer"].includes(item.role)
        || item.width !== items[0]?.width || item.height !== items[0]?.height)) return "";
  return `${base}/layers.psd?order=${items.map(item => item.index).join(",")}&hidden=${[...hidden].join(",")}`;
}

export function openArtwork(task: WebUITask | null | undefined, index: number): void {
  const output = task?.outputs?.find(item => item.index === index);
  if (!task?.task_id || !output || !Number.isSafeInteger(index) || index <= 0) return;
  const original = artworkFiles(output).filter(item => item.role !== "svg");
  if (!original.length) return;
  const base = outputBase(task.task_id, index);
  const isStack = original.every(item => ["background", "layer"].includes(item.role)
    && item.width === original[0]?.width && item.height === original[0]?.height);
  const title = isStack ? translate("imageEditor.layers") : translate("artwork.extras");
  const overlay = artworkDialog(title, `
    <div class="artwork-layout">
      <div class="artwork-stage transparency-grid"></div>
      <div class="artwork-sidebar">
        ${artworkWarning(output)}
        <div class="artwork-list"></div>
        <div class="artwork-actions">
          ${isStack ? `<button type="button" data-reset>${escapeHtml(translate("artwork.reset"))}</button>` : ""}
          <a download href="${base}/attachments.zip">${escapeHtml(translate("preview.downloadAll"))}</a>
          <a download data-psd hidden>${escapeHtml(translate("preview.download"))} PSD</a>
        </div>
      </div>
    </div>`);
  const stage = overlay.querySelector<HTMLElement>(".artwork-stage")!;
  const list = overlay.querySelector<HTMLElement>(".artwork-list")!;
  const psd = overlay.querySelector<HTMLAnchorElement>("[data-psd]")!;
  const hidden = new Set<number>();
  let ordered = [...original];
  let active = ordered[0]!.index;
  const rows = new Map<number, HTMLElement>();
  const images = new Map<number, HTMLImageElement>();
  for (const item of original) {
    const name = item.role === "background" ? translate("output.background") : `${title} ${item.index}`;
    const url = `${base}/attachments/${item.index}`;
    const image = document.createElement("img");
    image.src = url;
    image.alt = name;
    images.set(item.index, image);
    const row = document.createElement("div");
    row.className = "artwork-row";
    row.innerHTML = `<button type="button" class="artwork-toggle" aria-label="${escapeHtml(name)}" aria-pressed="true">
        <span class="artwork-eye"></span><img src="${url}" alt="" class="transparency-grid">
        <span>${escapeHtml(name)}<small>${Number(item.width)} × ${Number(item.height)} · ${escapeHtml(String(item.format).toUpperCase())}</small></span>
      </button>
      ${isStack ? `<button type="button" data-move="1" aria-label="${escapeHtml(translate("imageEditor.layerUp"))}">${artworkIcon("chevron-up")}</button>
        <button type="button" data-move="-1" aria-label="${escapeHtml(translate("imageEditor.layerDown"))}">${artworkIcon("chevron-up")}</button>` : ""}
      <a download href="${url}" aria-label="${escapeHtml(translate("preview.download") + " " + name)}">${artworkIcon("download")}</a>`;
    rows.set(item.index, row);
    row.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.dataset.move) {
        const current = ordered.indexOf(item);
        const next = current + Number(button.dataset.move);
        if (!ordered[next]) return;
        ordered.splice(current, 1);
        ordered.splice(next, 0, item);
      } else if (!isStack) active = item.index;
      else if (!hidden.delete(item.index)) hidden.add(item.index);
      sync();
      (button.disabled ? row.querySelector<HTMLButtonElement>(".artwork-toggle")! : button).focus({ preventScroll: true });
    });
  }

  function sync() {
    ordered.forEach((item, position) => {
      const image = images.get(item.index)!;
      const row = rows.get(item.index)!;
      const visible = isStack ? !hidden.has(item.index) : active === item.index;
      image.hidden = !visible;
      row.querySelector(".artwork-toggle")!.setAttribute("aria-pressed", String(visible));
      if (isStack) {
        row.querySelector(".artwork-eye")!.innerHTML = artworkIcon(visible ? "eye" : "eye-off");
        row.querySelector<HTMLButtonElement>('[data-move="1"]')!.disabled = position === ordered.length - 1;
        row.querySelector<HTMLButtonElement>('[data-move="-1"]')!.disabled = position === 0;
      }
      stage.append(image);
      if (isStack) list.prepend(row);
      else list.append(row);
    });
    const url = layeredExportUrl(base, ordered, hidden);
    psd.hidden = !url;
    if (url) psd.href = url;
    else psd.removeAttribute("href");
  }
  overlay.querySelector("[data-reset]")?.addEventListener("click", () => {
    ordered = [...original];
    hidden.clear();
    sync();
  });
  sync();
}
