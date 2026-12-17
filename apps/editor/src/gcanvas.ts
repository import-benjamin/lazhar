/**
 * GPU-accelerated model canvas (pixi.js v8).
 *
 * Same interaction contract as the DOM canvas it replaces:
 *  - pan/zoom world with dot grid (screen-space tiling sprite)
 *  - draggable nodes, bezier edges, pending connect line
 *  - tool-aware: move (select+drag) / connect / erase
 *  - updateSelection() never rebuilds geometry — safe mid-gesture
 *
 * Pixi notes: node hit areas are rect fills on interactive Containers; edge
 * picking is manual (sampled bezier distance) on background pointerdown, which
 * is more reliable than stroke hit-testing.
 */
import {
  Application,
  Assets,
  Container,
  Graphics,
  Sprite,
  Text,
  Texture,
  TilingSprite,
  Rectangle,
  Ticker,
  type FederatedPointerEvent,
} from "pixi.js";
import { EditorState, NODE_W, NODE_H, type Viewport, type EdgeEndpoint } from "./state";
import { catIcon } from "./icons";
import { Box, ClipboardList, Activity, Briefcase, AppWindow, Server, Target, Shapes, type IconNode } from "lucide";

const MIN_SCALE = 0.2;
const MAX_SCALE = 2.5;
const ZOOM_STEP = 1.25;
const GRID_MINOR = 24;
const GRID_MAJOR = 120;
/**
 * Text is rasterized once into a texture, so render it at a fixed 2× (or the
 * device pixel ratio, whichever is higher) instead of the renderer's 1× —
 * otherwise canvas text looks soft, especially when the world is zoomed in.
 */
const TEXT_RESOLUTION = Math.max(2, Math.min(window.devicePixelRatio || 1, 2));

// --- palette (mirrors the CSS theme; read per construction) ------------------

interface Palette {
  bg: number;
  nodeFill: number;
  nodeFillSelected: number;
  textName: number;
  textEyebrow: number;
  iconTint: number;
  /** Ink used for strokes/arrows (white on dark theme, near-black on light). */
  ink: number;
  edgeAlpha: number;
  edgeSelectedAlpha: number;
  arrowAlpha: number;
  labelText: number;
  chipBg: number;
  dot: string;
  /** Error highlight for invalid elements/edges. */
  error: number;
}

function cssValue(name: string, fallback: string, seen = new Set<string>()): string {
  if (seen.has(name)) return fallback;
  seen.add(name);
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (reference) return cssValue(reference[1]!, fallback, seen);
  return value || fallback;
}

function cssColor(name: string, fallback: number): number {
  const value = cssValue(name, "");
  const match = /^#([\da-f]{6})$/i.exec(value);
  return match ? Number.parseInt(match[1]!, 16) : fallback;
}

function themePalette(): Palette {
  const theme = document.documentElement.dataset.theme ?? "dark";
  const light = theme === "light" || theme === "rose-pine-dawn";
  return {
    bg: cssColor("--canvas-bg", 0x000000),
    nodeFill: cssColor("--canvas-node", 0x0a0a0b),
    nodeFillSelected: cssColor("--canvas-node-selected", 0x161618),
    textName: cssColor("--canvas-text", 0xf4f4f5),
    textEyebrow: cssColor("--canvas-muted", 0x71717a),
    iconTint: cssColor("--canvas-icon", 0x8a8a93),
    ink: cssColor("--canvas-ink", 0xffffff),
    edgeAlpha: light ? 0.35 : 0.28,
    edgeSelectedAlpha: light ? 0.9 : 0.85,
    arrowAlpha: light ? 0.5 : 0.35,
    labelText: cssColor("--canvas-label", 0xf4f4f5),
    chipBg: cssColor("--canvas-chip", 0x000000),
    dot: cssValue("--canvas-grid", "rgba(255,255,255,0.07)"),
    error: cssColor("--theme-error", 0xef4444),
  };
}

function categoryColor(category: string): number {
  return cssColor(`--canvas-category-${category || "fallback"}`, 0x52525b);
}

const ICON_NODES: Record<string, IconNode> = {
  box: Box,
  "clipboard-list": ClipboardList,
  activity: Activity,
  briefcase: Briefcase,
  "app-window": AppWindow,
  server: Server,
  target: Target,
  shapes: Shapes,
};

const iconTextureCache = new Map<string, Texture>();

function iconSvg(name: string): string | null {
  const node = ICON_NODES[name];
  if (!node) return null;
  const children = node
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k}="${v}"`)
        .join(" ");
      return `<${tag} ${a}></${tag}>`;
    })
    .join("");
  // White is only a texture mask; the sprite tint supplies the active theme color.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${children}</svg>`;
}

/** Load an arbitrary lucide icon by kebab-case name into the texture cache. */
async function loadIcon(name: string): Promise<void> {
  if (iconTextureCache.has(name)) return;
  // try the bundled category icons first, then dynamic-import any lucide icon file
  const bundled = ICON_NODES[name];
  if (bundled) {
    const svg = iconSvg(name);
    if (svg) {
      try {
        const url = `data:image/svg+xml;base64,${btoa(svg)}`;
        iconTextureCache.set(name, await Assets.load<Texture>(url));
      } catch {
        /* skip */
      }
      return;
    }
  }
  try {
    const mod = (await import(`lucide/dist/esm/icons/${name}.mjs`)) as { default: IconNode };
    const node = mod.default;
    if (!node) return;
    const children = node
      .map(([tag, attrs]) => {
        const a = Object.entries(attrs)
          .map(([k, v]) => `${k}="${v}"`)
          .join(" ");
        return `<${tag} ${a}></${tag}>`;
      })
      .join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${children}</svg>`;
    const url = `data:image/svg+xml;base64,${btoa(svg)}`;
    iconTextureCache.set(name, await Assets.load<Texture>(url));
  } catch {
    /* icon name not found — node renders without icon */
  }
}

/** Load every category icon into the cache; call once from create(). */
async function preloadIcons(): Promise<void> {
  await Promise.all(Object.keys(ICON_NODES).map(loadIcon));
}

/** Cached icon texture or null (preloaded in create()). */
function iconTexture(name: string): Texture | null {
  return iconTextureCache.get(name) ?? null;
}

interface NodeView {
  root: Container;
  gfx: Graphics;
  icon: Sprite | null;
  eyebrow: Text;
  name: Text;
  cardH: number;
  /** Auto-computed card width (fits text). */
  cardW: number;
  selected: boolean;
  connectSource: boolean;
  hovered: boolean;
  /** Has an error-severity diagnostic: drawn with a red dashed ring. */
  hasError: boolean;
  /** Part of the canvas multi-selection. */
  inMulti: boolean;
  iconKey: string;
  accent: number;
  /** Metamodel element type id of the node (connect-compatibility checks). */
  typeId: string;
  /**
   * Connect-mode feedback: true = can take part in the pending relation
   * (potential source before one is chosen, valid target afterwards),
   * false = incompatible (dimmed), null = not in connect mode.
   */
  connectable: boolean | null;
  /** Hover-linked: edges touching this node glow while it is hovered. */
  linked: boolean;
}

interface Curve {
  a: P;
  c1: P;
  c2: P;
  b: P;
}
interface P {
  x: number;
  y: number;
}

interface EdgeView {
  id: string;
  gfx: Graphics;
  curve: Curve;
  selected: boolean;
  /** Glow when either endpoint node is hovered. */
  linked: boolean;
  /** Has an error-severity diagnostic: drawn red and dashed. */
  hasError: boolean;
}

export interface ExportImageOptions {
  format?: "image/webp" | "image/png";
  /** Resolution multiplier, e.g. 2 for retina. */
  scale?: number;
  /** Crop to the bounding box of all nodes (default true). */
  cropToContent?: boolean;
  /** Transparent background instead of the theme canvas color. */
  transparent?: boolean;
}

export class ModelCanvas {
  static async create(container: HTMLElement, state: EditorState): Promise<ModelCanvas> {
    // make sure webfonts are ready before pixi rasterizes text
    try {
      await Promise.all([
        document.fonts.load('500 13px "Source Sans 3 Variable"'),
        document.fonts.load('600 9px "Source Sans 3 Variable"'),
      ]);
    } catch {
      /* fall back to whatever is available */
    }
    await preloadIcons();
    const app = new Application();
    await app.init({
      background: themePalette().bg,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    container.appendChild(app.canvas);
    return new ModelCanvas(app, container, state);
  }

  private app: Application;
  private world = new Container();
  private grid: TilingSprite;
  private gridLines = new Graphics();
  private gridLinesKey = "";
  private gridMode: "dots" | "lines" = "dots";
  private nodesLayer = new Container();
  private edgesLayer = new Container();
  private labelsLayer = new Container();
  private pendingGfx = new Graphics();
  private resizeObserver: ResizeObserver | null = null;
  private resizeFrame: number | null = null;
  private resizeSize: { width: number; height: number } | null = null;
  private nodeViews = new Map<string, NodeView>();
  private edgeViews = new Map<string, EdgeView>();
  /** Multi-selection (element ids): shift-click toggles, marquee sweeps. */
  private multi = new Set<string>();
  private dragMulti: { id: string; dx: number; dy: number }[] | null = null;
  /** Active marquee sweep: rect (square select) or freehand polygon (lasso). */
  private marquee: {
    mode: "rect" | "lasso";
    sx: number;
    sy: number;
    cx: number;
    cy: number;
    points: number[]; // lasso: flat screen-space polyline [x0,y0,x1,y1,…]
  } | null = null;
  private marqueeGfx = new Graphics();
  /** Set by main.ts: notified whenever the multi-selection changes. */
  onMultiChange: ((ids: string[]) => void) | null = null;
  private drag: { id: string; offsetX: number; offsetY: number } | null = null;
  private pan: { startX: number; startY: number; viewX: number; viewY: number } | null = null;

  private T: Palette;

  private constructor(
    app: Application,
    private container: HTMLElement,
    private state: EditorState
  ) {
    this.app = app;
    this.T = themePalette();

    // dot grid: screen space, world-aligned through tilePosition/tileScale
    const dotCanvas = document.createElement("canvas");
    dotCanvas.width = dotCanvas.height = 24;
    const dctx = dotCanvas.getContext("2d")!;
    dctx.fillStyle = this.T.dot;
    dctx.fillRect(0, 0, 1, 1);
    this.grid = new TilingSprite({ texture: Texture.from(dotCanvas), width: 100, height: 100 });

    // pending connect line and selected-edge labels are drawn in world
    // coordinates, so they must live inside the transformed world container
    // (on the stage they were offset by pan/zoom — the misplaced dotted
    // line while connecting).
    this.world.addChild(this.edgesLayer, this.nodesLayer, this.pendingGfx, this.labelsLayer);

    // line-grid mode persists across sessions ("shader" was the old name)
    try {
      if (localStorage.getItem("lazhar:grid") === "lines" || localStorage.getItem("lazhar:grid") === "shader")
        this.gridMode = "lines";
    } catch {
      /* default dots */
    }
    app.stage.addChild(this.grid, this.world);
    app.stage.addChildAt(this.gridLines, 1); // above the dot tile, below the world
    app.stage.addChild(this.marqueeGfx);
    this.applyGridMode();

    app.stage.eventMode = "static";
    app.stage.hitArea = app.screen;
    this.bind();
    this.rebuild();
    this.syncCursor();

    // pixi's resizeTo only reacts to window resizes; splitters and layout
    // changes resize the container silently, which used to stretch the
    // backing store (blurry canvas). Track the element itself instead.
    this.resizeObserver = new ResizeObserver(() => this.scheduleResize());
    this.resizeObserver.observe(container);

    if (this.state.needsFit) {
      this.fit();
      this.state.needsFit = false;
    } else {
      this.applyTransform(this.state.view);
    }
  }

  private resizeCanvas() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width <= 0 || height <= 0) return;
    if (width === this.app.screen.width && height === this.app.screen.height) return;
    this.app.renderer.resize(width, height);
    this.applyTransform(this.state.view); // keep the dot grid covering the screen
  }

  private scheduleResize() {
    // Splitter drags opt out of CSS transitions and should track the pointer.
    // Pane toggles animate the grid, so wait for two equal frames before
    // clearing/resizing the Pixi backing store.
    if (document.body.classList.contains("pane-idle")) {
      if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = null;
        this.resizeSize = null;
        this.resizeCanvas();
      });
      return;
    }

    if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = null;
      const width = this.container.clientWidth;
      const height = this.container.clientHeight;
      if (width <= 0 || height <= 0) {
        this.resizeSize = null;
        return;
      }
      if (this.resizeSize?.width === width && this.resizeSize.height === height) {
        this.resizeSize = null;
        this.resizeCanvas();
        return;
      }
      this.resizeSize = { width, height };
      this.scheduleResize();
    });
  }

  // ------------------------------------------------------------- construction

  private rebuild() {
    const s = this.state.session;
    // preload any metamodel-declared icons not yet cached, then repaint
    const mm = this.state.active;
    if (mm) {
      const names = new Set<string>();
      for (const t of mm.compiled.elementTypes) if (t.icon) names.add(t.icon);
      for (const r of mm.compiled.relationshipTypes) if (r.icon) names.add(r.icon);
      for (const n of names) {
        if (!iconTextureCache.has(n)) {
          void loadIcon(n).then(() => {
            for (const [, v] of this.nodeViews) if (v.iconKey === n) this.paintNode(v);
          });
        }
      }
    }
    this.nodeViews.clear();
    this.edgeViews.clear();
    this.nodesLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.edgesLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.pendingGfx.clear();
    if (!s || !this.state.active) {
      this.drawEdges();
      return;
    }

    for (const e of s.toDocument().elements) {
      const t = this.state.active.compiled.typeOf(e.typeId);
      const pos = this.state.ensurePosition(e.id);
      const iconName = t?.icon ?? catIcon(t?.categoryId ?? "");
      const view = this.buildNode(e.name, e.typeId, t?.name ?? e.typeId, iconName, categoryColor(t?.categoryId ?? ""));
      view.root.position.set(pos.x, pos.y);
      view.root.on("pointerdown", (ev) => this.onNodeDown(ev, e.id));
      view.root.on("pointerover", () => {
        view.hovered = true;
        this.paintNode(view);
        this.highlightLinked(e.id, true);
      });
      view.root.on("pointerout", () => {
        view.hovered = false;
        this.paintNode(view);
        this.highlightLinked(e.id, false);
      });
      this.nodesLayer.addChild(view.root);
      this.nodeViews.set(e.id, view);
    }
    // prune the multi-selection of elements that no longer exist
    for (const id of this.multi) if (!this.nodeViews.has(id)) this.multi.delete(id);
    this.applyNodeStates();
    this.drawEdges();
    this.emitMulti();
  }

  private buildNode(name: string, typeId: string, typeName: string, iconKey: string, accent: number): NodeView {
    const root = new Container();
    root.eventMode = "static";

    const gfx = new Graphics();
    root.addChild(gfx); // card background first — later children render on top
    const iconTex = iconTexture(iconKey);
    const icon = iconTex ? new Sprite(iconTex) : null;
    if (icon) {
      icon.width = 12;
      icon.height = 12;
      icon.tint = this.T.iconTint;
      icon.alpha = 0.9;
      root.addChild(icon);
    }

    const eyebrow = new Text({
      text: typeName.toUpperCase(),
      resolution: TEXT_RESOLUTION,
      style: {
        fontFamily: '"Source Sans 3 Variable", sans-serif',
        fontSize: 9,
        fontWeight: "600",
        letterSpacing: 1.4,
        fill: this.T.textEyebrow,
      },
    });
    const nameText = new Text({
      text: name,
      resolution: TEXT_RESOLUTION,
      style: {
        fontFamily: '"Source Sans 3 Variable", sans-serif',
        fontSize: 13,
        fontWeight: "500",
        fill: this.T.textName,
      },
    });
    // truncate to max card width (auto-width caps at 320px)
    let n = name;
    while (n.length > 1 && nameText.width > 320 - 26) {
      n = n.slice(0, -2) + "…";
      nameText.text = n;
    }
    root.addChild(eyebrow, nameText);

    const view: NodeView = {
      root,
      gfx,
      icon,
      eyebrow,
      name: nameText,
      cardH: NODE_H,
      cardW: NODE_W,
      selected: false,
      connectSource: false,
      hovered: false,
      hasError: false,
      inMulti: false,
      iconKey,
      accent,
      typeId,
      connectable: null,
      linked: false,
    };
    this.paintNode(view);
    return view;
  }

  /** (Re)draw one node card: bg, hairline, selection ring, accent bar, layout. */
  private paintNode(view: NodeView) {
    const { gfx, icon, eyebrow, name } = view;
    const eyebrowY = 8;
    const textX = 12 + (icon ? 18 : 0);
    if (icon) icon.position.set(12, eyebrowY - 1);
    eyebrow.position.set(textX, eyebrowY);
    name.position.set(12, 22);
    // auto-width: size the card to fit the longest text line
    const minW = view.cardW;
    const textW = Math.max(name.width, eyebrow.width + (icon ? 18 : 0)) + 24;
    view.cardW = Math.max(minW, Math.ceil(textW));
    view.cardH = Math.max(NODE_H, Math.ceil(22 + name.height + 10));

    const style = this.state.elementStyle;
    const cornerRadius = style.cornerRadius ?? 4;
    const borderWidth = style.borderWidth ?? 1;
    const fillColor = style.fill ?? (view.selected || view.connectSource ? this.T.nodeFillSelected : this.T.nodeFill);
    const borderColor = style.border ?? this.T.ink;

    gfx.clear();
    // connect-mode feedback: soft ring on compatible nodes; incompatible
    // nodes fade back so the valid targets read at a glance
    view.root.alpha = view.connectable === false ? 0.25 : 1;
    if (view.inMulti && !view.selected) {
      gfx
        .roundRect(-3, -3, view.cardW + 6, view.cardH + 6, cornerRadius + 2)
        .stroke({ width: 1.5, color: this.T.ink, alpha: 0.3 });
    }
    if (view.connectable === true && !view.selected && !view.connectSource) {
      gfx
        .roundRect(-3.5, -3.5, view.cardW + 7, view.cardH + 7, cornerRadius + 3)
        .stroke({ width: 1.5, color: this.T.ink, alpha: 0.38 });
    }
    if (view.selected || view.connectSource) {
      // soft outer ring under the card
      gfx
        .roundRect(-2.5, -2.5, view.cardW + 5, view.cardH + 5, cornerRadius + 2)
        .stroke({ width: 2, color: this.T.ink, alpha: view.selected ? 0.14 : 0.1 });
    }
    if (view.hovered && !view.selected && !view.connectSource) {
      // hover glow: layered soft rings that read as elevation
      gfx
        .roundRect(-4, -4, view.cardW + 8, view.cardH + 8, cornerRadius + 4)
        .stroke({ width: 3, color: this.T.ink, alpha: 0.06 });
      gfx
        .roundRect(-2.5, -2.5, view.cardW + 5, view.cardH + 5, cornerRadius + 3)
        .stroke({ width: 2, color: this.T.ink, alpha: 0.12 });
    }
    if (view.linked) {
      // linked (hover on a connected node's partner): accent ring
      gfx
        .roundRect(-3, -3, view.cardW + 6, view.cardH + 6, cornerRadius + 3)
        .stroke({ width: 1.5, color: view.accent, alpha: 0.5 });
    }
    gfx
      .roundRect(0, 0, view.cardW, view.cardH, cornerRadius)
      .fill({ color: fillColor })
      .stroke({
        width: borderWidth,
        color: borderColor,
        alpha: view.selected ? 0.85 : view.connectSource ? 0.7 : view.hovered ? 0.38 : 0.09,
      });
    // hover: brighten the fill slightly for tactile feedback
    if (view.hovered && !view.selected && !view.connectSource) {
      gfx.roundRect(0, 0, view.cardW, view.cardH, cornerRadius).fill({ color: this.T.ink, alpha: 0.03 });
    }
    if (view.hasError) {
      gfx
        .roundRect(-4, -4, view.cardW + 8, view.cardH + 8, cornerRadius + 4)
        .stroke({ width: 1.5, color: this.T.error, alpha: 0.9 });
    }
    gfx.rect(0, 0, 2, view.cardH).fill({ color: view.accent, alpha: 0.7 });
    view.root.hitArea = new Rectangle(0, 0, view.cardW, view.cardH);
    view.root.cursor =
      view.connectable === false
        ? "not-allowed"
        : this.state.tool === "move"
          ? this.drag
            ? "grabbing"
            : "grab"
          : this.state.tool === "erase"
            ? "pointer"
            : "crosshair";
  }

  // ------------------------------------------------- fine-grained updates

  /** Selection/connect highlight only — never rebuilds geometry. */
  updateSelection() {
    this.applyNodeStates();
    this.drawEdges();
    this.syncCursor();
  }

  /**
   * When a node is hovered, glow every edge that touches it (and dim the
   * rest slightly) so relationships read at a glance. Off restores defaults.
   */
  private highlightLinked(nodeId: string, on: boolean) {
    const view = this.nodeViews.get(nodeId);
    if (!view || view.linked === on) return;
    view.linked = on;
    const s = this.state.session;
    if (!s) return;
    for (const r of s.toDocument().relationships) {
      if (r.source === nodeId || r.target === nodeId) {
        const ev = this.edgeViews.get(r.id);
        if (ev) ev.linked = on;
        // also mark the partner node so it gets an accent ring
        const partnerId = r.source === nodeId ? r.target : r.source;
        const pv = this.nodeViews.get(partnerId);
        if (pv && pv.linked !== on) {
          pv.linked = on;
          this.paintNode(pv);
        }
      }
    }
    // repaint affected nodes so the linked ring shows
    if (on) this.paintNode(view);
    this.drawEdges();
  }

  syncCursor() {
    const t = this.state.tool;
    this.app.stage.cursor = t === "move" ? "grab" : "crosshair";
  }

  private applyNodeStates() {
    // Connect-mode feedback: decide, once per pass, which element types may
    // take part in the pending relation. Before a source is chosen every
    // type that can originate the relation lights up; afterwards only valid
    // targets do (the rest dims).
    let compat: ((typeId: string) => boolean) | null = null;
    if (this.state.tool === "connect" && this.state.connectType && this.state.active) {
      const c = this.state.active.compiled;
      const rel = c.relOf(this.state.connectType);
      if (rel) {
        const srcEl = this.state.connectSource ? this.state.session?.element(this.state.connectSource) : null;
        if (srcEl) {
          const srcIdx = c.typeOf(srcEl.typeId)?.idx;
          if (srcIdx !== undefined) {
            compat = (typeId) => {
              const t = c.typeOf(typeId);
              return !!t && c.allows(srcIdx, rel.idx, t.idx);
            };
          }
        } else {
          compat = (typeId) => {
            const t = c.typeOf(typeId);
            return !!t && c.targetsFor(t.idx, rel.idx).length > 0;
          };
        }
      }
    }

    const errorEls = new Set<string>();
    for (const d of this.state.diagnostics)
      if (d.severity === "error" && d.subject?.kind === "element") errorEls.add(d.subject.id);

    for (const [id, view] of this.nodeViews) {
      const selected = this.state.selection?.kind === "element" && this.state.selection.id === id;
      const connectSource = this.state.connectSource === id;
      const inMulti = this.multi.has(id);
      const connectable = compat ? compat(view.typeId) : null;
      const hasError = errorEls.has(id);
      if (
        selected !== view.selected ||
        connectSource !== view.connectSource ||
        inMulti !== view.inMulti ||
        connectable !== view.connectable ||
        hasError !== view.hasError
      ) {
        view.hasError = hasError;
        view.selected = selected;
        view.connectSource = connectSource;
        view.inMulti = inMulti;
        view.connectable = connectable;
        this.paintNode(view);
      }
    }
  }

  // ------------------------------------------------------------- edges

  private drawEdges() {
    const s = this.state.session;
    this.pendingGfx.clear();
    this.labelsLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    if (!s || !this.state.active) return;

    // reuse Graphics objects when the edge set is unchanged, else rebuild
    const rels = s.toDocument().relationships;
    if (this.edgeViews.size !== rels.length || rels.some((r) => !this.edgeViews.has(r.id))) {
      this.edgesLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
      this.edgeViews.clear();
      for (const r of rels) {
        const gfx = new Graphics();
        this.edgesLayer.addChild(gfx);
        this.edgeViews.set(r.id, {
          id: r.id,
          gfx,
          curve: { a: { x: 0, y: 0 }, c1: { x: 0, y: 0 }, c2: { x: 0, y: 0 }, b: { x: 0, y: 0 } },
          selected: false,
          linked: false,
          hasError: false,
        });
      }
    }

    for (const r of rels) {
      const view = this.edgeViews.get(r.id)!;
      const sp = this.state.ensurePosition(r.source);
      const tp = this.state.ensurePosition(r.target);
      const sv = this.nodeViews.get(r.source);
      const tv = this.nodeViews.get(r.target);
      const sw = sv?.cardW ?? NODE_W;
      const tw = tv?.cardW ?? NODE_W;
      const a = anchorW(sp, tp, sw, "out");
      const b = anchorW(tp, sp, tw, "in");
      const selected = this.state.selection?.kind === "relationship" && this.state.selection.id === r.id;
      const hasError = this.state.diagnostics.some(
        (d) => d.severity === "error" && d.subject?.kind === "relationship" && d.subject.id === r.id
      );
      view.hasError = hasError;
      const edgeStyle = this.state.edgeStyle;

      const g = view.gfx;
      g.clear();
      let p3: P;
      let c2: P;
      if (edgeStyle === "orthogonal") {
        // Sharp/orthogonal routing: horizontal-vertical-horizontal or vertical-horizontal-vertical
        const vertical = Math.abs(a.y - b.y) > Math.abs(a.x - b.x) * 2;
        if (vertical) {
          const midY = (a.y + b.y) / 2;
          g.moveTo(a.x, a.y).lineTo(a.x, midY).lineTo(b.x, midY).lineTo(b.x, b.y);
        } else {
          const midX = (a.x + b.x) / 2;
          g.moveTo(a.x, a.y).lineTo(midX, a.y).lineTo(midX, b.y).lineTo(b.x, b.y);
        }
        view.curve = { a, c1: { x: a.x, y: a.y }, c2: { x: b.x, y: b.y }, b };
        p3 = b;
        c2 = { x: b.x, y: b.y };
      } else {
        // Bezier curve (default)
        const vertical = Math.abs(a.y - b.y) > Math.abs(a.x - b.x) * 2;
        view.curve = vertical
          ? { a, c1: { x: a.x, y: (a.y + b.y) / 2 }, c2: { x: b.x, y: (a.y + b.y) / 2 }, b }
          : { a, c1: { x: (a.x + b.x) / 2, y: a.y }, c2: { x: (a.x + b.x) / 2, y: b.y }, b };
        const { a: bp0, c1: bc1, c2: bc2, b: bp3 } = view.curve;
        g.moveTo(bp0.x, bp0.y).bezierCurveTo(bc1.x, bc1.y, bc2.x, bc2.y, bp3.x, bp3.y);
        p3 = bp3;
        c2 = bc2;
      }

      if (hasError) g.stroke({ width: selected ? 2 : 1.5, color: this.T.error, alpha: 0.95 });
      else if (view.linked)
        // hover-linked: bright accent-tinted glow so relationships pop
        g.stroke({ width: selected ? 2.5 : 2, color: this.T.ink, alpha: 0.75 });
      else
        g.stroke({
          width: selected ? 1.5 : 1,
          color: this.T.ink,
          alpha: selected ? this.T.edgeSelectedAlpha : this.T.edgeAlpha,
        });

      // endpoint markers at both ends
      let targetAng: number;
      let sourceAng: number;
      if (edgeStyle === "orthogonal") {
        const vertical = Math.abs(a.y - b.y) > Math.abs(a.x - b.x) * 2;
        targetAng = vertical ? Math.PI / 2 : 0;
        if (b.x < a.x) targetAng = Math.PI;
        if (vertical && b.y < a.y) targetAng = -Math.PI / 2;
        sourceAng = targetAng + Math.PI;
      } else {
        targetAng = Math.atan2(p3.y - c2.y, p3.x - c2.x);
        sourceAng = Math.atan2(a.y - view.curve.c1.y, a.x - view.curve.c1.x);
      }

      const alpha = selected ? 0.9 : view.linked ? 0.7 : this.T.arrowAlpha;
      drawEndpoint(g, p3, targetAng, this.state.targetEndpoint, this.T.ink, alpha);
      drawEndpoint(g, a, sourceAng, this.state.sourceEndpoint, this.T.ink, alpha);
      if (selected) {
        // label chip: type name above the curve midpoint
        const rt = this.state.active.compiled.relOf(r.typeId);
        const mid = edgeStyle === "orthogonal" ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : bezierAt(view.curve, 0.5);
        const label = rt?.name ?? r.typeId;
        const t = new Text({
          text: label,
          resolution: TEXT_RESOLUTION,
          style: {
            fontFamily: '"Source Sans 3 Variable", sans-serif',
            fontSize: 11,
            fontWeight: "500",
            fill: this.T.labelText,
          },
        });
        t.position.set(mid.x - t.width / 2, mid.y - 26);
        t.alpha = 0.9;
        const chip = new Graphics();
        chip
          .roundRect(mid.x - t.width / 2 - 5, mid.y - 28, t.width + 10, t.height + 7, 3)
          .fill({ color: this.T.chipBg, alpha: 0.85 })
          .stroke({ width: 1, color: this.T.ink, alpha: 0.25 });
        this.labelsLayer.addChild(chip, t);
      }
    }

    // pending connect line (dashed), follows the cursor; exits the source
    // node on the side facing the cursor, like the committed edges do
    if (this.state.connectType && this.state.connectSource && this.pendingEnd) {
      const sp = this.state.ensurePosition(this.state.connectSource);
      const a = anchorToward(sp, this.pendingEnd);
      const b = this.pendingEnd;
      dashLine(this.pendingGfx, a, b, this.T.ink, 0.6);
    }
  }
  private pendingEnd: P | null = null;

  // ------------------------------------------------------------- transforms

  /**
   * Line grid: screen-space Graphics redrawn from the current viewport —
   * minor lines every 24 world units, major every 120. Rebuilt only when the
   * view actually changed; pure Pixi geometry, no custom GL program.
   */
  private rebuildGridLines(): void {
    const v = this.state.view;
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    const key = `${Math.round(v.x)},${Math.round(v.y)},${v.scale.toFixed(4)},${w}x${h}`;
    if (key === this.gridLinesKey) return;
    this.gridLinesKey = key;
    const g = this.gridLines;
    g.clear();
    const ink = this.T.ink;
    const MINOR = GRID_MINOR,
      MAJOR = GRID_MAJOR;
    const spacing = MINOR * v.scale;
    // fade minor lines out when they would sit closer than ~8px
    const minorAlpha = spacing < 4 ? 0 : 0.08 * Math.min(1, (spacing - 4) / 8);
    const majorAlpha = 0.2;
    const drawSet = (step: number, alpha: number) => {
      if (alpha <= 0) return;
      const x0 = Math.ceil((0 - v.x) / (step * v.scale)) * step;
      const y0 = Math.ceil((0 - v.y) / (step * v.scale)) * step;
      for (let wx = x0; wx * v.scale + v.x <= w; wx += step) {
        const x = wx * v.scale + v.x;
        g.moveTo(x, 0);
        g.lineTo(x, h);
      }
      for (let wy = y0; wy * v.scale + v.y <= h; wy += step) {
        const y = wy * v.scale + v.y;
        g.moveTo(0, y);
        g.lineTo(w, y);
      }
      g.stroke({ width: 1, color: ink, alpha });
    };
    drawSet(MINOR, minorAlpha);
    drawSet(MAJOR, majorAlpha);
  }

  /** Which grid is displayed: dots (tiling sprite) or lines (vector grid). */
  get effectiveGridMode(): "dots" | "lines" {
    return this.gridMode;
  }

  setGridMode(mode: "dots" | "lines"): void {
    this.gridMode = mode;
    this.applyGridMode();
    try {
      localStorage.setItem("lazhar:grid", mode);
    } catch {
      /* non-critical */
    }
  }

  toggleGrid(): void {
    this.setGridMode(this.effectiveGridMode === "dots" ? "lines" : "dots");
  }

  private applyGridMode(): void {
    this.grid.visible = this.effectiveGridMode === "dots";
    this.gridLines.visible = this.effectiveGridMode === "lines";
    if (this.gridLines.visible) this.gridLinesKey = ""; // force redraw
  }

  private applyTransform(v: Viewport) {
    this.world.position.set(v.x, v.y);
    this.world.scale.set(v.scale);
    this.grid.width = this.app.screen.width;
    this.grid.height = this.app.screen.height;
    this.grid.tileScale.set(v.scale);
    this.grid.tilePosition.set(v.x, v.y);
    this.rebuildGridLines();
    this.zoomLabel.textContent = `${Math.round(v.scale * 100)}%`;
  }
  private zoomLabel: { textContent: string } = { textContent: "" };

  private zoomBy(factor: number, cx?: number, cy?: number) {
    const v = { ...this.state.view };
    const rect = this.container.getBoundingClientRect();
    const px = cx ?? rect.width / 2;
    const py = cy ?? rect.height / 2;
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
    const wx = (px - v.x) / v.scale;
    const wy = (py - v.y) / v.scale;
    v.x = px - wx * next;
    v.y = py - wy * next;
    v.scale = next;
    this.state.view = v;
    this.state.saveView();
    this.applyTransform(v);
  }

  fit() {
    const s = this.state.session;
    const ids = Object.keys(this.state.positions);
    if (!s || ids.length === 0) {
      this.applyTransform(this.state.view);
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const id of ids) {
      const p = this.state.positions[id]!;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + NODE_W);
      maxY = Math.max(maxY, p.y + NODE_H);
    }
    const rect = this.container.getBoundingClientRect();
    const scale = Math.min(
      MAX_SCALE,
      Math.max(MIN_SCALE, Math.min((rect.width - 80) / (maxX - minX), (rect.height - 80) / (maxY - minY)))
    );
    const view: Viewport = {
      x: (rect.width - (maxX - minX) * scale) / 2 - minX * scale,
      y: (rect.height - (maxY - minY) * scale) / 2 - minY * scale,
      scale,
    };
    this.state.view = view;
    this.state.saveView();
    this.applyTransform(view);
  }

  private toWorld(screenX: number, screenY: number): P {
    const v = this.state.view;
    return { x: (screenX - v.x) / v.scale, y: (screenY - v.y) / v.scale };
  }

  // ------------------------------------------------------------- gestures

  private onNodeDown(ev: FederatedPointerEvent, id: string) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    const s = this.state.session;

    if (this.state.tool === "erase") {
      const name = s?.element(id)?.name ?? id;
      if (this.state.apply({ type: "removeElement", id }))
        this.state.onToast?.(`Deleted “${name}” — Ctrl+Z to undo`, "info");
      return;
    }

    if (this.state.tool === "connect") {
      if (!this.state.connectType) return;
      this.state.clickElementForConnect(id);
      return;
    }

    // selection tools: click selects, shift-click toggles — never drag
    if (this.state.tool === "square" || this.state.tool === "lasso") {
      if (ev.shiftKey) {
        if (this.multi.has(id)) this.multi.delete(id);
        else this.multi.add(id);
        this.state.select({ kind: "element", id });
        this.applyNodeStates();
        this.emitMulti();
        return;
      }
      if (this.multi.size > 0) this.clearMulti();
      this.state.select({ kind: "element", id });
      this.applyNodeStates();
      return;
    }

    if (this.state.tool === "move" && ev.shiftKey) {
      // shift-click: toggle membership in the multi-selection (no drag)
      if (this.multi.has(id)) this.multi.delete(id);
      else this.multi.add(id);
      this.state.select({ kind: "element", id });
      this.applyNodeStates();
      this.emitMulti();
      return;
    }
    if (this.multi.size > 0 && !this.multi.has(id)) this.clearMulti();

    this.state.select({ kind: "element", id });
    const pos = this.state.ensurePosition(id);
    const w = this.toWorld(ev.globalX, ev.globalY);
    this.drag = { id, offsetX: w.x - pos.x, offsetY: w.y - pos.y };
    // dragging a node that is part of the multi-selection moves the group
    if (this.multi.size > 0) {
      this.dragMulti = [...this.multi].map((mid) => {
        const p = this.state.ensurePosition(mid);
        return { id: mid, dx: w.x - p.x, dy: w.y - p.y };
      });
    }
    this.paintNode(this.nodeViews.get(id)!);
  }

  /** When the line grid is visible, positions snap to the minor grid step. */
  private snapToGrid(v: number): number {
    return this.effectiveGridMode === "lines" ? Math.round(v / GRID_MINOR) * GRID_MINOR : v;
  }

  /** Snap a world-space point (node placement) to the visible grid. */
  snapWorld(x: number, y: number): P {
    return { x: this.snapToGrid(x), y: this.snapToGrid(y) };
  }

  private bind() {
    const c = this.container;

    // zoom at cursor (DOM wheel; pixi has no wheel event)
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = c.getBoundingClientRect();
        this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false }
    );

    this.app.stage.on("pointermove", (ev: FederatedPointerEvent) => {
      if (this.drag) {
        const w = this.toWorld(ev.globalX, ev.globalY);
        const view = this.nodeViews.get(this.drag.id);
        if (view) {
          const rawX = w.x - this.drag.offsetX;
          const rawY = w.y - this.drag.offsetY;
          const x = this.snapToGrid(rawX);
          const y = this.snapToGrid(rawY);
          view.root.position.set(x, y);
          this.state.moveNodeSilent(this.drag.id, { x, y });
          // move the whole multi-selection with the grabbed node (same snap delta)
          const ddx = x - rawX;
          const ddy = y - rawY;
          for (const m of this.dragMulti ?? []) {
            if (m.id === this.drag.id) continue;
            const mv = this.nodeViews.get(m.id);
            if (!mv) continue;
            const mx = w.x - m.dx + ddx;
            const my = w.y - m.dy + ddy;
            mv.root.position.set(mx, my);
            this.state.moveNodeSilent(m.id, { x: mx, y: my });
          }
          this.drawEdges();
        }
        return;
      }
      if (this.marquee) {
        this.marquee.cx = ev.globalX;
        this.marquee.cy = ev.globalY;
        if (this.marquee.mode === "lasso") {
          // keep the freehand polyline light: only add points that move the shape
          const n = this.marquee.points.length;
          const lx = this.marquee.points[n - 2] ?? this.marquee.sx;
          const ly = this.marquee.points[n - 1] ?? this.marquee.sy;
          if (Math.hypot(ev.globalX - lx, ev.globalY - ly) > 4) {
            this.marquee.points.push(ev.globalX, ev.globalY);
          }
        }
        this.drawMarquee();
        return;
      }
      if (this.pan) {
        this.state.view = {
          ...this.state.view,
          x: this.pan.viewX + (ev.globalX - this.pan.startX),
          y: this.pan.viewY + (ev.globalY - this.pan.startY),
        };
        this.applyTransform(this.state.view);
        return;
      }
      if (this.state.connectType && this.state.connectSource) {
        this.pendingEnd = this.toWorld(ev.globalX, ev.globalY);
        this.drawEdges();
      }
    });

    // background: edge pick, pan, deselect
    this.app.stage.on("pointerdown", (ev: FederatedPointerEvent) => {
      if (ev.button !== 0) return;
      const w = this.toWorld(ev.globalX, ev.globalY);

      // edge picking (nodes stop propagation, so we only get here off-node)
      const hitId = this.pickEdge(w, 8 / this.state.view.scale);
      if (hitId) {
        if (this.state.tool === "erase") {
          if (this.state.apply({ type: "disconnect", id: hitId }))
            this.state.onToast?.("Relationship removed — Ctrl+Z to undo", "info");
          return;
        }
        this.state.select({ kind: "relationship", id: hitId });
        return;
      }

      // square / lasso select tools: sweep on empty canvas
      if ((this.state.tool === "square" || this.state.tool === "lasso") && !this.state.connectType) {
        this.multi.clear();
        this.applyNodeStates();
        this.emitMulti();
        const mode = this.state.tool === "square" ? "rect" : "lasso";
        this.marquee = {
          mode,
          sx: ev.globalX,
          sy: ev.globalY,
          cx: ev.globalX,
          cy: ev.globalY,
          points: mode === "lasso" ? [ev.globalX, ev.globalY] : [],
        };
        this.drawMarquee();
        return;
      }

      // shift + empty canvas with the move tool: marquee (rubber-band) select
      if (ev.shiftKey && this.state.tool === "move" && !this.state.connectType) {
        this.multi.clear();
        this.applyNodeStates();
        this.emitMulti();
        this.marquee = { mode: "rect", sx: ev.globalX, sy: ev.globalY, cx: ev.globalX, cy: ev.globalY, points: [] };
        this.drawMarquee();
        return;
      }

      this.pan = { startX: ev.globalX, startY: ev.globalY, viewX: this.state.view.x, viewY: this.state.view.y };
      if (this.state.tool === "move" && !this.state.connectType) this.state.select(null);
    });

    const endGesture = () => {
      if (this.drag) {
        const view = this.nodeViews.get(this.drag.id)!;
        this.state.moveNode(this.drag.id, view.root.x, view.root.y);
        if (this.dragMulti) {
          for (const m of this.dragMulti) {
            if (m.id === this.drag.id) continue;
            const mv = this.nodeViews.get(m.id);
            if (mv) this.state.moveNode(m.id, mv.root.x, mv.root.y);
          }
        }
        this.drag = null;
        this.dragMulti = null;
        this.paintNode(view);
        return;
      }
      if (this.marquee) {
        // sweep: every node inside the shape joins the selection
        const v = this.state.view;
        const toWorldX = (sx: number) => (sx - v.x) / v.scale;
        const toWorldY = (sy: number) => (sy - v.y) / v.scale;
        let inside: (cx: number, cy: number) => boolean;
        if (this.marquee.mode === "rect") {
          const x1 = toWorldX(Math.min(this.marquee.sx, this.marquee.cx));
          const x2 = toWorldX(Math.max(this.marquee.sx, this.marquee.cx));
          const y1 = toWorldY(Math.min(this.marquee.sy, this.marquee.cy));
          const y2 = toWorldY(Math.max(this.marquee.sy, this.marquee.cy));
          inside = (cx, cy) => cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2;
        } else {
          // ray-cast point-in-polygon over the lasso polyline (screen space)
          const xs = this.marquee.points;
          inside = (cx, cy) => {
            const px = cx * v.scale + v.x;
            const py = cy * v.scale + v.y;
            let hit = false;
            for (let i = 0, j = xs.length - 2; i < xs.length; j = i, i += 2) {
              const xi = xs[i]!,
                yi = xs[i + 1]!,
                xj = xs[j]!,
                yj = xs[j + 1]!;
              if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
            }
            return hit;
          };
        }
        this.marquee = null;
        this.marqueeGfx.clear();
        for (const [id, view] of this.nodeViews) {
          const p = view.root.position;
          // a node joins when its center or any corner falls inside the shape
          const h = view.cardH;
          if (
            inside(p.x + NODE_W / 2, p.y + h / 2) ||
            inside(p.x, p.y) ||
            inside(p.x + NODE_W, p.y) ||
            inside(p.x, p.y + h) ||
            inside(p.x + NODE_W, p.y + h)
          )
            this.multi.add(id);
        }
        if (this.multi.size > 0) {
          this.state.select(null);
          this.applyNodeStates();
        }
        this.emitMulti();
        return;
      }
      if (this.pan) {
        this.pan = null;
        this.state.saveView();
      }
    };
    this.app.stage.on("pointerup", endGesture);
    this.app.stage.on("pointerupoutside", endGesture);
    this.app.stage.on("pointercancel", endGesture);
  }

  /** Sampled distance from a world point to each edge; nearest within r wins. */
  private pickEdge(w: P, r: number): string | null {
    let best: string | null = null;
    let bestDist = r;
    const edgeStyle = this.state.edgeStyle;
    for (const [id, view] of this.edgeViews) {
      if (edgeStyle === "orthogonal") {
        // For orthogonal edges, sample along the line segments
        const { a, b } = view.curve;
        const vertical = Math.abs(a.y - b.y) > Math.abs(a.x - b.x) * 2;
        const points: P[] = [];
        if (vertical) {
          const midY = (a.y + b.y) / 2;
          points.push(a, { x: a.x, y: midY }, { x: b.x, y: midY }, b);
        } else {
          const midX = (a.x + b.x) / 2;
          points.push(a, { x: midX, y: a.y }, { x: midX, y: b.y }, b);
        }
        // Sample along each segment
        for (let i = 0; i < points.length - 1; i++) {
          const p1 = points[i]!;
          const p2 = points[i + 1]!;
          for (let t = 0; t <= 1; t += 0.1) {
            const p = { x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t };
            const d = Math.hypot(p.x - w.x, p.y - w.y);
            if (d < bestDist) {
              bestDist = d;
              best = id;
            }
          }
        }
      } else {
        // Bezier: sample the curve
        for (let i = 0; i <= 24; i++) {
          const p = bezierAt(view.curve, i / 24);
          const d = Math.hypot(p.x - w.x, p.y - w.y);
          if (d < bestDist) {
            bestDist = d;
            best = id;
          }
        }
      }
    }
    return best;
  }

  /** Topmost node or edge under a world point (context menu / future tools). */
  hitTest(w: P): { kind: "element" | "relationship"; id: string } | null {
    for (const [id, view] of [...this.nodeViews].reverse()) {
      const p = view.root.position;
      if (w.x >= p.x - 3 && w.x <= p.x + view.cardW + 3 && w.y >= p.y - 3 && w.y <= p.y + view.cardH + 3) {
        return { kind: "element", id };
      }
    }
    const edge = this.pickEdge(w, 8 / this.state.view.scale);
    return edge ? { kind: "relationship", id: edge } : null;
  }

  // ------------------------------------------------------------- multi-select

  private emitMulti(): void {
    this.onMultiChange?.([...this.multi]);
  }

  clearMulti(): void {
    if (this.multi.size === 0) return;
    this.multi.clear();
    this.applyNodeStates();
    this.emitMulti();
  }

  /** True while a multi-selection exists (used to guard the Del key). */
  hasMulti(): boolean {
    return this.multi.size > 0;
  }

  /** Delete every node in the multi-selection; true when anything was removed. */
  deleteMulti(): boolean {
    if (this.multi.size === 0) return false;
    let removed = 0;
    for (const id of this.multi) {
      if (this.state.apply({ type: "removeElement", id })) removed++;
    }
    this.multi.clear();
    this.emitMulti();
    return removed > 0;
  }

  /** Select every node (Ctrl+A). */
  selectAll(): void {
    if (this.nodeViews.size === 0) return;
    for (const id of this.nodeViews.keys()) this.multi.add(id);
    const first = this.multi.values().next().value;
    if (first) this.state.select({ kind: "element", id: first });
    this.applyNodeStates();
    this.emitMulti();
  }

  /** Ids in the multi-selection (empty when none). */
  multiIds(): string[] {
    return [...this.multi];
  }

  /** True when a multi-selection or a single node selection exists. */
  hasSelection(): boolean {
    return this.multi.size > 0 || this.state.selection?.kind === "element";
  }

  /**
   * Move the selection by a world-space delta (arrow keys): the multi-selection
   * when present, otherwise the single selected node. True when something moved.
   */
  moveSelectionBy(dx: number, dy: number): boolean {
    const ids =
      this.multi.size > 0 ? [...this.multi] : this.state.selection?.kind === "element" ? [this.state.selection.id] : [];
    let moved = false;
    for (const id of ids) {
      const p = this.state.positions[id];
      if (!p) continue;
      this.state.moveNode(id, p.x + dx, p.y + dy);
      this.nodeViews.get(id)?.root.position.set(p.x + dx, p.y + dy);
      moved = true;
    }
    if (moved) this.drawEdges();
    return moved;
  }

  /** Select the next / previous node in insertion order (Tab / Shift+Tab). */
  cycleSelection(delta: 1 | -1): void {
    const ids = [...this.nodeViews.keys()];
    if (ids.length === 0) return;
    const cur = this.state.selection?.kind === "element" ? ids.indexOf(this.state.selection.id) : -1;
    const next = ids[(cur + delta + ids.length) % ids.length]!;
    if (this.multi.size > 0) this.clearMulti();
    this.state.select({ kind: "element", id: next });
    this.applyNodeStates();
  }

  zoomIn(): void {
    this.zoomBy(ZOOM_STEP);
  }
  zoomOut(): void {
    this.zoomBy(1 / ZOOM_STEP);
  }

  private drawMarquee(): void {
    const m = this.marquee;
    if (!m) return;
    this.marqueeGfx.clear();
    const fill = { color: this.T.ink, alpha: 0.05 };
    const stroke = { width: 1, color: this.T.ink, alpha: 0.45 };
    if (m.mode === "rect") {
      this.marqueeGfx
        .rect(Math.min(m.sx, m.cx), Math.min(m.sy, m.cy), Math.abs(m.cx - m.sx), Math.abs(m.cy - m.sy))
        .fill(fill)
        .stroke(stroke);
    } else {
      // freehand lasso: polyline through the recorded screen points, closed
      const pts = m.points;
      if (pts.length >= 4) {
        this.marqueeGfx.moveTo(pts[0]!, pts[1]!);
        for (let i = 2; i < pts.length; i += 2) this.marqueeGfx.lineTo(pts[i]!, pts[i + 1]!);
        this.marqueeGfx.closePath().fill(fill).stroke(stroke);
      }
    }
  }

  /**
   * Align all multi-selected nodes (world coords; card widths are uniform).
   * Modes: left / hcenter / right / top / vcenter / bottom.
   */
  alignMulti(mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom"): void {
    if (this.multi.size < 2) return;
    const items = [...this.multi]
      .map((id) => ({ id, p: this.state.positions[id] }))
      .filter((o): o is { id: string; p: { x: number; y: number } } => !!o.p);
    if (items.length < 2) return;
    const minX = Math.min(...items.map((o) => o.p.x));
    const maxX = Math.max(...items.map((o) => o.p.x + NODE_W));
    const minY = Math.min(...items.map((o) => o.p.y));
    const maxY = Math.max(...items.map((o) => o.p.y + NODE_H));
    for (const { id, p } of items) {
      let { x, y } = p;
      if (mode === "left") x = minX;
      else if (mode === "hcenter") x = (minX + maxX) / 2 - NODE_W / 2;
      else if (mode === "right") x = maxX - NODE_W;
      else if (mode === "top") y = minY;
      else if (mode === "vcenter") y = (minY + maxY) / 2 - NODE_H / 2;
      else if (mode === "bottom") y = maxY - NODE_H;
      this.state.moveNode(id, x, y);
      this.nodeViews.get(id)?.root.position.set(x, y);
    }
    this.drawEdges();
  }

  /** Even spacing between the outermost nodes along one axis. */
  distributeMulti(axis: "h" | "v"): void {
    if (this.multi.size < 3) return;
    const items = [...this.multi]
      .map((id) => ({ id, p: this.state.positions[id] }))
      .filter((o): o is { id: string; p: { x: number; y: number } } => !!o.p)
      .sort((a, b) => (axis === "h" ? a.p.x - b.p.x : a.p.y - b.p.y));
    if (items.length < 3) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const span = axis === "h" ? last.p.x - first.p.x : last.p.y - first.p.y;
    const step = span / (items.length - 1);
    items.forEach((o, i) => {
      const x = axis === "h" ? first.p.x + step * i : o.p.x;
      const y = axis === "v" ? first.p.y + step * i : o.p.y;
      this.state.moveNode(o.id, x, y);
      this.nodeViews.get(o.id)?.root.position.set(x, y);
    });
    this.drawEdges();
  }

  /** Re-read state and redraw everything (after model edits or model switch). */
  refresh() {
    if (this.state.needsFit) {
      this.state.needsFit = false;
      this.fit();
    }
    this.rebuild();
    this.applyTransform(this.state.view);
    this.syncCursor();
  }

  /**
   * "Elevated then dropped" entrance for a freshly added node: it starts
   * slightly enlarged and lifted (as if held above the canvas), then settles
   * into place. Purely visual; positions snap back on the last frame.
   */
  animateDrop(id: string) {
    const view = this.nodeViews.get(id);
    if (!view) return;
    const root = view.root;
    const target = { x: root.x, y: root.y };
    const h = view.cardH;
    const cx = target.x + NODE_W / 2;
    const cy = target.y + h / 2;
    const duration = 300;
    let elapsed = 0;
    const tick = (ticker: Ticker) => {
      // the node was rebuilt/removed mid-animation (model edit): stop cleanly
      if (this.nodeViews.get(id) !== view) {
        this.app.ticker.remove(tick);
        return;
      }
      elapsed += ticker.deltaMS;
      const p = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - p, 3); // easeOutCubic
      const s = 1.12 - 0.12 * ease;
      const lift = (1 - ease) * 12;
      root.scale.set(s);
      root.position.set(cx - (NODE_W * s) / 2, cy - (h * s) / 2 - lift);
      if (p >= 1) {
        root.scale.set(1);
        root.position.set(target.x, target.y);
        this.app.ticker.remove(tick);
      }
    };
    this.app.ticker.add(tick);
  }

  /** Rasterize the current canvas view to a WebP blob (PNG if unsupported). */
  async exportImage(opts: ExportImageOptions = {}): Promise<Blob> {
    const { format = "image/webp", scale = 1, cropToContent = true, transparent = false } = opts;
    const src = this.app.renderer.extract.canvas(this.app.stage) as HTMLCanvasElement;
    // content bounds in screen pixels (stage already carries the viewport transform)
    let sx = 0,
      sy = 0,
      sw = src.width,
      sh = src.height;
    if (cropToContent && this.nodeViews.size > 0) {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const [id, view] of this.nodeViews) {
        const p = this.state.positions[id] ?? { x: 0, y: 0 };
        const tl = view.root.toGlobal({ x: 0, y: 0 });
        minX = Math.min(minX, tl.x);
        minY = Math.min(minY, tl.y);
        maxX = Math.max(maxX, tl.x + NODE_W);
        maxY = Math.max(maxY, tl.y + view.cardH);
        void p;
      }
      const pad = 24;
      sx = Math.max(0, minX - pad);
      sy = Math.max(0, minY - pad);
      sw = Math.min(src.width - sx, maxX - minX + 2 * pad);
      sh = Math.min(src.height - sy, maxY - minY + 2 * pad);
    }
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(sw * scale));
    out.height = Math.max(1, Math.round(sh * scale));
    const ctx = out.getContext("2d")!;
    if (!transparent) {
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--canvas-bg").trim() || "#000000";
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
    return new Promise((resolve, reject) => {
      out.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("the browser refused the image export"))),
        format,
        0.92
      );
    });
  }

  /** Set by main.ts: handles the "webp" canvas control. */
  onExportImage: (() => void) | null = null;

  attachZoomControls(controls: HTMLElement) {
    const label = controls.querySelector("[data-cmd='label']")!;
    this.zoomLabel = label as unknown as { textContent: string };
    this.zoomLabel.textContent = `${Math.round(this.state.view.scale * 100)}%`;
    controls.addEventListener("click", (e) => {
      const cmd = (e.target as HTMLElement).dataset?.cmd;
      if (cmd === "zoom-in") this.zoomBy(ZOOM_STEP);
      else if (cmd === "zoom-out") this.zoomBy(1 / ZOOM_STEP);
      else if (cmd === "fit") this.fit();
      else if (cmd === "webp") this.onExportImage?.();
      else if (cmd === "grid") {
        this.toggleGrid();
        controls.querySelector("[data-cmd='grid']")?.classList.toggle("text-white", this.effectiveGridMode === "lines");
      }
    });
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
    this.resizeFrame = null;
    this.resizeSize = null;
    this.app.destroy(true, { children: true });
  }
}

// --- geometry helpers ---------------------------------------------------------

function anchor(self: P, other: P, _side: "in" | "out"): P {
  return anchorW(self, other, NODE_W, _side);
}

/** Anchor on the node border, using the node's actual card width. */
function anchorW(self: P, other: P, w: number, _side: "in" | "out"): P {
  const cy = self.y + NODE_H / 2;
  if (other.x >= self.x + w) return { x: self.x + w, y: cy };
  if (other.x + w <= self.x) return { x: self.x, y: cy };
  return other.y > self.y ? { x: self.x + w / 2, y: self.y + NODE_H } : { x: self.x + w / 2, y: self.y };
}

/** Anchor on the node border facing an arbitrary point (e.g. the cursor). */
function anchorToward(self: P, p: P): P {
  const cx = self.x + NODE_W / 2;
  const cy = self.y + NODE_H / 2;
  if (Math.abs(p.x - cx) > Math.abs(p.y - cy) * 2) {
    return p.x >= cx ? { x: self.x + NODE_W, y: cy } : { x: self.x, y: cy };
  }
  return p.y > cy ? { x: cx, y: self.y + NODE_H } : { x: cx, y: self.y };
}

function bezierAt(c: Curve, t: number): P {
  const u = 1 - t;
  return {
    x: u * u * u * c.a.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t * t * t * c.b.x,
    y: u * u * u * c.a.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t * t * t * c.b.y,
  };
}

/** Straight dashed line, sampled into segments (pixi has no stroke dash). */
function dashLine(g: Graphics, a: P, b: P, color: number, alpha: number) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const dash = 6,
    gap = 5;
  const ux = (b.x - a.x) / (len || 1),
    uy = (b.y - a.y) / (len || 1);
  let d = 0;
  while (d < len) {
    const e = Math.min(d + dash, len);
    g.moveTo(a.x + ux * d, a.y + uy * d).lineTo(a.x + ux * e, a.y + uy * e);
    d = e + gap;
  }
  g.stroke({ width: 1.5, color, alpha });
}

/** Draw an endpoint marker (arrowhead, diamond, circle, triangle) at a point. */
function drawEndpoint(g: Graphics, p: P, angle: number, endpoint: EdgeEndpoint, color: number, alpha: number): void {
  if (endpoint === "none") return;
  const L = 9;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  switch (endpoint) {
    case "arrow": {
      // Classic V-shaped arrowhead
      g.moveTo(p.x, p.y)
        .lineTo(p.x - L * Math.cos(angle - 0.42), p.y - L * Math.sin(angle - 0.42))
        .lineTo(p.x - L * Math.cos(angle + 0.42), p.y - L * Math.sin(angle + 0.42))
        .closePath()
        .fill({ color, alpha });
      break;
    }
    case "triangle": {
      // Filled triangle arrowhead
      const size = L * 0.8;
      g.moveTo(p.x, p.y)
        .lineTo(p.x - size * cos - size * 0.5 * sin, p.y - size * sin + size * 0.5 * cos)
        .lineTo(p.x - size * cos + size * 0.5 * sin, p.y - size * sin - size * 0.5 * cos)
        .closePath()
        .fill({ color, alpha });
      break;
    }
    case "diamond": {
      // UML aggregation diamond
      const size = L * 0.7;
      const perpX = -sin,
        perpY = cos;
      g.moveTo(p.x, p.y)
        .lineTo(p.x - size * cos + size * 0.6 * perpX, p.y - size * sin + size * 0.6 * perpY)
        .lineTo(p.x - size * 1.4 * cos, p.y - size * 1.4 * sin)
        .lineTo(p.x - size * cos - size * 0.6 * perpX, p.y - size * sin - size * 0.6 * perpY)
        .closePath()
        .fill({ color, alpha });
      break;
    }
    case "circle": {
      // UML composition circle (filled)
      const r = L * 0.35;
      const cx = p.x - r * cos * 1.5;
      const cy = p.y - r * sin * 1.5;
      g.circle(cx, cy, r).fill({ color, alpha });
      break;
    }
  }
}
