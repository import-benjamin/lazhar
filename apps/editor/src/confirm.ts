import { esc, h } from "./dom";
import { refreshIcons } from "./icons";

/**
 * Shared confirmation prompt for destructive actions (deletes, …).
 * Renders into #modal-root; Esc / backdrop / Cancel dismiss, Enter confirms.
 */

export interface ConfirmDialogOptions {
  title: string;
  /** Body text (already-escaped HTML allowed via `messageHtml`). */
  message?: string;
  messageHtml?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export function confirmDialog(opts: ConfirmDialogOptions): void {
  const root = document.getElementById("modal-root")!;
  root.innerHTML = "";
  const el = h(`<div>
    <div class="modal-backdrop" data-cancel></div>
    <div class="modal-card !w-[420px]" role="alertdialog" aria-modal="true" aria-label="${esc(opts.title)}">
      <div class="flex items-center gap-2 mb-2">
        <i data-lucide="triangle-alert" class="w-4 h-4 ${opts.danger === false ? "text-zinc-400" : "text-amber-400"}"></i>
        <span class="section-label">${esc(opts.title)}</span>
        <div class="flex-1"></div>
        <button class="tool-btn" data-cancel title="Cancel (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <p class="text-[12.5px] text-zinc-400 leading-relaxed mb-4">${opts.messageHtml ?? esc(opts.message ?? "")}</p>
      <div class="flex items-center gap-2">
        <button id="confirm-ok" class="btn ${opts.danger === false ? "" : "btn-danger"} flex-1">${esc(opts.confirmLabel ?? "Confirm")}</button>
        <button id="confirm-cancel" class="btn flex-1">${esc(opts.cancelLabel ?? "Cancel")}</button>
      </div>
    </div>
  </div>`);
  root.append(el);
  refreshIcons();

  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    root.innerHTML = "";
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      done = true;
      root.innerHTML = "";
      document.removeEventListener("keydown", onKey);
      opts.onConfirm();
    }
  };
  document.addEventListener("keydown", onKey);
  el.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", close));
  el.querySelector("#confirm-cancel")!.addEventListener("click", close);
  el.querySelector("#confirm-ok")!.addEventListener("click", () => {
    done = true;
    root.innerHTML = "";
    document.removeEventListener("keydown", onKey);
    opts.onConfirm();
  });
}

/** Convenience wrapper for delete actions. */
export function confirmDelete(messageHtml: string, onConfirm: () => void): void {
  confirmDialog({
    title: "Delete",
    messageHtml,
    confirmLabel: "Delete",
    danger: true,
    onConfirm,
  });
}
