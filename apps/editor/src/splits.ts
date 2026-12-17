import { createSignal, flush } from "solid-js";

/**
 * Resizable panes: splitters drag the CSS custom properties that drive the
 * app grid. Sizes and collapsed state persist to localStorage.
 *
 * Side panes are removed completely when collapsed so they leave no empty
 * grid columns. The bottom pane retains its existing collapse behavior.
 */
export type PaneKey = "--rail-w" | "--inspector-w" | "--bottom-h";

interface PaneSpec {
  cssVar: PaneKey;
  min: number;
  max: number;
  defaultSize: number;
  collapsedSize: number;
  /** Which axis the splitter drags. */
  axis: "x" | "y";
  el: string;
  /** +1 grows toward +axis; -1 grows toward -axis. */
  direction: 1 | -1;
}

const SPECS: PaneSpec[] = [
  {
    cssVar: "--rail-w",
    min: 180,
    max: 460,
    defaultSize: 240,
    collapsedSize: 0,
    axis: "x",
    el: "#split-rail",
    direction: 1,
  },
  {
    cssVar: "--inspector-w",
    min: 220,
    max: 520,
    defaultSize: 296,
    collapsedSize: 0,
    axis: "x",
    el: "#split-inspector",
    direction: -1,
  },
  {
    cssVar: "--bottom-h",
    min: 40,
    max: window.innerHeight * 0.6,
    defaultSize: 208,
    collapsedSize: 0,
    axis: "y",
    el: "#split-bottom",
    direction: -1,
  },
];

const STORE_KEY = "lazhar:layout";
const [collapsedPanes, setCollapsedPanes] = createSignal<ReadonlySet<PaneKey>>(new Set());

/** Reactive collapsed-state accessor shared with Solid pane components. */
export function paneCollapsed(key: string): boolean {
  return collapsedPanes().has(key as PaneKey);
}

function setCollapsed(key: PaneKey, collapsed: boolean): void {
  setCollapsedPanes((previous) => {
    if (previous.has(key) === collapsed) return previous;
    const next = new Set(previous);
    if (collapsed) next.add(key);
    else next.delete(key);
    return next;
  });
}

function persist(): void {
  try {
    const sizes: Record<string, number> = {};
    for (const spec of SPECS) {
      const value = document.documentElement.style.getPropertyValue(spec.cssVar);
      if (value) sizes[spec.cssVar] = parseFloat(value);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify({ sizes, collapsed: [...collapsedPanes()] }));
  } catch {
    /* non-critical */
  }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { sizes?: Record<string, number>; collapsed?: string[] };
    for (const [key, value] of Object.entries(parsed.sizes ?? {})) {
      if (typeof value === "number" && Number.isFinite(value)) {
        document.documentElement.style.setProperty(key, `${value}px`);
      }
    }
    const restored = new Set<PaneKey>();
    for (const key of parsed.collapsed ?? []) {
      if (SPECS.some((spec) => spec.cssVar === key)) restored.add(key as PaneKey);
    }
    setCollapsedPanes(restored);
  } catch {
    /* non-critical */
  }
}

function setSize(spec: PaneSpec, px: number): void {
  const clamped = Math.round(Math.min(spec.max, Math.max(spec.min, px)));
  document.documentElement.style.setProperty(spec.cssVar, `${clamped}px`);
  setCollapsed(spec.cssVar, false);
}

function applyCollapse(spec: PaneSpec): void {
  document.documentElement.style.setProperty(spec.cssVar, `${spec.collapsedSize}px`);
}

/** Keep the splitter's visual state in sync with its pane. */
function syncSplitterClass(spec: PaneSpec): void {
  const element = document.querySelector<HTMLElement>(spec.el);
  if (!element) return;
  const isClosed = paneCollapsed(spec.cssVar);
  element.classList.toggle("pane-closed", isClosed);
  element.setAttribute("aria-expanded", String(!isClosed));
  element.title = isClosed ? "Click to show the panel" : "Drag to resize · double-click to collapse";
}

/** Collapse/expand a pane from its header toggle, sidebar, splitter, or keyboard shortcut. */
export function togglePane(key: string): void {
  const spec = SPECS.find((candidate) => candidate.cssVar === key);
  if (!spec) return;
  const next = !paneCollapsed(key);
  setCollapsed(spec.cssVar, next);
  if (next) {
    applyCollapse(spec);
  } else {
    const current = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(key));
    setSize(spec, Math.max(spec.defaultSize, Number.isFinite(current) ? current : spec.defaultSize));
  }
  syncSplitterClass(spec);
  persist();
  flush();
}

/** Wire all splitters; call once at boot. */
export function initSplitters(): void {
  restore();
  for (const spec of SPECS) {
    const element = document.querySelector<HTMLElement>(spec.el);
    if (!element) continue;

    element.addEventListener("dblclick", () => togglePane(spec.cssVar));

    element.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (paneCollapsed(spec.cssVar)) {
        togglePane(spec.cssVar);
        return;
      }
      element.classList.add("dragging");
      document.body.classList.add("pane-idle");
      element.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startY = event.clientY;
      const current =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue(spec.cssVar)) || spec.defaultSize;

      const move = (moveEvent: PointerEvent) => {
        const delta = spec.axis === "x" ? moveEvent.clientX - startX : moveEvent.clientY - startY;
        setSize(spec, current + delta * spec.direction);
      };
      const up = () => {
        element.classList.remove("dragging");
        document.body.classList.remove("pane-idle");
        element.removeEventListener("pointermove", move);
        element.removeEventListener("pointerup", up);
        element.removeEventListener("pointercancel", up);
        persist();
        flush();
      };
      element.addEventListener("pointermove", move);
      element.addEventListener("pointerup", up);
      element.addEventListener("pointercancel", up);
    });
  }

  for (const spec of SPECS) {
    if (paneCollapsed(spec.cssVar)) applyCollapse(spec);
    syncSplitterClass(spec);
  }
  requestAnimationFrame(() => {
    document.body.classList.add("pane-ready");
    flush();
  });
}
