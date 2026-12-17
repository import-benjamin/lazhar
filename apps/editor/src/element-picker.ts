/**
 * Dev-only element picker: hover highlights an element, click copies its full
 * selector path (tag + id + classes + nth-child chain) to the clipboard.
 * Activated with Ctrl+Shift+I (dev mode only). Shows a toast with the path.
 *
 * Usage: press Ctrl+Shift+I, move the mouse, click any element. The path is
 * copied and logged. Press Esc or Ctrl+Shift+I again to exit.
 */

interface PickerState {
  active: boolean;
  overlay: HTMLDivElement | null;
  onMove: ((e: MouseEvent) => void) | null;
  onClick: ((e: MouseEvent) => void) | null;
  onKey: ((e: KeyboardEvent) => void) | null;
}

const picker: PickerState = { active: false, overlay: null, onMove: null, onClick: null, onKey: null };

/** Build a CSS-like path from an element up to body, with tag/id/class/nth-child. */
export function elementPath(el: HTMLElement): string {
  const parts: string[] = [];
  let node: HTMLElement | null = el;
  while (node && node !== document.body) {
    let sel = node.tagName.toLowerCase();
    if (node.id) sel += `#${node.id}`;
    const cls = [...node.classList].filter(Boolean);
    if (cls.length > 0) sel += "." + cls.slice(0, 4).join(".");
    // nth-of-type for disambiguation among same-tag siblings
    const parent: HTMLElement | null = node.parentElement;
    if (parent) {
      const siblings = [...parent.children].filter((c) => c.tagName === node!.tagName);
      if (siblings.length > 1) sel += `:nth-of-type(${siblings.indexOf(node) + 1})`;
    }
    parts.unshift(sel);
    node = parent;
  }
  return parts.join(" > ");
}

/** Try to detect a SolidJS component name from data attributes. */
function componentName(el: HTMLElement): string | null {
  return el.dataset["component"] ?? el.dataset["solidComponent"] ?? null;
}

/** Full descriptor: path + component name + outerHTML snippet. */
export function describeElement(el: HTMLElement): string {
  const path = elementPath(el);
  const comp = componentName(el);
  const rect = el.getBoundingClientRect();
  const lines = [
    `PATH: ${path}`,
    comp ? `COMPONENT: ${comp}` : null,
    `TAG: <${el.tagName.toLowerCase()}> id="${el.id || ""}" class="${el.className}"`,
    `RECT: ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
    `HTML: ${el.outerHTML.slice(0, 300)}${el.outerHTML.length > 300 ? "…" : ""}`,
  ].filter(Boolean);
  return lines.join("\n");
}

function showOverlay(el: HTMLElement) {
  if (!picker.overlay) {
    const ov = document.createElement("div");
    ov.style.cssText =
      "position:fixed;z-index:99999;pointer-events:none;border:2px solid #818cf8;background:rgba(129,140,248,0.12);border-radius:2px;";
    document.body.append(ov);
    picker.overlay = ov;
  }
  const r = el.getBoundingClientRect();
  picker.overlay.style.left = `${r.x}px`;
  picker.overlay.style.top = `${r.y}px`;
  picker.overlay.style.width = `${r.width}px`;
  picker.overlay.style.height = `${r.height}px`;
}

function hideOverlay() {
  picker.overlay?.remove();
  picker.overlay = null;
}

export function toggleElementPicker(
  toastFn: (msg: string, kind?: "info" | "success" | "warning" | "error") => void
): void {
  if (picker.active) {
    deactivatePicker();
    toastFn("Element picker off", "info");
    return;
  }
  picker.active = true;
  picker.onMove = (e: MouseEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    if (el && el !== picker.overlay) showOverlay(el);
  };
  picker.onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    if (!el) return;
    const desc = describeElement(el);
    void navigator.clipboard.writeText(desc).then(
      () => toastFn(`Copied element path:\n${elementPath(el)}`, "success"),
      () => toastFn(desc, "info")
    );
    console.log("[element-picker]\n" + desc);
    deactivatePicker();
  };
  picker.onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      deactivatePicker();
      toastFn("Element picker cancelled", "info");
    }
  };
  document.addEventListener("mousemove", picker.onMove, true);
  document.addEventListener("click", picker.onClick, true);
  document.addEventListener("keydown", picker.onKey, true);
  document.body.style.cursor = "crosshair";
  toastFn("Element picker ON — click any element to copy its path (Esc to cancel)", "info");
}

function deactivatePicker() {
  picker.active = false;
  if (picker.onMove) document.removeEventListener("mousemove", picker.onMove, true);
  if (picker.onClick) document.removeEventListener("click", picker.onClick, true);
  if (picker.onKey) document.removeEventListener("keydown", picker.onKey, true);
  picker.onMove = picker.onClick = picker.onKey = null;
  hideOverlay();
  document.body.style.cursor = "";
}

/** Wire the picker into the editor (dev mode only). Call once at boot. */
export function initElementPicker(
  toastFn: (msg: string, kind?: "info" | "success" | "warning" | "error") => void
): void {
  if (!import.meta.env.DEV) return;
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === "I" || e.key === "i")) {
      e.preventDefault();
      toggleElementPicker(toastFn);
    }
  });
  // also expose on window for console use
  (window as unknown as Record<string, unknown>).__pick = () => toggleElementPicker(toastFn);
}
