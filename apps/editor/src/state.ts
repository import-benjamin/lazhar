import {
  MetamodelDocSchema,
  compileMetamodel,
  toSnapshot,
  ModelSession,
  type CompiledMetamodel,
  type Diagnostic,
  type ModelDoc,
  type ModelOp,
  type Ref,
} from "@repo/core";
import type { StorageBackend } from "@repo/store";
import { layeredLayout } from "./layout";
import type {
  CanvasFactory,
  CanvasPlugin,
  EditorPluginEntry,
  ExporterPlugin,
  LayoutPlugin,
  MetamodelRef,
  StoragePluginEntry,
  StepPlugin,
  SyncPluginEntry,
} from "./plugins";

export interface LoadedMetamodel {
  key: string; // manifest-contribution key, e.g. "sysml-lite"
  pluginId: string;
  docId: string; // metamodel doc id; models reference this
  label: string;
  compiled: CompiledMetamodel;
}

export interface Selection {
  kind: "element" | "relationship";
  id: string;
}

// --- view (canvas) geometry: separate from the model, like ViewDoc in core ---

export const NODE_W = 180;
export const NODE_H = 54;

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

/** Edge rendering style for relationships. */
export type EdgeStyle = "bezier" | "orthogonal";

/** Edge endpoint (arrowhead) styles. */
export type EdgeEndpoint = "none" | "arrow" | "diamond" | "circle" | "triangle";

/** Element visual style options. */
export interface ElementStyle {
  /** Fill color as hex number (e.g. 0xffffff). */
  fill?: number;
  /** Border color as hex number. */
  border?: number;
  /** Border width in pixels. */
  borderWidth?: number;
  /** Corner radius in pixels. */
  cornerRadius?: number;
}

type Listener = () => void;

/**
 * Editor state: installed metamodels, the active ModelSession, undo/redo
 * stacks (built from exact inverse ops), selection and connect-mode.
 */
/** Canvas tools: move/select, connect, erase, and the two marquee selectors. */
export type EditorTool = "move" | "connect" | "erase" | "square" | "lasso";

export class EditorState {
  metamodels = new Map<string, LoadedMetamodel>();
  /** Plugin ids whose bundled manifest loaded successfully. */
  loadedPluginIds = new Set<string>();
  active: LoadedMetamodel | null = null;
  session: ModelSession | null = null;
  diagnostics: Diagnostic[] = [];
  selection: Selection | null = null;
  /** Relationship type id being connected, or null. */
  connectType: string | null = null;
  connectSource: string | null = null;
  /** Last used relationship type (for the Connect tool / C shortcut). */
  lastConnectType: string | null = null;
  undoStack: ModelOp[] = [];
  redoStack: ModelOp[] = [];
  /** Human-readable failures from plugin/metamodel loading, shown in the rail. */
  loadErrors: string[] = [];

  /** Active canvas tool. Esc always returns to "move". */
  tool: EditorTool = "move";

  /** Edge rendering style (bezier curves or sharp/orthogonal lines). */
  edgeStyle: EdgeStyle = "bezier";

  /** Edge endpoint styles (source and target arrowheads). */
  sourceEndpoint: EdgeEndpoint = "none";
  targetEndpoint: EdgeEndpoint = "arrow";

  /** Default element style. */
  elementStyle: ElementStyle = {};

  /**
   * Bumped on every mutation of the model contents (add/remove/connect/
   * rename/property/undo/redo/newModel). Selection changes do NOT bump it:
   * the canvas uses this to know when its DOM must be rebuilt, so gestures
   * (drag, pan, connect) are never interrupted by a re-render.
   */
  revision = 0;

  /** UI hook set by main.ts: non-blocking notifications (toasts). */
  onToast: ((msg: string, kind: "info" | "success" | "warning" | "error") => void) | null = null;

  // --- canvas view state (per model; persisted to localStorage) -------------
  view: Viewport = { x: 0, y: 0, scale: 1 };
  positions: Record<string, { x: number; y: number }> = {};
  /** Canvas asks for a fit-to-content on next construction. */
  needsFit = true;

  private viewKey(): string | null {
    return this.active ? `lazhar:view:${this.active.docId}` : null;
  }

  private loadStoredView(): { positions: Record<string, { x: number; y: number }>; view: Viewport } | null {
    try {
      const key = this.viewKey();
      const raw = key ? localStorage.getItem(key) : null;
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.positions && parsed.view) return parsed;
    } catch {
      /* corrupted storage is not fatal */
    }
    return null;
  }

  saveView(): void {
    try {
      const key = this.viewKey();
      if (key) localStorage.setItem(key, JSON.stringify({ positions: this.positions, view: this.view }));
    } catch {
      /* storage full or unavailable: view state is not critical */
    }
  }

  /** Compute deterministic, non-overlapping positions for the current model. */
  computeLayout(): Record<string, { x: number; y: number }> {
    if (!this.session) return {};
    const doc = this.session.toDocument();
    return layeredLayout(
      doc.elements.map((element) => ({ id: element.id, width: NODE_W, height: NODE_H })),
      doc.relationships.map((relationship) => ({
        id: relationship.id,
        source: relationship.source,
        target: relationship.target,
      }))
    );
  }

  /** Set the edge rendering style and persist it. */
  setEdgeStyle(style: EdgeStyle): void {
    this.edgeStyle = style;
    try {
      localStorage.setItem("lazhar:edge-style", style);
    } catch {
      /* non-critical */
    }
    this.emit();
  }

  /** Load the persisted edge style (call once at startup). */
  loadEdgeStyle(): void {
    try {
      const stored = localStorage.getItem("lazhar:edge-style");
      if (stored === "bezier" || stored === "orthogonal") this.edgeStyle = stored;
    } catch {
      /* default bezier */
    }
  }

  /** Set edge endpoint styles and persist them. */
  setEndpoints(source: EdgeEndpoint, target: EdgeEndpoint): void {
    this.sourceEndpoint = source;
    this.targetEndpoint = target;
    try {
      localStorage.setItem("lazhar:source-endpoint", source);
      localStorage.setItem("lazhar:target-endpoint", target);
    } catch {
      /* non-critical */
    }
    this.emit();
  }

  /** Load persisted endpoint styles (call once at startup). */
  loadEndpoints(): void {
    try {
      const src = localStorage.getItem("lazhar:source-endpoint");
      const tgt = localStorage.getItem("lazhar:target-endpoint");
      const endpoints: EdgeEndpoint[] = ["none", "arrow", "diamond", "circle", "triangle"];
      if (src && endpoints.includes(src as EdgeEndpoint)) this.sourceEndpoint = src as EdgeEndpoint;
      if (tgt && endpoints.includes(tgt as EdgeEndpoint)) this.targetEndpoint = tgt as EdgeEndpoint;
    } catch {
      /* defaults */
    }
  }

  /** Set the default element style and persist it. */
  setElementStyle(style: ElementStyle): void {
    this.elementStyle = { ...this.elementStyle, ...style };
    try {
      localStorage.setItem("lazhar:element-style", JSON.stringify(this.elementStyle));
    } catch {
      /* non-critical */
    }
    this.emit();
  }

  /** Load persisted element style (call once at startup). */
  loadElementStyle(): void {
    try {
      const stored = localStorage.getItem("lazhar:element-style");
      if (stored) this.elementStyle = JSON.parse(stored);
    } catch {
      /* default */
    }
  }

  /** Apply auto layout to all elements in the current model. */
  applyAutoLayout(positions: Record<string, { x: number; y: number }>): void {
    if (!this.session) return;
    for (const [id, pos] of Object.entries(positions)) {
      if (this.session.element(id)) {
        this.positions[id] = pos;
      }
    }
    this.saveView();
    this.revision++;
    this.emit();
  }

  /** Position for an element that has none yet (undo of a remove, fresh add). */
  ensurePosition(id: string): { x: number; y: number } {
    if (!this.positions[id]) {
      if (this.pendingPosition) {
        this.positions[id] = this.pendingPosition;
        this.pendingPosition = null;
      } else {
        const n = Object.keys(this.positions).length;
        this.positions[id] = { x: 120 + (n % 5) * (NODE_W + 40), y: 120 + Math.floor(n / 5) * (NODE_H + 40) };
      }
      this.saveView();
    }
    return this.positions[id]!;
  }

  /** One-shot placement hint (e.g. viewport center) for the next added element. */
  pendingPosition: { x: number; y: number } | null = null;

  moveNodeSilent(id: string, pos: { x: number; y: number }): void {
    this.positions[id] = pos; // live drag preview; committed via moveNode
  }

  moveNode(id: string, x: number, y: number): void {
    this.positions[id] = { x, y };
    this.saveView();
  }
  private listeners = new Set<Listener>();

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  emit() {
    for (const l of this.listeners) l();
  }

  // --- plugin registries ------------------------------------------------------

  /** Lazy metamodel index: name + url only, compiled on selection. */
  availableMetamodels: MetamodelRef[] = [];
  /** Storage backends (builtin + `contributes.storage` plugins). */
  storageBackends = new Map<string, StorageBackend>();
  storageEntries = new Map<string, StoragePluginEntry>();
  /** Active storage backend; defaults to the first registered (OPFS). */
  storage: StorageBackend | null = null;
  /** Canvas (visual editor) plugins; active one renders the model. */
  canvasPlugins = new Map<string, CanvasPlugin>();
  activeCanvasId = "pixi";
  /** Active center view: "canvas" (a canvas plugin) or an editor plugin id (e.g. "json"). */
  activeViewId = "canvas";
  /** Editor (non-canvas) view plugins contributed via `contributes.editors`. */
  editorPlugins = new Map<string, EditorPluginEntry>();
  /** Host-side factory for native canvas kinds, set by registerBuiltins. */
  nativeCanvasFactory: CanvasFactory | null = null;
  /** Sync plugins (external model sources); first mcp-ws entry sets the default bridge URL. */
  syncPlugins = new Map<string, SyncPluginEntry>();
  defaultBridgeUrl = "ws://127.0.0.1:9977";
  /** Exporter plugins; canvas-bound ones require an active canvas plugin. */
  exporters = new Map<string, ExporterPlugin>();
  /** Layout plugins (auto-layout algorithms contributed by plugins). */
  layoutPlugins = new Map<string, LayoutPlugin>();
  /** Workflow step plugins contributed by plugin manifests (key: qualified id). */
  stepPlugins = new Map<string, StepPlugin>();

  registerLayoutPlugin(p: LayoutPlugin): void {
    this.layoutPlugins.set(p.id, p);
  }

  registerStepPlugin(p: StepPlugin): void {
    this.stepPlugins.set(p.stepId, p);
  }

  registerSyncPlugin(p: SyncPluginEntry): void {
    this.syncPlugins.set(p.id, p);
    if (p.kind === "mcp-ws" && p.url && this.defaultBridgeUrl === "ws://127.0.0.1:9977") this.defaultBridgeUrl = p.url;
  }

  registerExporter(p: ExporterPlugin): void {
    this.exporters.set(p.id, p);
  }

  registerStorageBackend(b: StorageBackend): void {
    this.storageBackends.set(b.id, b);
    if (!this.storage) this.storage = b;
  }

  setStorageBackend(id: string): boolean {
    const b = this.storageBackends.get(id);
    if (!b) return false;
    this.storage = b;
    try {
      localStorage.setItem("lazhar:storage", id);
    } catch {
      /* non-critical */
    }
    this.emit();
    return true;
  }

  registerCanvasPlugin(p: CanvasPlugin): void {
    this.canvasPlugins.set(p.id, p);
  }

  registerEditorPlugin(p: EditorPluginEntry): void {
    this.editorPlugins.set(p.id, p);
  }

  // --- metamodels -----------------------------------------------------------

  async loadFromManifest(json: unknown, baseUrl: string): Promise<{ ok: boolean; errors: string[] }> {
    const m = json as { id?: string; name?: string; contributes?: { metamodels?: { id: string; file: string }[] } };
    const errors: string[] = [];
    for (const mm of m.contributes?.metamodels ?? []) {
      // baseUrl is an origin-relative path like "/plugins/sysml-lite/"; manifest
      // files are declared "./metamodels/x.json" — plain path join (new URL
      // would throw: a relative string is not a valid URL base).
      const url = baseUrl.endsWith("/")
        ? baseUrl + mm.file.replace(/^\.\//, "")
        : `${baseUrl}/${mm.file.replace(/^\.\//, "")}`;
      try {
        const raw = await (await fetch(url)).json();
        const parsed = MetamodelDocSchema.safeParse(raw);
        if (!parsed.success) {
          errors.push(`${url}: schema — ${parsed.error.issues[0]?.message}`);
          continue;
        }
        const compiled = compileMetamodel(parsed.data);
        if (!compiled.ok) {
          errors.push(`${url}: ${compiled.diagnostics[0]?.message}`);
          continue;
        }
        this.metamodels.set(mm.id, {
          key: mm.id,
          pluginId: m.id ?? "?",
          docId: parsed.data.id,
          label: parsed.data.name,
          compiled: compiled.value,
        });
      } catch (e) {
        errors.push(`${url}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (m.id && errors.length === 0) this.loadedPluginIds.add(m.id);
    this.loadErrors.push(...errors);
    this.emit();
    return { ok: errors.length === 0, errors };
  }

  /** Load metamodel JSON + manifest from local files (agnostic loading, no server needed). */
  async loadFromFiles(files: File[]): Promise<{ ok: boolean; errors: string[] }> {
    const errors: string[] = [];
    const byName = new Map(files.map((f) => [f.name, f] as const));
    for (const f of files) {
      if (f.name !== "manifest.json") continue;
      let manifest: unknown;
      try {
        manifest = JSON.parse(await f.text());
      } catch (e) {
        errors.push(`manifest.json: ${e}`);
        continue;
      }
      const m = manifest as { id?: string; contributes?: { metamodels?: { id: string; file: string }[] } };
      for (const mm of m.contributes?.metamodels ?? []) {
        const base = mm.file.replace(/^\.\//, "").split("/").pop()!;
        const file = byName.get(base);
        if (!file) {
          errors.push(`${mm.file}: not among the picked files`);
          continue;
        }
        try {
          const raw = JSON.parse(await file.text());
          const parsed = MetamodelDocSchema.safeParse(raw);
          if (!parsed.success) {
            errors.push(`${base}: ${parsed.error.issues[0]?.message}`);
            continue;
          }
          const compiled = compileMetamodel(parsed.data);
          if (!compiled.ok) {
            errors.push(`${base}: ${compiled.diagnostics[0]?.message}`);
            continue;
          }
          this.metamodels.set(mm.id, {
            key: mm.id,
            pluginId: (manifest as { id?: string }).id ?? "?",
            docId: parsed.data.id,
            label: parsed.data.name,
            compiled: compiled.value,
          });
        } catch (e) {
          errors.push(`${base}: ${e}`);
        }
      }
      if (m.id && errors.length === 0) this.loadedPluginIds.add(m.id);
    }
    this.loadErrors.push(...errors);
    this.emit();
    return { ok: errors.length === 0, errors };
  }

  /** Unload a plugin and remove the metamodels it contributed. */
  unloadPlugin(pluginId: string): void {
    for (const [key, metamodel] of this.metamodels) {
      if (metamodel.pluginId === pluginId) this.metamodels.delete(key);
    }
    this.loadedPluginIds.delete(pluginId);
    if (this.active?.pluginId === pluginId) {
      this.active = null;
      this.session = null;
      this.selection = null;
      this.connectType = null;
      this.connectSource = null;
      this.diagnostics = [];
      this.undoStack = [];
      this.redoStack = [];
      this.positions = {};
      this.revision++;
    }
    this.emit();
  }

  // --- models ---------------------------------------------------------------

  newModel(key: string): void {
    const mm = this.metamodels.get(key);
    if (!mm) return;
    this.active = mm;
    this.session = new ModelSession({ metamodel: mm.compiled });
    this.session.subscribe((_changes, diags) => {
      this.diagnostics = diags;
    });
    this.undoStack = [];
    this.redoStack = [];
    this.selection = null;
    this.cancelConnect();
    this.diagnostics = this.session.validate();
    // view: restore the stored arrangement for this metamodel, else lay out
    const stored = this.loadStoredView();
    this.positions = stored?.positions ?? this.computeLayout();
    this.view = stored?.view ?? { x: 0, y: 0, scale: 1 };
    this.needsFit = !stored;
    this.tool = "move";
    this.revision++;
    this.emit();
  }

  /**
   * Open a model from a stored document (project entry), replaying its
   * elements/relationships in diagnose mode (no history, no conformance
   * vetoes — the doc was validated when it was saved). Falls back to the
   * per-metamodel localStorage view when no view is supplied.
   */
  openModel(
    key: string,
    doc?: ModelDoc,
    view?: { positions: Record<string, { x: number; y: number }>; viewport: Viewport }
  ): boolean {
    const mm = this.metamodels.get(key);
    if (!mm) return false;
    this.active = mm;
    this.session = new ModelSession({ metamodel: mm.compiled });
    this.session.subscribe((_changes, diags) => {
      this.diagnostics = diags;
    });
    this.undoStack = [];
    this.redoStack = [];
    this.selection = null;
    this.connectType = null;
    this.connectSource = null;
    this.pendingPosition = null;
    this.tool = "move";

    if (doc) {
      for (const e of doc.elements) {
        this.session.apply({ type: "addElement", id: e.id, typeId: e.typeId, name: e.name }, "diagnose");
        for (const [pid, v] of Object.entries(e.properties)) {
          if (v !== undefined)
            this.session.apply({ type: "setProperty", elementId: e.id, propertyId: pid, value: v }, "diagnose");
        }
      }
      for (const r of doc.relationships) {
        this.session.apply(
          {
            type: "connect",
            id: r.id,
            typeId: r.typeId,
            source: r.source,
            target: r.target,
            properties: r.properties,
          },
          "diagnose"
        );
      }
    }

    this.diagnostics = this.session.validate();
    const stored = this.loadStoredView();
    this.positions = view?.positions ?? stored?.positions ?? this.computeLayout();
    this.view = view?.viewport ?? stored?.view ?? { x: 0, y: 0, scale: 1 };
    this.needsFit = !view && !stored;
    this.revision++;
    this.emit();
    return true;
  }

  /** Switch tool; anything but "connect" also cancels a pending connection. */
  setTool(tool: EditorTool): void {
    if (this.tool === tool) return;
    this.tool = tool;
    this.connectType = null;
    this.connectSource = null;
    this.emit();
  }

  /** Escape: abort whatever transient mode is active, back to move. */
  escape(): void {
    this.tool = "move";
    this.cancelConnect();
  }

  private hasMissingRequired(elementId: string): boolean {
    const session = this.session;
    const element = session?.element(elementId);
    const type = element ? this.active?.compiled.typeOf(element.typeId) : undefined;
    if (!session || !element || !type) return false;
    return [...type.properties.values()].some(
      (def) => def.required && session.propertyOf(elementId, def.id) === undefined
    );
  }

  private modeFor(op: ModelOp): "conform" | "diagnose" {
    // Incomplete elements must remain editable: conform mode would otherwise
    // reject the insertion and every subsequent required-property edit.
    if (op.type === "addElement") {
      const type = this.active?.compiled.typeOf(op.typeId);
      return type && [...type.properties.values()].some((def) => def.required) ? "diagnose" : "conform";
    }
    if (op.type === "setProperty") return this.hasMissingRequired(op.elementId) ? "diagnose" : "conform";
    if (op.type === "renameElement" || op.type === "removeElement")
      return this.hasMissingRequired(op.id) ? "diagnose" : "conform";
    if (op.type === "connect") {
      if (!this.hasMissingRequired(op.source) && !this.hasMissingRequired(op.target)) return "conform";
      const session = this.session;
      const source = session?.element(op.source);
      const target = session?.element(op.target);
      const compiled = this.active?.compiled;
      const sourceType = source ? compiled?.typeOf(source.typeId) : undefined;
      const targetType = target ? compiled?.typeOf(target.typeId) : undefined;
      const relationshipType = compiled?.relOf(op.typeId);
      if (!compiled || !sourceType || !targetType || !relationshipType) return "conform";
      return compiled.allows(sourceType.idx, relationshipType.idx, targetType.idx) ? "diagnose" : "conform";
    }
    if (op.type === "disconnect") {
      const relationship = this.session?.relationship(op.id);
      return relationship &&
        (this.hasMissingRequired(relationship.source) || this.hasMissingRequired(relationship.target))
        ? "diagnose"
        : "conform";
    }
    return "conform";
  }

  apply(op: ModelOp, mode?: "conform" | "diagnose"): boolean {
    if (!this.session) return false;
    const selectedMode = mode ?? this.modeFor(op);
    let r = this.session.apply(op, selectedMode);
    if (!r.ok && selectedMode === "conform") {
      // Lenient editing: conform rejection falls back to diagnose, so
      // incomplete elements and invalid connections stay in the model and
      // surface as diagnostics (canvas highlights + diagnostics panel)
      // instead of being silently refused.
      r = this.session.apply(op, "diagnose");
      if (r.ok) {
        // the session listener already refreshed this.diagnostics via validate()
        const msg = this.diagnostics.find((d) => d.severity === "error")?.message;
        if (msg) this.onToast?.(`${msg} — kept as open issue`, "warning");
        if (r.inverse) {
          this.undoStack.push(r.inverse);
          this.redoStack = [];
        }
        this.revision++;
        this.emit();
        return true;
      }
    }
    if (!r.ok) {
      // hard integrity failure (unknown id, duplicate id, ...): refuse
      this.diagnostics = r.diagnostics;
      const msg = r.diagnostics.find((d) => d.severity === "error")?.message;
      if (msg) this.onToast?.(msg, "error");
      this.emit();
      return false;
    }
    if (r.inverse) {
      this.undoStack.push(r.inverse);
      this.redoStack = [];
    }
    if (
      op.type === "addElement" &&
      selectedMode === "diagnose" &&
      this.session.validate().some((d) => d.severity === "error")
    ) {
      this.onToast?.("Element added — complete required properties in the inspector", "warning");
    }
    this.revision++;
    this.emit();
    return true;
  }

  undo(): void {
    if (!this.session || this.undoStack.length === 0) return;
    const op = this.undoStack.pop()!;
    const r = this.session.apply(op, "diagnose"); // inverses restore the exact prior state
    if (r.inverse) this.redoStack.push(r.inverse);
    this.revision++;
    this.emit();
  }

  redo(): void {
    if (!this.session || this.redoStack.length === 0) return;
    const op = this.redoStack.pop()!;
    const r = this.session.apply(op, this.modeFor(op));
    if (r.inverse) this.undoStack.push(r.inverse);
    this.revision++;
    this.emit();
  }

  // --- connect mode -----------------------------------------------------------

  startConnect(relTypeId: string): void {
    this.connectType = relTypeId;
    this.connectSource = null;
    this.tool = "connect";
    this.lastConnectType = relTypeId;
    this.emit();
  }
  cancelConnect(): void {
    this.connectType = null;
    this.connectSource = null;
    this.emit();
  }
  /** Returns true when a connection was completed. */
  clickElementForConnect(elementId: string): boolean {
    if (!this.session || !this.connectType) return false;
    if (!this.connectSource) {
      this.connectSource = elementId;
      this.emit();
      return false;
    }
    const n = this.session.relationshipCount;
    let i = 1;
    while (this.session.relationship(`rel-${n + i}`) || this.session.element(`rel-${n + i}`)) i++;
    const chosen = this.connectType;
    const ok = this.apply({
      type: "connect",
      id: `rel-${n + i}`,
      typeId: chosen,
      source: this.connectSource,
      target: elementId,
    });
    this.connectSource = null;
    if (ok) {
      // stay in connect mode with the same type, so chains are quick;
      // Esc (or the Move tool) ends the session.
      this.connectType = chosen;
      this.emit();
    } else {
      this.connectType = null;
      this.emit();
    }
    return ok;
  }

  select(sel: Selection | null): void {
    this.selection = sel;
    this.emit();
  }

  errors(): Diagnostic[] {
    return this.diagnostics.filter((d) => d.severity === "error");
  }
  warnings(): Diagnostic[] {
    return this.diagnostics.filter((d) => d.severity === "warning");
  }

  snapshot() {
    return this.active ? toSnapshot(this.active.compiled) : null;
  }

  /** Next free element id like "e1", "e2", ... */
  nextElementId(): string {
    if (!this.session) return "e1";
    let i = 1;
    while (this.session.element(`e${i}`)) i++;
    return `e${i}`;
  }

  subjectLabel(ref: Ref): string {
    if (!this.session) return ref.id;
    if (ref.kind === "element") return this.session.element(ref.id)?.name ?? ref.id;
    const r = this.session.relationship(ref.id);
    return r
      ? `${this.session.element(r.source)?.name ?? r.source} → ${this.session.element(r.target)?.name ?? r.target}`
      : ref.id;
  }
}
