import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/source-code-pro";
import "./style.css";

import { toSnapshot, type ModelDoc, type ModelOp } from "@repo/core";
import { THEME_OPTIONS, applyDocumentTheme, normalizeTheme, type Theme } from "@repo/ui";
import {
  compileWorkflow,
  runWorkflow,
  WorkflowDocSchema,
  createBuiltinSteps,
  chainResolvers,
  resolverFromDefs,
} from "@repo/workflow";
import { flush } from "solid-js";
import { EditorState, type Selection, type EdgeEndpoint } from "./state";
import { markdownSpecStep } from "./exporter";
import { autoLayoutStep } from "./layout";
import { validateDoc } from "./validate";
import type { ModelCanvas } from "./gcanvas"; // type-only: pixi.js is lazy-loaded
import { refreshIcons, catIcon } from "./icons";

/** Icon for a metamodel element type: its declared lucide icon, else category fallback. */
function typeIcon(t: { icon?: string; categoryId: string } | undefined): string {
  return t?.icon ?? catIcon(t?.categoryId ?? "");
}
import { startLiveBridge } from "./live";
import {
  displayProjectSource,
  isMcpProjectSource,
  localFileSource,
  mcpProjectSource,
  storageProjectOutput,
  storageProjectSource,
  type ProjectSource,
} from "./project-source";
import { modelSync, type CatalogProject } from "@repo/sync";
import {
  fetchMetamodelIndex,
  findRefForDocId,
  loadMetamodelByRef,
  loadPluginContributions,
  registerBuiltins,
  storageBackendId,
  type StoragePluginEntry,
} from "./plugins";
import { getAuth, openAddEndpointDialog, openAuthDialog, saveAuth } from "./storage-auth";
import { confirmDelete } from "./confirm";
import { httpBackend, opfsBackend, type StorageBackend } from "@repo/store";
import { renderMarkdown } from "./md";
import { initSplitters, paneCollapsed, togglePane } from "./splits";
import { mountToasts, toast, mountNotificationCenter, toggleNotificationCenter, unreadCount } from "./toasts";
import { initElementPicker } from "./element-picker";
import { h, esc } from "./dom";
import { mountDiagnostics, setDiagnostics } from "./panels/diagnostics";
import { mountInspector, syncInspector } from "./panels/inspector";
import { mountRailPane, type RailTab } from "./panels/rail";
import { mountEditorChrome, syncToolbar, type ToolbarCtx } from "./panels/toolbar";
import { closeWorkflowView, openWorkflowView } from "./workflow-view";
import {
  createProjectDoc,
  newModelEntry,
  touchProject,
  exportProject,
  exportFilename,
  importProject,
  type ProjectDoc,
  type ProjectModelEntry,
  type ProjectStore,
} from "@repo/store";
import { NODE_W, NODE_H } from "./state";

const state = new EditorState();
state.onToast = toast;
state.loadEdgeStyle();
state.loadEndpoints();
state.loadElementStyle();

// Apply the persisted theme before anything renders (canvas reads it at init).
try {
  applyDocumentTheme(normalizeTheme(localStorage.getItem("lazhar:theme") ?? document.documentElement.dataset.theme));
} catch {
  applyDocumentTheme("dark");
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const rail = $("#rail");
const center = $("#center");
const inspector = $("#inspector");
const diagnosticsEl = $("#diagnostics");
const diagCount = $("#diag-count");
const statusEl = $("#status");

let lastSpec: string | null = null;
let hintDismissed = false;
let modelName = "Untitled model";

// ---------------------------------------------------------------- project store

/**
 * The project is the unit of persistence: several models (each against a
 * metamodel) plus their view state, autosaved to OPFS, exportable as a single
 * `.lazhar.json`. Project-less usage keeps working (localStorage views).
 */
let project: ProjectDoc | null = null;
let projectSource: ProjectSource | null = null;
let projectOutput: ProjectSource | null = null;
let pendingMcpOutput: { projectId: string; output: ProjectSource } | null = null;
let projectStore: ProjectStore | null = null;
let activeModelEntryId: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

async function ensureStore(): Promise<ProjectStore> {
  if (!projectStore) projectStore = state.storage ?? opfsBackend();
  return projectStore;
}

function scheduleSave() {
  if (!project) return;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveNow();
  }, 600);
}

async function saveNow(): Promise<boolean> {
  const doc = project;
  const output = projectOutput;
  if (!doc) return false;
  captureCurrent();
  if (output && output.kind !== "storage") return true;
  try {
    const store = output ? state.storageBackends.get(output.id) : await ensureStore();
    if (!store) throw new Error(`Output backend “${output?.id ?? "unknown"}” is not registered`);
    await store.save(doc);
    void refreshKnownProjects();
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    toast(`Autosave failed: ${msg}`, "error");
    const backend = output ? state.storageBackends.get(output.id) : state.storage;
    if (/\b(401|403)\b/.test(msg) && backend) void maybePromptHttpAuth(backend);
    return false;
  }
}

/** Cached project list for the breadcrumb project dropdown. */
let knownProjectsCache: { id: string; name: string; updatedAt: string }[] = [];

// --- source selection (first breadcrumb segment) ---------------------------

/** Resolved base URL of an http storage entry (?storage-base= override wins for manifest entries). */
function storageBaseOf(e: { kind: string; baseUrl?: string; source?: string }): string | undefined {
  if (e.source === "user-endpoint") return e.baseUrl?.replace(/\/+$/, "");
  const paramBase = new URLSearchParams(location.search).get("storage-base");
  return (paramBase ?? e.baseUrl ?? "").replace(/\/+$/, "");
}

function storageBackendForEntry(e: StoragePluginEntry): StorageBackend | undefined {
  const id = storageBackendId(e, new URLSearchParams(location.search).get("storage-base"));
  const backends = [...state.storageBackends.values()];
  return backends.find((b) => b.id === id) ?? backends.find((b) => b.name === e.name);
}

function isActiveStorageEntry(e: StoragePluginEntry): boolean {
  return state.storage ? storageBackendForEntry(e)?.id === state.storage.id : false;
}

function currentStorageSource(): ProjectSource | null {
  const entry = [...state.storageEntries.values()].find((e) => isActiveStorageEntry(e));
  return entry ? storageProjectSource(entry, storageBaseOf(entry)) : null;
}

function storageOutputForBackend(backend: StorageBackend): ProjectSource {
  const entry = [...state.storageEntries.values()].find((e) => storageBackendForEntry(e)?.id === backend.id);
  return storageProjectOutput(backend, entry, entry ? storageBaseOf(entry) : undefined);
}

function currentStorageOutput(): ProjectSource | null {
  return state.storage ? storageOutputForBackend(state.storage) : null;
}

function mcpSourceFor(entry: { id: string; url?: string } | undefined): ProjectSource {
  return mcpProjectSource(entry?.id ?? "mcp-bridge", entry?.url || state.defaultBridgeUrl);
}

function currentMcpSource(): ProjectSource {
  return mcpSourceFor([...state.syncPlugins.values()][0]);
}

function activeSourceOf(): ProjectSource | null {
  const status = bridgeHandle?.status() ?? "off";
  const source = status !== "off" ? currentMcpSource() : currentStorageSource();
  return source ? displayProjectSource(source, status) : null;
}

function projectSourceOf(): ProjectSource | null {
  return projectSource ? displayProjectSource(projectSource, bridgeHandle?.status() ?? "off") : null;
}

function projectOutputOf(): ProjectSource | null {
  if (!project) return null;
  const output = pendingMcpOutput?.projectId === project.id ? pendingMcpOutput.output : projectOutput;
  return output ? displayProjectSource(output, bridgeHandle?.status() ?? "off") : null;
}

/** Delete a project from the active non-live source; its models go with it (cascade). */
async function deleteProjectById(id: string): Promise<void> {
  const meta = knownProjectsCache.find((p) => p.id === id);
  const name = meta?.name ?? (project?.id === id ? project.name : id);
  const modelCount = project?.id === id ? project.models.length : null;
  confirmDelete(
    `Delete project <b>${esc(name)}</b>${modelCount !== null ? ` and its ${modelCount} model${modelCount === 1 ? "" : "s"}` : " and all its models"}?` +
      `<br><span class="text-zinc-500">Removed permanently from ${esc(state.storage?.name ?? "the current source")}.</span>`,
    () =>
      void (async () => {
        try {
          await (await ensureStore()).remove(id);
          if (project?.id === id) {
            project = null;
            projectSource = null;
            projectOutput = null;
            pendingMcpOutput = null;
            activeModelEntryId = null;
            modelName = "Untitled model";
            state.session = null;
            state.active = null;
            state.revision++;
            renderedKind = null;
          }
          await refreshKnownProjects();
          toast(`Deleted “${name}”`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          toast(`Delete failed: ${msg}`, "error");
          if (/\b(401|403)\b/.test(msg) && state.storage) void maybePromptHttpAuth(state.storage);
        }
      })()
  );
}

/** "Add HTTP/S3 endpoint…": register a new endpoint backend + source entry, then use it. */
function addEndpoint(): void {
  openAddEndpointDialog({
    onSubmit: ({ name, base, auth, remember }) => {
      if (auth) saveAuth(base, auth, remember);
      const backend = httpBackend(base, name, getAuth(base));
      state.registerStorageBackend(backend);
      const entryId = `http:${base}`;
      state.storageEntries.set(entryId, {
        id: entryId,
        name,
        description: base,
        source: "user-endpoint",
        kind: "http",
        baseUrl: base,
      });
      state.setStorageBackend(backend.id);
      projectStore = null;
      toast(`Added endpoint “${name}” — switching source…`);
      void probeActiveSource({ kind: "http", name, baseUrl: base, source: "user-endpoint" });
    },
  });
}

/** Switch the active source (storage backend or MCP bridge) from the breadcrumb. */
async function selectSource(id: string): Promise<void> {
  if (id.startsWith("sync:")) {
    const entry = state.syncPlugins.get(id.slice(5));
    if (entry?.url && state.defaultBridgeUrl !== entry.url) state.defaultBridgeUrl = entry.url;
    bridgeHandle?.connect();
    bridgeHandle?.requestCatalog();
    toast(`MCP bridge: ${bridgeHandle?.status() ?? "off"} — catalog requested`);
    syncUI();
    return;
  }
  if (!id.startsWith("src:")) return;
  const entry = [...state.storageEntries.values()].find((e) => e.id === id.slice(4));
  if (!entry) return;
  const backend = storageBackendForEntry(entry);
  if (backend && state.setStorageBackend(backend.id)) {
    projectStore = null; // re-resolve against the newly selected backend
  }
  await probeActiveSource(entry);
  syncUI();
}

function selectOutput(id: string): void {
  if (!project) {
    toast("Open a project before choosing an output", "warning");
    return;
  }
  if (id.startsWith("sync:")) {
    if (!bridgeHandle || new URLSearchParams(location.search).get("bridge") === "off") {
      toast("MCP output is unavailable because the bridge is disabled", "error");
      return;
    }
    if (pendingMcpOutput?.projectId === project.id) {
      toast("MCP handoff is already in progress", "info");
      return;
    }
    const entry = state.syncPlugins.get(id.slice(5));
    if (!entry) {
      toast(`Unknown output target: ${id}`, "error");
      return;
    }
    if (entry.url) state.defaultBridgeUrl = entry.url;
    captureCurrent();
    pendingMcpOutput = { projectId: project.id, output: mcpSourceFor(entry) };
    bridgeHandle?.connect();
    bridgeHandle?.pushProject(project);
    toast(`Sending “${project.name}” to MCP…`);
    syncUI();
    return;
  }
  const backend = state.storageBackends.get(id);
  if (!backend) {
    toast(`Unknown output target: ${id}`, "error");
    return;
  }
  const output = storageOutputForBackend(backend);
  pendingMcpOutput = null;
  projectOutput = output;
  syncUI();
  void saveNow().then((saved) => {
    if (saved) toast(`Output: ${output.label} — project saved`, "success");
  });
}

/**
 * List the active source's projects; on 401/403 from an HTTP/S3 endpoint,
 * open the authentication dialog (bearer / custom header / presigned URL).
 */
async function probeActiveSource(entry?: {
  kind: string;
  name: string;
  baseUrl?: string;
  source?: string;
}): Promise<void> {
  try {
    knownProjectsCache = await (await ensureStore()).list();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (entry?.kind === "http" && /\b(401|403)\b/.test(msg)) {
      const base = storageBaseOf(entry);
      if (base) {
        openAuthDialog({
          base,
          entryName: entry.name,
          reason: msg,
          onSubmit: (auth, remember) => {
            if (auth) saveAuth(base, auth, remember);
            state.registerStorageBackend(httpBackend(base, entry.name, getAuth(base)));
            state.setStorageBackend(`http:${base}`);
            projectStore = null;
            void probeActiveSource({ ...entry, kind: "http" });
            toast(auth ? "Credentials applied — retrying" : "Continuing without auth", auth ? "success" : "warning");
          },
        });
        return;
      }
    }
    toast(`Source unavailable: ${msg}`, "error");
  }
  syncUI();
}

/**
 * If an HTTP/S3 backend answers 401/403, offer the auth dialog for its base URL.
 * `backend.id` is `http:<base>` for native http backends.
 */
function maybePromptHttpAuth(backend: { id: string; name: string }): void {
  if (!backend.id.startsWith("http:")) return;
  const base = backend.id.slice(5);
  const entry = [...state.storageEntries.values()].find((e) => e.kind === "http" && storageBaseOf(e) === base);
  openAuthDialog({
    base,
    entryName: entry?.name ?? backend.name,
    reason: "401/403 — the endpoint requires authentication",
    onSubmit: (auth, remember) => {
      if (auth) saveAuth(base, auth, remember);
      state.registerStorageBackend(httpBackend(base, entry?.name ?? backend.name, getAuth(base)));
      state.setStorageBackend(`http:${base}`);
      projectStore = null;
      void refreshKnownProjects();
      toast(auth ? "Credentials applied" : "Continuing without auth", auth ? "success" : "warning");
    },
  });
}

/** Re-read the project list from the store and push it into the UI. */
async function refreshKnownProjects(): Promise<void> {
  try {
    knownProjectsCache = await (await ensureStore()).list();
  } catch {
    /* keep the previous list */
  }
  syncUI();
}

/** Write the live session + view state back into the active model entry. */
function captureCurrent() {
  if (!project || !state.session || !state.active || !activeModelEntryId) return;
  const entry = project.models.find((m) => m.id === activeModelEntryId);
  if (!entry) return;
  entry.model = state.session.toDocument();
  entry.view = { positions: { ...state.positions }, viewport: { ...state.view } };
  touchProject(project);
}

/** Switch models: capture the outgoing one, then open the target entry. */
function switchToModel(entryId: string) {
  if (!project) return;
  if (entryId === activeModelEntryId) return;
  captureCurrent();
  const entry = project.models.find((m) => m.id === entryId);
  if (!entry) return;
  const mm = [...state.metamodels.values()].find((m) => m.docId === entry.metamodelId);
  if (!mm) {
    toast(`Metamodel “${entry.metamodelLabel}” (${entry.metamodelId}) is not loaded — load its plugin first`, "error");
    return;
  }
  if (state.openModel(mm.key, entry.model, entry.view)) {
    activeModelEntryId = entry.id;
    project.activeModelId = entry.id;
    modelName = entry.name;
    render();
  }
}

/** Start a new model inside the current project with the given metamodel. */
function startNewModel(key: string) {
  if (!project || !state.metamodels.has(key)) return;
  captureCurrent();
  const mm = state.metamodels.get(key)!;
  const entry = newModelEntry(project, mm.docId, mm.label);
  if (state.openModel(key)) {
    activeModelEntryId = entry.id;
    project.activeModelId = entry.id;
    modelName = entry.name;
  }
  scheduleSave();
  render();
}

function newProject(): void {
  if (project) captureCurrent();
  void saveNow();
  project = createProjectDoc();
  projectSource = currentStorageSource();
  projectOutput = currentStorageOutput();
  pendingMcpOutput = null;
  activeModelEntryId = null;
  modelName = "Untitled model";
  state.session = null;
  state.active = null;
  state.revision++;
  toast(`Project “${project.name}” created — pick a metamodel and start a model`);
  render();
}

/** Open a project document (from file or store), capturing the current one. */
function openProjectDoc(doc: ProjectDoc, source: ProjectSource | null, output: ProjectSource | null): void {
  if (project) {
    captureCurrent();
    void saveNow();
  }
  project = doc;
  projectSource = source;
  projectOutput = output;
  pendingMcpOutput = null;
  const entry = project.models.find((m) => m.id === project!.activeModelId) ?? project.models[0] ?? null;
  // Reset first: switchToModel early-returns when the target is already the
  // active entry id, so pre-setting it would silently skip opening the model.
  activeModelEntryId = null;
  if (entry) {
    switchToModel(entry.id); // sets activeModelEntryId + modelName and renders on success
    if (activeModelEntryId !== entry.id) {
      // metamodel not loaded: still select the entry so the breadcrumb reflects the project
      activeModelEntryId = entry.id;
      project.activeModelId = entry.id;
      modelName = entry.name;
    }
  } else {
    modelName = doc.name;
    state.session = null;
    state.active = null;
    state.revision++;
  }
  void refreshKnownProjects();
  render();
}

/**
 * Lazy-load every metamodel a project doc refers to, using the local index or
 * the metamodelUrl carried by the MCP bridge catalog. Returns load errors.
 */
async function ensureMetamodelsForDoc(doc: ProjectDoc): Promise<string[]> {
  const errors: string[] = [];
  for (const m of doc.models) {
    if ([...state.metamodels.values()].some((mm) => mm.docId === m.metamodelId)) continue;
    const cat = remoteCatalog.find((p) => p.id === doc.id);
    const url = cat?.models.find((cm) => cm.metamodelId === m.metamodelId)?.metamodelUrl;
    const ref =
      findRefForDocId(state.availableMetamodels, m.metamodelId) ??
      (url ? { key: m.metamodelId, pluginId: "bridge", name: m.metamodelLabel, version: "?", url } : undefined);
    if (!ref) {
      errors.push(`No metamodel URL for ${m.metamodelId}`);
      continue;
    }
    const res = await loadMetamodelByRef(state, ref);
    if (!res.ok) errors.push(...res.errors);
  }
  return errors;
}

async function openProjectFile(file: File): Promise<void> {
  const res = await importProject(file);
  if (!res.ok) {
    toast(res.errors[0] ?? "Could not open the project", "error");
    return;
  }
  openProjectDoc(res.doc, localFileSource(file.name), currentStorageOutput());
  toast(
    `Opened “${res.doc.name}” from local filesystem (${res.doc.models.length} ${res.doc.models.length === 1 ? "model" : "models"})`
  );
}

function exportProjectFile(): void {
  if (!project) return;
  captureCurrent();
  const blob = exportProject(project);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = exportFilename(project);
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Exported ${exportFilename(project)}`);
}

function currentModelEntry(): ProjectModelEntry | null {
  if (!project || !activeModelEntryId) return null;
  return project.models.find((m) => m.id === activeModelEntryId) ?? null;
}

// ---------------------------------------------------------------- model entries

function renameCurrentModel(name: string): void {
  modelName = name.trim() || "Untitled model";
  const entry = currentModelEntry();
  if (entry) {
    entry.name = modelName;
    scheduleSave();
  }
  render();
}

function deleteModelEntry(entryId: string): void {
  if (!project) return;
  const target = project.models.find((m) => m.id === entryId);
  if (!target) return;
  confirmDelete(
    `Delete model <b>${esc(target.name)}</b> from project <b>${esc(project.name)}</b>?<br><span class="text-zinc-500">The model and its elements are removed (not covered by Ctrl+Z).</span>`,
    () => deleteModelEntryConfirmed(entryId)
  );
}

function deleteModelEntryConfirmed(entryId: string): void {
  if (!project) return;
  const remaining = project.models.filter((m) => m.id !== entryId);
  if (remaining.length === project.models.length) return;
  project.models = remaining;
  if (project.activeModelId === entryId) project.activeModelId = remaining[0]?.id ?? null;
  if (activeModelEntryId === entryId) {
    const next = remaining[0] ?? null;
    if (next) switchToModel(next.id);
    else {
      activeModelEntryId = null;
      state.session = null;
      state.active = null;
      modelName = project.name;
      state.revision++;
    }
  }
  scheduleSave();
  render();
}

// ---------------------------------------------------------------- canvas multi-selection & context menu

const ALIGN_BUTTONS: {
  mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
  icon: string;
  title: string;
}[] = [
  { mode: "left", icon: "align-start-vertical", title: "Align left" },
  { mode: "hcenter", icon: "align-center-vertical", title: "Align horizontal centers" },
  { mode: "right", icon: "align-end-vertical", title: "Align right" },
  { mode: "top", icon: "align-start-horizontal", title: "Align top" },
  { mode: "vcenter", icon: "align-center-horizontal", title: "Align vertical centers" },
  { mode: "bottom", icon: "align-end-horizontal", title: "Align bottom" },
];

/** Floating toolbar above the canvas while ≥2 nodes are multi-selected. */
function updateMultiBar(ids: string[]): void {
  document.getElementById("multi-bar")?.remove();
  if (ids.length < 2) return;
  const wrap = document.getElementById("canvas-container");
  if (!wrap) return;
  const bar = h(`<div id="multi-bar" class="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-0.5
      border border-hairline rounded-sm bg-black/85 backdrop-blur px-1 py-0.5 fade-in">
      <span class="text-[11px] text-zinc-500 px-1.5 font-mono">${ids.length} selected</span>
      <span class="w-px h-4 bg-hairline mx-0.5"></span>
      ${ALIGN_BUTTONS.map((b) => `<button data-align="${b.mode}" class="tool-btn" title="${b.title}"><i data-lucide="${b.icon}" class="w-3.5 h-3.5"></i></button>`).join("")}
      <button data-dist="h" class="tool-btn" title="Distribute horizontally"><i data-lucide="align-horizontal-distribute-center" class="w-3.5 h-3.5"></i></button>
      <button data-dist="v" class="tool-btn" title="Distribute vertically"><i data-lucide="align-vertical-distribute-center" class="w-3.5 h-3.5"></i></button>
      <span class="w-px h-4 bg-hairline mx-0.5"></span>
      <button data-multi="delete" class="tool-btn hover:!text-theme-error" title="Delete selection"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
    </div>`);
  bar.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const align = t.closest("[data-align]")?.getAttribute("data-align");
    if (align) canvasInstance?.alignMulti(align as "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom");
    const dist = t.closest("[data-dist]")?.getAttribute("data-dist");
    if (dist) canvasInstance?.distributeMulti(dist as "h" | "v");
    if (t.closest("[data-multi='delete']")) {
      confirmDelete(
        'Delete all selected elements and their relationships?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>',
        () => {
          if (canvasInstance?.deleteMulti()) toast("Deleted — Ctrl+Z to undo");
        }
      );
    }
  });
  wrap.append(bar);
  refreshIcons();
}

let ctxMenu: HTMLElement | null = null;

function closeCanvasContextMenu(): void {
  ctxMenu?.remove();
  ctxMenu = null;
}

/** Right-click menu: inspect / delete what is under the cursor, or canvas actions. */
function openCanvasContextMenu(e: MouseEvent): void {
  e.preventDefault();
  closeCanvasContextMenu();
  if (!canvasInstance) return;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const w = {
    x: (e.clientX - rect.left - state.view.x) / state.view.scale,
    y: (e.clientY - rect.top - state.view.y) / state.view.scale,
  };
  const hit = canvasInstance.hitTest(w);

  const items: { label: string; icon: string; danger?: boolean; run: () => void }[] = [];
  if (hit?.kind === "element") {
    const el = state.session?.element(hit.id);
    items.push({ label: "Inspect", icon: "mouse-pointer-2", run: () => state.select({ kind: "element", id: hit.id }) });
    items.push({
      label: `Delete “${el?.name ?? hit.id}”`,
      icon: "trash-2",
      danger: true,
      run: () =>
        confirmDelete(
          `Delete <b>${esc(el?.name ?? hit.id)}</b> and its relationships?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>`,
          () => {
            if (state.apply({ type: "removeElement", id: hit.id })) toast(`Deleted — Ctrl+Z to undo`);
          }
        ),
    });
  } else if (hit?.kind === "relationship") {
    const r = state.session?.relationship(hit.id);
    items.push({
      label: "Inspect",
      icon: "mouse-pointer-2",
      run: () => state.select({ kind: "relationship", id: hit.id }),
    });
    items.push({
      label: `Delete ${r?.typeId ?? "relationship"}`,
      icon: "trash-2",
      danger: true,
      run: () =>
        confirmDelete('Delete this relationship?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>', () => {
          if (state.apply({ type: "disconnect", id: hit.id })) toast("Relationship removed — Ctrl+Z to undo");
        }),
    });
  } else {
    items.push({ label: "Fit to content", icon: "scan", run: () => canvasInstance?.fit() });
    items.push({ label: "Toggle line grid", icon: "grid-3x3", run: () => canvasInstance?.toggleGrid() });
  }

  const menu = h(`<div class="popover" style="position:fixed">
      ${items
        .map(
          (
            it,
            i
          ) => `<button data-idx="${i}" class="row-tile !py-1.5 ${it.danger ? "!text-zinc-400 hover:!text-theme-error" : ""}">
          <span class="flex items-center gap-2"><i data-lucide="${it.icon}" class="w-3.5 h-3.5 ${it.danger ? "text-theme-error opacity-70" : "text-zinc-600"}"></i><span class="truncate">${esc(it.label)}</span></span>
        </button>`
        )
        .join("")}
    </div>`);
  document.body.append(menu);
  menu.style.left = `${Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8)}px`;
  ctxMenu = menu;
  refreshIcons();

  menu.addEventListener("click", (ev) => {
    const idx = (ev.target as HTMLElement).closest("[data-idx]")?.getAttribute("data-idx");
    if (idx !== null && idx !== undefined) items[Number(idx)]?.run();
    closeCanvasContextMenu();
  });
  document.addEventListener(
    "pointerdown",
    (ev) => {
      if (ctxMenu && !ctxMenu.contains(ev.target as Node)) closeCanvasContextMenu();
    },
    { once: true }
  );
}

/**
 * Export dialog (the canvas image export is an output plugin over the canvas
 * editor): format, resolution scale, crop-to-content and background options.
 */
function openExportDialog(): void {
  if (!canvasInstance) return;
  const root = $("#modal-root");
  if (root.childElementCount > 0) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = `
    <div id="exp-backdrop" class="modal-backdrop"></div>
    <div class="modal-card !w-[380px]">
      <div class="flex items-center mb-3">
        <span class="section-label">Export canvas image</span>
        <div class="flex-1"></div>
        <button id="exp-close" class="tool-btn" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="flex flex-col gap-3">
        <label class="flex items-center gap-2 text-[12.5px] text-zinc-400">Format
          <select id="exp-format" class="field !py-1 !px-2 flex-1">
            <option value="image/webp">WebP (smaller)</option>
            <option value="image/png">PNG (lossless)</option>
          </select>
        </label>
        <label class="flex items-center gap-2 text-[12.5px] text-zinc-400">Resolution
          <select id="exp-scale" class="field !py-1 !px-2 flex-1">
            <option value="0.5">0.5×</option>
            <option value="1" selected>1× (screen)</option>
            <option value="2">2× (retina)</option>
            <option value="4">4× (print)</option>
          </select>
        </label>
        <label class="flex items-center gap-2 text-[12.5px] text-zinc-400">
          <input type="checkbox" id="exp-crop" checked class="accent-zinc-400" /> Crop to model content
        </label>
        <label class="flex items-center gap-2 text-[12.5px] text-zinc-400">
          <input type="checkbox" id="exp-transparent" class="accent-zinc-400" /> Transparent background (current theme used otherwise)
        </label>
        <button id="exp-go" class="btn btn-solid mt-1">Export</button>
      </div>
    </div>`;
  const close = () => {
    root.innerHTML = "";
  };
  root.querySelector("#exp-backdrop")!.addEventListener("click", close);
  root.querySelector("#exp-close")!.addEventListener("click", close);
  root.querySelector("#exp-go")!.addEventListener("click", () => {
    const format =
      root.querySelector<HTMLInputElement>("#exp-format")!.value === "image/png" ? "image/png" : "image/webp";
    const scale = Number(root.querySelector<HTMLInputElement>("#exp-scale")!.value);
    const cropToContent = root.querySelector<HTMLInputElement>("#exp-crop")!.checked;
    const transparent = root.querySelector<HTMLInputElement>("#exp-transparent")!.checked;
    close();
    void (async () => {
      try {
        const blob = await canvasInstance!.exportImage({ format, scale, cropToContent, transparent });
        const ext = blob.type === "image/webp" ? "webp" : "png";
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${modelName}@${scale}x.${ext}`;
        a.click();
        URL.revokeObjectURL(a.href);
        toast(`Canvas exported as ${ext.toUpperCase()} @${scale}×`);
      } catch (e) {
        toast(`Image export failed: ${e instanceof Error ? e.message : e}`, "error");
      }
    })();
  });
  refreshIcons();
}

// ---------------------------------------------------------------- utilities

// --- Solid panels (toasts, diagnostics, inspector, toolbar) -----------------

mountToasts($("#toast-root"));
mountNotificationCenter($("#nc-root"));
mountDiagnostics(diagnosticsEl, diagCount);
initElementPicker(toast);
mountInspector(inspector, state);
export { toast } from "./toasts";

// ---------------------------------------------------------------- boot

async function boot() {
  registerBuiltins(state);
  let list: string[] = [];
  try {
    list = await (await fetch("/plugins/index.json")).json();
  } catch {
    /* empty ok */
  }
  try {
    state.availableMetamodels = await fetchMetamodelIndex("/plugins/");
  } catch {
    state.availableMetamodels = [];
  }
  // fallback: metamodels.json missing (e.g. dev server started before the index
  // generator ran) — rebuild refs from the manifests; name falls back to the id
  if (state.availableMetamodels.length === 0 && list.length > 0) {
    for (const dir of list) {
      try {
        const manifest = (await (await fetch(`/plugins/${dir}/manifest.json`)).json()) as {
          id?: string;
          contributes?: { metamodels?: { id: string; file: string }[] };
        };
        for (const mm of manifest.contributes?.metamodels ?? []) {
          const file = mm.file.replace(/^\.\//, "");
          state.availableMetamodels.push({
            key: mm.id,
            pluginId: manifest.id ?? dir,
            name: mm.id,
            version: "?",
            url: `/plugins/${dir}/${file}`,
          });
        }
      } catch {
        /* skip */
      }
    }
  }
  // storage/canvas contributions only — metamodels stay lazy (fetched on select)
  await loadPluginContributions(state, list, "/plugins/");
  const storedBackend = (() => {
    try {
      return localStorage.getItem("lazhar:storage");
    } catch {
      return null;
    }
  })();
  if (storedBackend) state.setStorageBackend(storedBackend);
  void refreshKnownProjects();
  // A bridge sync can open a project before plugins finish registering; force
  // the center to re-render now that canvas/storage plugins are available.
  renderedKind = null;
  render();
}

// ---------------------------------------------------------------- render root

/**
 * Fine-grained rendering: the canvas DOM is created only when the center kind
 * changes (welcome/empty/canvas). Model content changes call
 * canvas.refresh() on the existing instance — never a DOM rebuild — so drag,
 * pan and connect gestures are never interrupted by a re-render (and no WebGL
 * context is leaked per edit). The rail rebuilds only when its actual content
 * changes (revision, connect mode, layout); selection changes toggle row
 * classes in place.
 */
let canvasInstance: ModelCanvas | null = null;
let renderedKind: "welcome" | "empty" | "canvas" | null = null;
/** Model revision the canvas instance last ingested (via create or refresh). */
let renderedCanvasRevision = -1;
let renderedRailKey: string | null = null;

/** Signature of everything the rail's innerHTML depends on. */
function railKey(): string {
  const collapsed = [...collapsedGroups].join(",");
  return [railTab, state.tool, state.revision, state.connectType ?? "", state.connectSource ?? "", collapsed].join("|");
}

/** Toggle row highlight classes in place — no rail rebuild on selection. */
function syncRailSelection() {
  const sel = state.selection;
  rail.querySelectorAll<HTMLElement>("[data-id],[data-rel]").forEach((row) => {
    const id = row.dataset.id ?? row.dataset.rel;
    const selected = !!sel && sel.id === id;
    row.classList.toggle("row-tile-active", selected);
    row.querySelector("[data-select]")?.setAttribute("aria-pressed", String(selected));
  });
}

/** Push the current editor snapshot into the Solid panels (then flush). */
function syncUI() {
  const outputBackends = [...state.storageBackends.values()];
  const selectedOutput = projectOutputOf();
  syncToolbar(
    {
      modelName,
      project: project
        ? {
            id: project.id,
            name: project.name,
            models: project.models.map((m) => ({ id: m.id, name: m.name, metamodelLabel: m.metamodelLabel })),
            activeEntryId: currentModelEntry()?.id ?? null,
          }
        : null,
      metamodels: [...state.metamodels.values()].map((mm) => ({
        key: mm.key,
        label: mm.label,
        pluginId: mm.pluginId,
        typeCount: mm.compiled.elementTypes.length,
        relationCount: mm.compiled.relationshipTypes.length,
      })),
      activeKey: state.active?.key ?? null,
      activeMetamodelId: state.active?.docId ?? null,
      undoDepth: state.undoStack.length,
      redoDepth: state.redoStack.length,
      hasSession: !!state.session,
      hasSpec: lastSpec !== null,
      railTab,
      unreadNotifications: unreadCount(),
      outputTargets: outputBackends.map((backend) => ({
        id: backend.id,
        name: backend.name,
        description: storageOutputForBackend(backend).detail,
      })),
      // center views are plugins: "canvas" wraps the active canvas plugin;
      // every `contributes.editors` entry (e.g. the json-editor plugin) is a view
      viewPlugins: [
        { id: "canvas", name: "Canvas", icon: "layout-dashboard" },
        ...[...state.editorPlugins.values()].map((e) => ({
          id: e.id,
          name: e.name,
          icon: e.kind === "json" ? "braces" : "pen-line",
        })),
      ],
      activeViewId: state.activeViewId,
      knownProjects: knownProjectsCache,
      // sources selectable from the first breadcrumb segment: storage backends + MCP bridge
      sources: [
        ...[...state.storageEntries.values()].map((e) => ({
          id: `src:${e.id}`,
          name: e.name,
          kind: "storage" as const,
          icon: e.kind === "http" ? "cloud" : e.kind === "local" ? "hard-drive" : "database",
          selected: isActiveStorageEntry(e),
          meta: e.kind === "http" ? `S3 · ${storageBaseOf(e) ?? ""}` : e.kind,
        })),
        ...[...state.syncPlugins.values()].map((s) => ({
          id: `sync:${s.id}`,
          name: s.name,
          kind: "sync" as const,
          icon: "plug-zap",
          selected: (bridgeHandle?.status() ?? "off") !== "off",
          meta: bridgeHandle?.status() ?? "off",
        })),
      ],
      outputs: project
        ? [
            ...outputBackends.map((backend) => {
              const output = storageOutputForBackend(backend);
              return {
                id: `out:${backend.id}`,
                name: output.label,
                kind: "storage" as const,
                icon: output.icon,
                selected: selectedOutput?.id === backend.id,
                meta: output.detail,
              };
            }),
            ...[...state.syncPlugins.values()].map((s) => ({
              id: `out:sync:${s.id}`,
              name: s.name,
              kind: "sync" as const,
              icon: "plug-zap",
              selected: selectedOutput?.id === `sync:${s.id}`,
              meta: bridgeHandle?.status() ?? "off",
            })),
          ]
        : [],
      bridgeStatus: bridgeHandle?.status() ?? "off",
      activeSource: activeSourceOf(),
      projectSource: projectSourceOf(),
      projectOutput: selectedOutput,
    },
    state.tool
  );
  syncInspector(state);
  setDiagnostics(state.diagnostics, !!state.session);
  flush();
}

function render() {
  syncUI();
  statusEl.textContent = state.session
    ? `${state.session.elementCount} el · ${state.session.relationshipCount} rel · ${state.errors().length} errors`
    : "no model";

  const hasModel = !!(state.session && state.active);
  const kind: "welcome" | "empty" | "canvas" | null = !hasModel
    ? "welcome"
    : state.session!.elementCount === 0
      ? "empty"
      : "canvas";

  if (kind !== renderedKind) {
    renderCenter(kind);
    renderedKind = kind;
    renderedCanvasRevision = state.revision;
  } else if (kind === "canvas") {
    // model contents changed: re-read them into the live canvas; selection
    // changes only toggle highlights (never rebuilds geometry)
    if (state.revision !== renderedCanvasRevision) {
      renderedCanvasRevision = state.revision;
      canvasInstance?.refresh();
    } else {
      canvasInstance?.updateSelection();
    }
  }

  const key = railKey();
  if (key !== renderedRailKey) {
    renderedRailKey = key;
    renderRail();
  } else {
    syncRailSelection();
  }

  refreshIcons();
}

// ---------------------------------------------------------------- toolbar wiring

let railTab: RailTab = "layers";

/** Hidden file inputs live at body level, survive toolbar updates. */
function ensureHiddenInputs() {
  if (!document.getElementById("mm-file")) {
    document.body.append(h(`<input type="file" id="mm-file" accept=".json" multiple class="hidden" />`));
    $("#mm-file")!.addEventListener("change", async (e) => {
      const files = [...((e.target as HTMLInputElement).files ?? [])];
      const res = await state.loadFromFiles(files);
      if (res.ok && state.metamodels.size > 0 && !state.active) state.newModel(state.metamodels.keys().next().value!);
      if (res.ok) toast(res.errors.length ? `Loaded with issues: ${res.errors[0]}` : "Metamodel loaded", "info");
      else toast(res.errors[0] ?? "Could not load the metamodel", "error");
      render();
    });
  }
  if (!document.getElementById("proj-file")) {
    document.body.append(h(`<input type="file" id="proj-file" accept=".json,.lazhar.json" class="hidden" />`));
    $("#proj-file")!.addEventListener("change", async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) await openProjectFile(file);
      (e.target as HTMLInputElement).value = "";
    });
  }
}

const toolbarCtx: ToolbarCtx = {
  exportProject: exportProjectFile,
  switchToModel,
  deleteModel: deleteModelEntry,
  switchProject: (id) => {
    // open the project by id from the store
    void (async () => {
      try {
        const store = await ensureStore();
        const source = currentStorageSource();
        const output = currentStorageOutput();
        const doc = await store.load(id);
        if (!doc) {
          toast(`Project ${id} not found`, "error");
          return;
        }
        const errors = await ensureMetamodelsForDoc(doc);
        if (errors.length > 0) toast(errors[0]!, "error");
        openProjectDoc(doc, source, output);
        toast(`Opened “${doc.name}”`);
      } catch (e) {
        toast(`Open failed: ${e instanceof Error ? e.message : e}`, "error");
      }
    })();
  },
  newProject: () => newProject(),
  newModelFromMetamodel: (key) => {
    if (project) startNewModel(key);
    else state.newModel(key);
  },
  openMetamodelPicker: openMetamodelPicker,
  loadMetamodel: () => $("#mm-file")?.click(),
  renameProject: (name) => {
    if (!project) return;
    project.name = name.trim() || "Untitled project";
    void saveNow();
    render();
  },
  renameModel: renameCurrentModel,
  undo: () => state.undo(),
  redo: () => state.redo(),
  newModel: () => {
    if (project) {
      const key = state.active?.key ?? state.metamodels.keys().next().value;
      if (key) startNewModel(key);
      else toast("Load a metamodel first", "error");
    } else if (state.active) {
      state.newModel(state.active.key);
    }
  },
  runHandoff,
  downloadSpec,
  downloadNetworkExport: (kind) => void downloadNetworkExport(kind),
  downloadCanvas: () => openExportDialog(),
  openWorkflows: () => void openWorkflowView({ state, render }),
  toggleSettings,
  toggleNotifications: toggleNotificationCenter,
  saveToTarget: async (targetId) => {
    if (!project) {
      toast("No project to save", "error");
      return;
    }
    captureCurrent();
    const backend = state.storageBackends.get(targetId);
    if (!backend) {
      toast(`Unknown output target: ${targetId}`, "error");
      return;
    }
    try {
      await backend.save(project);
      toast(`Saved to ${backend.name}`, "success");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast(`Save to ${backend.name} failed: ${msg}`, "error");
      // an S3/HTTP endpoint may be asking for credentials
      if (/\b(401|403)\b/.test(msg)) void maybePromptHttpAuth(backend);
    }
  },
  selectSource: (id) => void selectSource(id),
  selectOutput: (id) => selectOutput(id),
  openFile: () => ($("#proj-file") as HTMLInputElement | null)?.click(),
  addEndpoint: () => addEndpoint(),
  deleteProject: (id) => void deleteProjectById(id),
  setView: (viewId) => {
    state.activeViewId = viewId;
    renderedKind = null; // force center re-render with the new view
    render();
    const view = viewId === "canvas" ? "Canvas" : (state.editorPlugins.get(viewId)?.name ?? viewId);
    toast(`View: ${view}`);
  },
  setTool: (t) => state.setTool(t),
  toggleInspector: () => togglePane("--inspector-w"),
  setRailTab: (tab) => {
    const collapsed = paneCollapsed("--rail-w");
    if (!collapsed && railTab === tab) {
      togglePane("--rail-w");
      return;
    }
    railTab = tab;
    if (collapsed) togglePane("--rail-w");
    render();
  },
};

ensureHiddenInputs();

mountEditorChrome(
  { sidebar: $("#editor-sidebar"), appbar: $("#appbar"), canvasToolbar: $("#canvas-toolbar") },
  toolbarCtx
);

// ---------------------------------------------------------------- left panel

const collapsedGroups = new Set<string>();

mountRailPane(rail);

/** Element-type group keys present in the current model (for collapse-all). */
function byTypeKeys(): string[] {
  const s = state.session;
  if (!s) return [];
  return [...new Set(s.toDocument().elements.map((e) => `el:${e.typeId}`))];
}

function renderRail() {
  const body = document.getElementById("rail-body");
  if (!body) return;
  hideTooltip();
  body.replaceChildren(railTab === "layers" ? layersBody() : insertBody());
  syncInsertStepMarker();
}

function layersBody(): HTMLElement {
  const body = h(`<div class="rail-layers"></div>`);
  const s = state.session;
  const mm = state.active;
  if (!s || !mm) {
    const empty = h(`<div class="pane-empty">
      <i data-lucide="blocks" class="pane-empty__icon"></i>
      <p class="pane-empty__title">No model is open</p>
      <p class="pane-empty__copy">Choose a metamodel to start building on the canvas.</p>
      <button type="button" class="btn btn-solid pane-empty__action" data-pane-action="metamodel">Choose metamodel</button>
    </div>`);
    empty.querySelector("[data-pane-action]")!.addEventListener("click", () => toolbarCtx.openMetamodelPicker());
    body.append(empty);
    return body;
  }
  if (s.elementCount === 0 && s.relationshipCount === 0) {
    const empty = h(`<div class="pane-empty">
      <i data-lucide="layers" class="pane-empty__icon"></i>
      <p class="pane-empty__title">This model is empty</p>
      <p class="pane-empty__copy">Add your first element from the Insert palette.</p>
      <button type="button" class="btn pane-empty__action" data-pane-action="insert">Open Insert</button>
    </div>`);
    empty.querySelector("[data-pane-action]")!.addEventListener("click", () => toolbarCtx.setRailTab("insert"));
    body.append(empty);
    return body;
  }

  // progressive-disclosure toolbar: collapse/expand all groups at once
  const allKeys = [...byTypeKeys(), "rels"];
  const allCollapsed = allKeys.length > 0 && allKeys.every((k) => collapsedGroups.has(k));
  const toggleBar = h(`<div class="flex items-center justify-between px-1 pb-1">
    <span class="text-[10px] font-mono text-zinc-700">${s.elementCount} el · ${s.relationshipCount} rel</span>
    <button type="button" class="text-[10px] text-zinc-600 hover:text-zinc-300 transition-colors" data-collapse-all>
      ${allCollapsed ? "Expand all" : "Collapse all"}
    </button>
  </div>`);
  toggleBar.querySelector("[data-collapse-all]")!.addEventListener("click", () => {
    if (allCollapsed) collapsedGroups.clear();
    else for (const k of allKeys) collapsedGroups.add(k);
    render();
  });
  body.append(toggleBar);

  // elements grouped by concrete type, collapsible (progressive disclosure)
  const byType = new Map<string, typeof elements>();
  const elements = s.toDocument().elements;
  for (const e of elements) {
    const list = byType.get(e.typeId) ?? [];
    list.push(e);
    byType.set(e.typeId, list);
  }
  for (const [typeId, list] of [...byType.entries()].sort(([, a], [, b]) => a[0]!.name.localeCompare(b[0]!.name))) {
    const t = mm.compiled.typeOf(typeId);
    const key = `el:${typeId}`;
    const isCollapsed = collapsedGroups.has(key);
    const group = h(`<div>
      <button data-group="${esc(key)}" aria-expanded="${!isCollapsed}" class="layer-group__header">
        <span class="flex items-center gap-1.5 min-w-0">
          <i data-lucide="chevron-right" class="w-3 h-3 shrink-0 transition-transform duration-100 ${isCollapsed ? "" : "rotate-90"}"></i>
          <i data-lucide="${typeIcon(t)}" class="w-3 h-3 shrink-0 text-zinc-600"></i>
          <span class="truncate text-[11.5px] uppercase tracking-[0.1em]">${esc(t?.name ?? typeId)}</span>
        </span>
        <span class="font-mono text-[10px] text-zinc-700">${list.length}</span>
      </button>
      <div class="flex flex-col gap-px ${isCollapsed ? "hidden" : ""}"></div>
    </div>`);
    group.querySelector("[data-group]")!.addEventListener("click", () => {
      if (collapsedGroups.has(key)) collapsedGroups.delete(key);
      else collapsedGroups.add(key);
      render();
    });
    const rows = group.querySelector("div")!;
    for (const e of list) rows.append(layerRow(e.id, e.name, typeIcon(t), t?.name ?? typeId));
    body.append(group);
  }

  // relationships
  const rels = s.toDocument().relationships;
  if (rels.length > 0) {
    const key = "rels";
    const isCollapsed = collapsedGroups.has(key);
    const group = h(`<div>
      <button data-group="rels" aria-expanded="${!isCollapsed}" class="layer-group__header">
        <span class="flex items-center gap-1.5">
          <i data-lucide="chevron-right" class="w-3 h-3 shrink-0 transition-transform duration-100 ${isCollapsed ? "" : "rotate-90"}"></i>
          <i data-lucide="spline" class="w-3 h-3 shrink-0 text-zinc-600"></i>
          <span class="truncate text-[11.5px] uppercase tracking-[0.1em]">Relationships</span>
        </span>
        <span class="font-mono text-[10px] text-zinc-700">${rels.length}</span>
      </button>
      <div class="flex flex-col gap-px ${isCollapsed ? "hidden" : ""}"></div>
    </div>`);
    group.querySelector("[data-group]")!.addEventListener("click", () => {
      if (collapsedGroups.has(key)) collapsedGroups.delete(key);
      else collapsedGroups.add(key);
      render();
    });
    const rows = group.querySelector("div")!;
    for (const r of rels) {
      const rt = mm.compiled.relOf(r.typeId);
      const label = `${s.element(r.source)?.name ?? r.source} → ${s.element(r.target)?.name ?? r.target}`;
      const selected = state.selection?.kind === "relationship" && state.selection.id === r.id;
      const row =
        h(`<div data-rel="${esc(r.id)}" class="layer-row layer-row--relation ${selected ? "row-tile-active" : ""}">
        <button type="button" class="layer-row__select" data-select aria-pressed="${selected}" aria-label="Select relationship ${esc(label)}">
          <span class="layer-row__main">
            <i data-lucide="spline" class="layer-row__icon"></i>
            <span class="layer-row__copy">
              <span class="layer-row__name">${esc(label)}</span>
              <span class="layer-row__meta">${esc(rt?.name ?? r.typeId)}</span>
            </span>
          </span>
        </button>
        <button type="button" data-del class="layer-row__delete" title="Delete relationship" aria-label="Delete relationship ${esc(label)}"><i data-lucide="trash-2"></i></button>
      </div>`);
      row
        .querySelector("[data-select]")!
        .addEventListener("click", () => state.select({ kind: "relationship", id: r.id }));
      row.querySelector("[data-del]")!.addEventListener("click", () => {
        confirmDelete(`Delete this relationship?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>`, () => {
          if (state.apply({ type: "disconnect", id: r.id })) toast("Relationship removed — Ctrl+Z to undo");
        });
      });
      rows.append(row);
    }
    body.append(group);
  }
  return body;
}

function layerRow(id: string, name: string, icon: string, typeName: string): HTMLElement {
  const selected = state.selection?.kind === "element" && state.selection.id === id;
  const row = h(`<div class="layer-row ${selected ? "row-tile-active" : ""}" data-id="${esc(id)}">
    <button type="button" class="layer-row__select" data-select aria-pressed="${selected}" aria-label="Select ${esc(name)}, ${esc(typeName)}">
      <span class="layer-row__main">
        <i data-lucide="${icon}" class="layer-row__icon"></i>
        <span class="layer-row__copy">
          <span data-name class="layer-row__name">${esc(name)}</span>
          <span class="layer-row__meta">${esc(typeName)}</span>
        </span>
      </span>
    </button>
    <button type="button" data-del class="layer-row__delete" title="Delete ${esc(name)}" aria-label="Delete ${esc(name)}"><i data-lucide="trash-2"></i></button>
  </div>`);
  row.querySelector("[data-select]")!.addEventListener("click", () => state.select({ kind: "element", id }));
  row.querySelector("[data-del]")!.addEventListener("click", () => {
    confirmDelete(
      `Delete <b>${esc(name)}</b> and its relationships?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>`,
      () => {
        if (state.apply({ type: "removeElement", id })) toast(`Deleted “${name}” — Ctrl+Z to undo`);
      }
    );
  });
  row.querySelector("[data-name]")!.addEventListener("dblclick", () => beginInlineRename(row, id, name));
  return row;
}

type InsertStepStatus = "done" | "current" | "upcoming";

interface InsertStep {
  label: string;
  detail: string;
  status: InsertStepStatus;
}

function insertSteps(): InsertStep[] {
  if (!state.session || !state.active) {
    return [
      { label: "Load a metamodel", detail: "Choose a bundled plugin or load its files.", status: "current" },
      { label: "Create a model", detail: "Start with an empty model.", status: "upcoming" },
      { label: "Add elements", detail: "Use the palette below to place types.", status: "upcoming" },
    ];
  }

  if (state.tool === "connect") {
    const hasType = Boolean(state.connectType);
    const hasSource = Boolean(state.connectSource);
    return [
      {
        label: "Choose a relationship",
        detail: "Pick a relation type below.",
        status: hasType ? "done" : "current",
      },
      {
        label: "Select the source",
        detail: "Click the first element on the canvas.",
        status: hasSource ? "done" : hasType ? "current" : "upcoming",
      },
      {
        label: "Select the target",
        detail: "Click the second element to connect them.",
        status: hasSource ? "current" : "upcoming",
      },
    ];
  }

  const hasElements = state.session.elementCount > 0;
  const hasRelationships = state.session.relationshipCount > 0;
  return [
    {
      label: "Choose a type",
      detail: "Pick an element from the palette below.",
      status: hasElements ? "done" : "current",
    },
    {
      label: "Place on canvas",
      detail: "Click to add at center, or drag it into place.",
      status: hasElements ? "done" : "upcoming",
    },
    {
      label: "Connect & refine",
      detail: "Link elements, then edit properties in the inspector.",
      status: hasRelationships ? "done" : hasElements ? "current" : "upcoming",
    },
  ];
}

function insertStepsMarkup(steps: InsertStep[]): HTMLElement {
  const currentIndex = steps.findIndex((step) => step.status === "current");
  const focus = currentIndex < 0 ? "Complete" : `Step ${currentIndex + 1} of ${steps.length}`;
  return h(`<div class="insert-steps" aria-label="Guided insert steps">
    <div class="insert-steps__header">
      <span class="section-label">Guided steps</span>
      <span class="insert-steps__focus">${focus}</span>
    </div>
    <ol class="insert-steps__list">
      ${steps
        .map(
          (
            step,
            index
          ) => `<li class="insert-step insert-step--${step.status}" ${step.status === "current" ? `aria-current="step"` : ""}>
            <span class="insert-step__marker">${step.status === "done" ? `<i data-lucide="check" class="w-3 h-3"></i>` : index + 1}</span>
            <span class="insert-step__copy">
              <span class="insert-step__label">${esc(step.label)}</span>
              <span class="insert-step__detail">${esc(step.detail)}</span>
            </span>
          </li>`
        )
        .join("")}
    </ol>
  </div>`);
}

function syncInsertStepMarker(): void {
  const tab = document.querySelector<HTMLElement>('#editor-sidebar [data-sidebar-item="insert"]');
  const marker = tab?.querySelector<HTMLElement>(".sidebar-rail__badge");
  if (!tab || !marker) return;
  marker.id = "insert-step-marker";
  const steps = insertSteps();
  const currentIndex = steps.findIndex((step) => step.status === "current");
  const current = currentIndex >= 0 ? steps[currentIndex] : null;
  const setup = !state.session || !state.active;
  marker.hidden = !current;
  marker.textContent = current ? (setup ? "!" : String(currentIndex + 1)) : "";
  tab.setAttribute("title", current ? `Next step: ${current.label}` : "Guided steps complete");
  tab.setAttribute("aria-label", current ? `Insert — next step: ${current.label}` : "Insert");
}

function insertBody(): HTMLElement {
  const c = state.active?.compiled;
  const body = h(`<div class="insert-pane"></div>`);
  body.append(insertStepsMarkup(insertSteps()));
  if (!state.session || !c) {
    body.append(h(`<div class="insert-pane__empty">Load a metamodel before inserting elements.</div>`));
    return body;
  }
  // tool-aware palette: elements while moving/erasing, relationship types while connecting
  const connectMode = state.tool === "connect";
  const showElements = !connectMode;
  const showRels = connectMode;
  body.append(
    h(
      `<p class="insert-pane__hint">${
        state.connectSource
          ? `Connecting <strong>${esc(state.active!.compiled.relOf(state.connectType!)?.name ?? state.connectType)}</strong> — now click the target on the canvas.`
          : connectMode
            ? `Connecting <strong>${esc(state.active!.compiled.relOf(state.connectType!)?.name ?? state.connectType)}</strong> — click the source on the canvas. Esc cancels.`
            : `Choose a type to add it at the view center, or drag it onto the canvas. Press C to connect elements.`
      }</p>`
    )
  );

  const byCategory = new Map<
    string,
    { elements: (typeof c.elementTypes)[number][]; rels: (typeof c.relationshipTypes)[number][] }
  >();
  if (showElements) {
    for (const t of c.elementTypes) {
      const g = byCategory.get(t.categoryId) ?? { elements: [], rels: [] };
      g.elements.push(t);
      byCategory.set(t.categoryId, g);
    }
  }
  if (showRels) {
    for (const r of c.relationshipTypes) {
      const g = byCategory.get(r.category === "other" ? "relations" : r.category) ?? { elements: [], rels: [] };
      g.rels.push(r);
      byCategory.set(r.category === "other" ? "relations" : r.category, g);
    }
  }

  for (const [cat, g] of [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const group = h(`<section class="palette-group">
      <h3 class="palette-group__label">${esc(cat)}</h3>
      <div class="palette-list"></div>
    </section>`);
    const items = group.querySelector(".palette-list")!;
    for (const t of g.elements) {
      const row =
        h(`<button type="button" class="palette-item ${t.abstract ? "palette-item--disabled" : ""}" data-drag-type="${esc(t.id)}" ${t.abstract ? `disabled aria-disabled="true"` : `aria-label="Add ${esc(t.name)}"`}>
          <span class="palette-item__main"><i data-lucide="${typeIcon(t)}" class="palette-item__icon"></i><span class="palette-item__name">${esc(t.name)}</span></span>
          ${t.abstract ? `<span class="palette-item__meta">abstract</span>` : `<i data-lucide="square-plus" class="palette-item__action"></i>`}
        </button>`);
      if (!t.abstract) {
        row.addEventListener("click", () => {
          if (suppressNextInsertClick) {
            suppressNextInsertClick = false;
            return;
          }
          addElementOfType(t.id, t.name);
        });
        row.addEventListener("pointerdown", (ev) => beginInsertDrag(ev as PointerEvent, t.id, t.name));
      }
      // Hover popup with description and usage guidelines
      attachTypeTooltip(row, t);
      items.append(row);
    }
    for (const r of g.rels) {
      const selected = state.connectType === r.id;
      const row =
        h(`<button type="button" class="palette-item ${selected ? "row-tile-active" : ""}" aria-pressed="${selected}" aria-label="Connect using ${esc(r.name)}">
          <span class="palette-item__main"><i data-lucide="spline" class="palette-item__icon"></i><span class="palette-item__name">${esc(r.name)}</span></span>
          <span class="palette-item__meta">${selected ? "selected" : "connect"}</span>
        </button>`);
      row.addEventListener("click", () => state.startConnect(r.id));
      // Hover popup with description and allowed source/target types
      attachRelationshipTooltip(row, r);
      items.append(row);
    }
    body.append(group);
  }
  return body;
}

// --- hover tooltips for Insert panel -----------------------------------------

let activeTooltip: HTMLElement | null = null;
let activeTooltipRow: HTMLElement | null = null;
let tooltipCleanup: (() => void) | null = null;
let tooltipSequence = 0;

function hideTooltip() {
  tooltipCleanup?.();
  tooltipCleanup = null;
  activeTooltip?.remove();
  activeTooltipRow?.removeAttribute("aria-describedby");
  activeTooltip = null;
  activeTooltipRow = null;
}

function positionTooltip(row: HTMLElement, tooltip: HTMLElement) {
  const rect = row.getBoundingClientRect();
  const margin = 8;
  const gap = 10;
  const width = tooltip.offsetWidth;
  const height = tooltip.offsetHeight;
  const preferRight = rect.right + gap + width <= window.innerWidth - margin;
  const left = preferRight ? rect.right + gap : rect.left - width - gap;
  const top = rect.top + rect.height / 2 - height / 2;
  tooltip.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
  tooltip.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - height - margin))}px`;
}

function showTooltip(row: HTMLElement, content: string) {
  hideTooltip();
  const id = `insert-tooltip-${++tooltipSequence}`;
  const tooltip = h(`<div id="${id}" class="insert-tooltip" role="tooltip">${content}</div>`);
  document.body.append(tooltip);
  activeTooltip = tooltip;
  activeTooltipRow = row;
  row.setAttribute("aria-describedby", id);

  const hideOnViewportChange = () => hideTooltip();
  window.addEventListener("resize", hideOnViewportChange);
  document.addEventListener("scroll", hideOnViewportChange, true);
  tooltipCleanup = () => {
    window.removeEventListener("resize", hideOnViewportChange);
    document.removeEventListener("scroll", hideOnViewportChange, true);
  };
  positionTooltip(row, tooltip);
}

function tooltipSection(label: string, value: string): string {
  return `<div class="insert-tooltip__section"><div class="insert-tooltip__label">${esc(label)}</div><div class="insert-tooltip__value">${esc(value)}</div></div>`;
}

function attachTypeTooltip(
  row: HTMLElement,
  t: { id: string; name: string; description: string; abstract: boolean; categoryId: string }
) {
  row.addEventListener("mouseenter", () => {
    const badge = t.abstract ? "abstract" : t.categoryId;
    let content = `<div class="insert-tooltip__title"><span>${esc(t.name)}</span><span class="insert-tooltip__badge">${esc(badge)}</span></div>`;
    if (t.description)
      content += `<div class="insert-tooltip__section"><div class="insert-tooltip__label">Purpose</div><p class="insert-tooltip__description">${esc(t.description)}</p></div>`;

    const compiled = state.active?.compiled;
    if (compiled) {
      const type = compiled.typeOf(t.id);
      if (type) {
        const namesFor = (indices: Iterable<number>) =>
          [...indices]
            .map((index) => compiled.relationshipTypes[index]?.name)
            .filter((name): name is string => Boolean(name));
        const outgoingRels = [...new Set(namesFor(type.outgoing))];
        const incomingRels = [...new Set(namesFor(type.incoming))];
        if (outgoingRels.length > 0) content += tooltipSection("Outgoing relationships", outgoingRels.join(", "));
        if (incomingRels.length > 0) content += tooltipSection("Incoming relationships", incomingRels.join(", "));
      }
    }
    content += `<div class="insert-tooltip__hint">${t.abstract ? "Abstract type — cannot be inserted" : "Click to add · Drag to place"}</div>`;
    showTooltip(row, content);
  });
  row.addEventListener("mouseleave", hideTooltip);
  row.addEventListener("pointerdown", hideTooltip);
}

function attachRelationshipTooltip(
  row: HTMLElement,
  r: { id: string; name: string; description: string; category: string; symmetric: boolean }
) {
  row.addEventListener("mouseenter", () => {
    let content = `<div class="insert-tooltip__title"><span>${esc(r.name)}</span><span class="insert-tooltip__badge">${esc(r.category)}</span></div>`;
    if (r.description) content += `<p class="insert-tooltip__description">${esc(r.description)}</p>`;
    if (r.symmetric) content += tooltipSection("Behavior", "Bidirectional");

    const compiled = state.active?.compiled;
    if (compiled) {
      const relIdx = compiled.relOf(r.id)?.idx;
      if (relIdx !== undefined) {
        const sources = new Set<string>();
        const targets = new Set<string>();
        for (const et of compiled.elementTypes) {
          if (et.abstract) continue;
          if (et.outgoing.has(relIdx)) sources.add(et.name);
          if (et.incoming.has(relIdx)) targets.add(et.name);
        }
        if (sources.size > 0) content += tooltipSection("Valid source types", [...sources].join(", "));
        if (targets.size > 0) content += tooltipSection("Valid target types", [...targets].join(", "));
      }
    }
    content += `<div class="insert-tooltip__hint">Click to start connecting</div>`;
    showTooltip(row, content);
  });
  row.addEventListener("mouseleave", hideTooltip);
  row.addEventListener("pointerdown", hideTooltip);
}

// --- drag an element type from the insert pane onto the canvas -----------------

let suppressNextInsertClick = false;

/**
 * Pointer-based drag: a ghost card follows the cursor ("elevated" look);
 * dropping inside the canvas container adds the element at that world
 * position, where it plays the elevated-then-dropped entrance animation.
 */
function beginInsertDrag(ev: PointerEvent, typeId: string, typeName: string): void {
  if (ev.button !== 0) return;
  const startX = ev.clientX;
  const startY = ev.clientY;
  let ghost: HTMLElement | null = null;

  const cleanup = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", cancel);
    ghost?.remove();
  };
  const move = (e: PointerEvent) => {
    if (!ghost && Math.hypot(e.clientX - startX, e.clientY - startY) > 6) {
      ghost = h(`<div class="insert-ghost">${esc(typeName)}</div>`);
      document.body.append(ghost);
    }
    if (ghost) {
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;
    }
  };
  const up = (e: PointerEvent) => {
    cleanup();
    if (!ghost) return; // plain click — the row's click handler takes it
    suppressNextInsertClick = true;
    // click fires synchronously after pointerup; reset shortly after in case
    // the release happened outside the row (no click event will come)
    setTimeout(() => {
      suppressNextInsertClick = false;
    }, 0);
    const wrap = document.getElementById("canvas-container");
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
    const v = state.view;
    state.pendingPosition = {
      x: (e.clientX - rect.left - v.x) / v.scale - NODE_W / 2,
      y: (e.clientY - rect.top - v.y) / v.scale - NODE_H / 2,
    };
    addElementOfType(typeId, typeName);
  };
  const cancel = () => cleanup();

  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", cancel);
}

function addElementOfType(typeId: string, typeName: string) {
  if (!state.session) return;
  const id = state.nextElementId();
  // place at the center of the current canvas view unless a drop point was set
  const wrap = document.getElementById("canvas-container");
  if (wrap && !state.pendingPosition) {
    const rect = wrap.getBoundingClientRect();
    const v = state.view;
    state.pendingPosition = canvasInstance?.snapWorld(
      (rect.width / 2 - v.x) / v.scale - NODE_W / 2,
      (rect.height / 2 - v.y) / v.scale - NODE_H / 2
    ) ?? {
      x: (rect.width / 2 - v.x) / v.scale - NODE_W / 2,
      y: (rect.height / 2 - v.y) / v.scale - NODE_H / 2,
    };
  }
  if (state.apply({ type: "addElement", id, typeId, name: `${typeName} ${state.session.elementCount + 1}` })) {
    state.select({ kind: "element", id });
    canvasInstance?.animateDrop(id);
  } else {
    state.pendingPosition = null;
  }
}

// ---------------------------------------------------------------- center

function renderCenter(kind: "welcome" | "empty" | "canvas") {
  // release the old WebGL context before creating a new canvas
  canvasInstance?.destroy();
  canvasInstance = null;
  canvasSeq++;
  center.innerHTML = "";
  if (kind === "welcome") {
    center.append(welcomeTile());
    return;
  }
  if (kind === "empty") {
    center.append(firstStepsTile());
    return;
  }
  // Editor plugin views (e.g. the json-editor plugin's native "json" view of
  // the current model document); "canvas" and unknown ids fall through to the
  // canvas plugin below
  if (state.activeViewId !== "canvas") {
    const editor = state.editorPlugins.get(state.activeViewId);
    if (editor?.kind === "json") {
      center.append(jsonEditorView());
      return;
    }
    if (editor) {
      toast(`Editor "${editor.name}" (kind "${editor.kind}") has no host implementation yet`, "warning");
      state.activeViewId = "canvas";
    }
  }
  if (!hintDismissed) center.append(hintBar());
  const seq = canvasSeq;
  const wrap = h(`<div id="canvas-container" class="relative flex-1 min-h-0 overflow-hidden"></div>`);
  const controls =
    h(`<div class="absolute bottom-3 right-3 z-10 flex items-stretch border border-hairline rounded-sm overflow-hidden bg-black/80 backdrop-blur">
      <button data-cmd="zoom-out" class="px-2.5 py-1 text-zinc-400 hover:text-white hover:bg-white/[0.06] text-[14px] leading-none" title="Zoom out">−</button>
      <div data-cmd="label" class="px-2.5 py-1 font-mono text-[11px] text-zinc-400 border-x border-hairline flex items-center">100%</div>
      <button data-cmd="zoom-in" class="px-2.5 py-1 text-zinc-400 hover:text-white hover:bg-white/[0.06] text-[14px] leading-none" title="Zoom in">+</button>
      <button data-cmd="fit" class="px-2.5 py-1 text-zinc-400 hover:text-white hover:bg-white/[0.06] text-[11px] leading-none border-l border-hairline" title="Fit to content">fit</button>
      <button data-cmd="grid" class="px-2.5 py-1 text-zinc-400 hover:text-white hover:bg-white/[0.06] text-[10px] leading-none border-l border-hairline" title="Toggle the line grid">grid</button>
      ${[...state.exporters.values()].some((e) => e.kind === "canvas-image") ? `<button data-cmd="webp" class="px-2.5 py-1 text-zinc-400 hover:text-white hover:bg-white/[0.06] text-[10px] leading-none border-l border-hairline" title="Export the canvas image (canvas-image-export plugin: format, resolution, crop)">img</button>` : ""}
      <select data-cmd="canvas" class="bg-transparent px-1 py-1 text-[10px] text-zinc-400 border-l border-hairline outline-none" title="Canvas plugin (visual editor)">${[...state.canvasPlugins.values()].map((c) => `<option value="${esc(c.id)}" ${c.id === state.activeCanvasId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
    </div>`);
  wrap.append(controls);
  center.append(wrap);
  // The canvas is a plugin: the active entry's factory creates it (the
  // built-in "pixi" plugin lazy-loads the pixi chunk on first render).
  // GPU canvas init is async; a newer renderCenter supersedes via canvasSeq.
  const factory = state.canvasPlugins.get(state.activeCanvasId)?.create ?? [...state.canvasPlugins.values()][0]?.create;
  if (!factory) {
    toast("No canvas plugin registered", "error");
    return;
  }
  Promise.resolve(factory(wrap, state))
    .then((cv) => {
      if (seq !== canvasSeq) {
        cv.destroy();
        return;
      }
      canvasInstance = cv;
      renderedCanvasRevision = state.revision;
      cv.onExportImage = () => openExportDialog();
      cv.onMultiChange = updateMultiBar;
      cv.attachZoomControls(controls);
      controls.querySelector("select[data-cmd='canvas']")?.addEventListener("change", (e) => {
        state.activeCanvasId = (e.target as HTMLSelectElement).value;
        try {
          localStorage.setItem("lazhar:canvas", state.activeCanvasId);
        } catch {
          /* non-critical */
        }
        renderedKind = null; // force canvas rebuild with the newly selected plugin
        render();
      });
      wrap.addEventListener("contextmenu", (e) => openCanvasContextMenu(e as MouseEvent));
      cv.updateSelection();
    })
    .catch((err) => {
      renderedKind = null; // let the next render retry mounting the canvas
      toast(`Canvas failed to start: ${err instanceof Error ? err.message : err}`, "error");
    });
}
let canvasSeq = 0;

/** Escape HTML special chars, leaving quotes intact for the JSON tokenizer. */
function escJson(src: string): string {
  return src.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Tokenize JSON into syntax-highlight spans (keys, strings, numbers, literals). */
function highlightJson(src: string): string {
  return escJson(src).replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (m, str: string | undefined, colon: string | undefined, lit: string | undefined) => {
      if (str !== undefined) return `<span class="${colon ? "tok-key" : "tok-str"}">${str}</span>${colon ?? ""}`;
      if (lit !== undefined) return `<span class="tok-lit">${lit}</span>`;
      return `<span class="tok-num">${m}</span>`;
    }
  );
}

/** JSON editor view (json-editor plugin, native "json" kind): live editable,
 *  syntax-highlighted JSON of the current model doc. Apply commits the parsed
 *  document as a batch of ops. */
function jsonEditorView(): HTMLElement {
  const doc = state.session?.toDocument();
  const json = JSON.stringify(doc ?? {}, null, 2);
  const el = h(`<div class="flex-1 min-h-0 flex flex-col bg-black/20 fade-in">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-hairline shrink-0">
      <span class="section-label">model.json</span>
      <div class="flex-1"></div>
      <button id="json-apply" class="btn-slim"><i data-lucide="check" class="w-3.5 h-3.5"></i>Apply</button>
      <button id="json-revert" class="btn-slim"><i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i>Revert</button>
    </div>
    <div class="json-editor relative flex-1 min-h-0 overflow-hidden">
      <pre id="json-highlight" class="json-editor-layer" aria-hidden="true"><code></code></pre>
      <textarea id="json-editor" class="json-editor-layer json-editor-input outline-none" spellcheck="false"></textarea>
    </div>
  </div>`);
  const ta = el.querySelector<HTMLTextAreaElement>("#json-editor")!;
  const code = el.querySelector("#json-highlight code")!;
  const syncHighlight = () => {
    code.innerHTML = highlightJson(ta.value) + "\n";
    const pre = el.querySelector("#json-highlight")!;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  };
  ta.value = json;
  ta.addEventListener("input", syncHighlight);
  ta.addEventListener("scroll", syncHighlight);
  syncHighlight();
  el.querySelector("#json-apply")!.addEventListener("click", () => {
    const ta = el.querySelector<HTMLTextAreaElement>("#json-editor")!;
    try {
      const parsed = JSON.parse(ta.value) as { elements?: unknown[]; relationships?: unknown[] };
      if (!state.session || !state.active) {
        toast("No active model", "error");
        return;
      }
      const ops: import("@repo/core").ModelOp[] = [];
      // remove everything currently present
      for (const r of state.session.toDocument().relationships) ops.push({ type: "disconnect", id: r.id });
      for (const e of state.session.toDocument().elements) ops.push({ type: "removeElement", id: e.id });
      // re-add from the parsed doc
      for (const e of (parsed.elements ?? []) as {
        id: string;
        typeId: string;
        name: string;
        properties?: Record<string, unknown>;
      }[]) {
        ops.push({ type: "addElement", id: e.id, typeId: e.typeId, name: e.name });
        for (const [pid, v] of Object.entries(e.properties ?? {}))
          ops.push({ type: "setProperty", elementId: e.id, propertyId: pid, value: v });
      }
      for (const r of (parsed.relationships ?? []) as {
        id: string;
        typeId: string;
        source: string;
        target: string;
        properties?: Record<string, unknown>;
      }[]) {
        ops.push({
          type: "connect",
          id: r.id,
          typeId: r.typeId,
          source: r.source,
          target: r.target,
          properties: r.properties,
        });
      }
      const ok = state.apply({ type: "batch", ops });
      toast(ok ? "Model updated from JSON" : "Some ops rejected — check diagnostics", ok ? "success" : "warning");
      render();
    } catch (e) {
      toast(`JSON parse error: ${e instanceof Error ? e.message : e}`, "error");
    }
  });
  el.querySelector("#json-revert")!.addEventListener("click", () => {
    ta.value = JSON.stringify(state.session?.toDocument() ?? {}, null, 2);
    syncHighlight();
    toast("Reverted to current model");
  });
  return el;
}

function hintBar(): HTMLElement {
  const el =
    h(`<div class="shrink-0 flex items-center gap-2 border-b border-hairline px-4 py-2 text-[12px] text-zinc-500 bg-white/[0.02]">
    <span class="flex items-center gap-1.5 text-zinc-400"><kbd class="font-mono text-[10px] border border-hairline rounded-sm px-1">V</kbd> move</span>
    <span class="text-zinc-700">·</span>
    <span class="flex items-center gap-1.5 text-zinc-400"><kbd class="font-mono text-[10px] border border-hairline rounded-sm px-1">C</kbd> connect</span>
    <span class="text-zinc-700">·</span>
    <span class="flex items-center gap-1.5 text-zinc-400"><kbd class="font-mono text-[10px] border border-hairline rounded-sm px-1">E</kbd> erase</span>
    <span class="text-zinc-700">·</span>
    <span>scroll to zoom, drag empty space to pan</span>
    <div class="flex-1"></div>
    <button id="hint-dismiss" class="text-zinc-600 hover:text-zinc-300 text-[11px]" title="Hide this bar">dismiss</button>
  </div>`);
  el.querySelector("#hint-dismiss")!.addEventListener("click", () => {
    hintDismissed = true;
    renderedKind = null;
    render();
  });
  return el;
}

function firstStepsTile(): HTMLElement {
  const el = h(`<div class="flex-1 overflow-y-auto p-6 fade-in">
    <div class="max-w-xl mx-auto mt-6">
      <h2 class="font-serif text-[22px] text-zinc-100 mb-1">An empty model, three moves</h2>
      <p class="text-[13px] text-zinc-500 mb-6">This model speaks <span class="text-zinc-300">${esc(state.active!.label)}</span>. The tools live on the left rail.</p>
      <ol class="welcome-steps">
        ${[
          [
            "1",
            "Add an element",
            "Open Insert in the sidebar and click any non-abstract type. It lands at the view center and opens in the inspector, where you set its properties.",
          ],
          [
            "2",
            "Connect elements",
            "Press C (or pick the Connect tool on the left rail), choose a relationship type, then click the source and target on the canvas — a dashed guide follows your cursor. Only connections the metamodel allows are accepted.",
          ],
          [
            "3",
            "Arrange & validate",
            "Drag nodes to arrange (Move tool), press E to erase, then hit “Run hand-off” in the top right — the model is validated and a Markdown specification is generated below.",
          ],
        ]
          .map(
            ([n, t, d]) => `
          <li class="welcome-step flex gap-4 items-start">
            <span class="font-serif text-[20px] text-zinc-500 leading-none mt-0.5">${n}</span>
            <div>
              <div class="text-[13.5px] text-zinc-200">${t}</div>
              <div class="text-[12.5px] text-zinc-500 leading-snug mt-0.5">${d}</div>
            </div>
          </li>`
          )
          .join("")}
      </ol>
    </div>
  </div>`);
  return el;
}

function welcomeTile(): HTMLElement {
  const hasPlugins = state.availableMetamodels.length > 0;
  const el = h(`<div class="welcome-page flex-1 overflow-y-auto p-6 fade-in">
    <div class="welcome-container">
      <div class="welcome-header">
        <h1 class="welcome-title">Start with a metamodel.</h1>
        <p class="welcome-copy">
          Choose a modeling language, build your system, then run a workflow to generate outputs.
        </p>
      </div>
      <div class="section-label mb-2">${hasPlugins ? "Choose a metamodel" : "Load a metamodel"}</div>
      <div id="welcome-mm" class="welcome-choice-list"></div>
      <div id="welcome-projects"></div>
    </div>
  </div>`);

  const mmGrid = el.querySelector("#welcome-mm")!;
  if (hasPlugins) {
    for (const ref of state.availableMetamodels) {
      const loaded = state.metamodels.has(ref.key);
      const card = h(`<button class="welcome-choice text-left">
        <div class="font-serif text-[16px] text-zinc-100">${esc(ref.name)}</div>
        <div class="font-mono text-[10.5px] text-zinc-600 mt-0.5 truncate">${esc(ref.pluginId)} · v${esc(ref.version)}${loaded ? " · loaded" : ""}</div>
        <div class="text-[11.5px] text-zinc-500 mt-2">${loaded ? "Ready — click to start a model" : "Lazy — fetched on select"}</div>
      </button>`);
      card.addEventListener("click", () => {
        void (async () => {
          if (!state.metamodels.has(ref.key)) {
            const res = await loadMetamodelByRef(state, ref);
            if (!res.ok) {
              toast(res.errors[0] ?? "Could not load the metamodel", "error");
              return;
            }
            toast(`Loaded ${ref.name}`, "info");
            render();
          }
          if (project) startNewModel(ref.key);
          else state.newModel(ref.key);
        })();
      });
      mmGrid.append(card);
    }
  } else {
    mmGrid.append(
      h(`<div class="welcome-empty">
      <p class="text-[13px] text-zinc-400">No metamodel is loaded yet.</p>
      <p class="text-[12px] text-zinc-600 mt-1">Use the <span class="font-mono">blocks</span> button in the top bar to pick a plugin's <span class="font-mono">manifest.json</span> and metamodel JSON files — or restart the dev server so the bundled <span class="font-mono">sysml-lite</span>, <span class="font-mono">essential-lite</span> and <span class="font-mono">cuisine-lite</span> plugins are served.</p>
    </div>`)
    );
  }

  // --- projects: recents + open/new -------------------------------------------
  const projSection = h(`<div class="mb-8">
    <div class="flex items-center gap-2 mb-2">
      <span class="section-label">${project ? "Project" : "Projects"}</span>
      <select id="w-storage" class="field !py-0.5 !px-1.5 !text-[11px]" title="Storage plugin (where projects are saved)">
        ${[...state.storageBackends.values()].map((b) => `<option value="${esc(b.id)}" ${state.storage?.id === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
      </select>
      <div class="flex-1"></div>
      ${project ? "" : `<button id="w-proj-open" class="btn-slim"><i data-lucide="folder-open" class="w-3.5 h-3.5"></i>Open local file…</button>`}
      ${project ? "" : `<button id="w-mcp-connect" class="btn-slim" title="Connect to the MCP WebSocket bridge and list its in-memory projects"><i data-lucide="plug-zap" class="w-3.5 h-3.5"></i>MCP bridge…</button>`}
    </div>
    <div id="welcome-recents" class="welcome-choice-list"></div>
    <div id="welcome-remote"></div>
  </div>`);
  el.querySelector("#welcome-projects")!.append(projSection);
  projSection.querySelector("#w-storage")!.addEventListener("change", (e) => {
    const id = (e.target as HTMLSelectElement).value;
    if (state.setStorageBackend(id)) {
      projectStore = null; // reopen against the newly selected backend
      toast(`Storage plugin: ${state.storage?.name ?? id}`);
      render();
    }
  });
  if (!project) projSection.querySelector("#w-proj-open")!.addEventListener("click", () => $("#proj-file")!.click());
  projSection.querySelector("#w-mcp-connect")?.addEventListener("click", () => {
    bridgeHandle?.connect();
    bridgeHandle?.requestCatalog();
    toast(`MCP bridge: ${bridgeHandle?.status() ?? "off"} — catalog requested`);
    setTimeout(() => {
      bridgeHandle?.requestCatalog();
    }, 600); // retry once the socket is open
  });

  // remote (MCP bridge) projects — every in-memory/on-disk model the bridge can serve
  const remoteBox = projSection.querySelector("#welcome-remote")!;
  if (remoteCatalog.length > 0) {
    remoteBox.append(h(`<div class="section-label mb-2 mt-4">From MCP bridge (ws)</div>`));
    for (const p of remoteCatalog) {
      const card = h(`<div class="welcome-choice">
        <div class="flex items-baseline justify-between gap-2">
          <span class="font-serif text-[15px] text-zinc-100 truncate">${esc(p.name)}</span>
          <span class="font-mono text-[10px] text-zinc-600">${p.models.length} ${p.models.length === 1 ? "model" : "models"}</span>
        </div>
        <div class="flex flex-col gap-px mt-2">
          ${p.models.map((m) => `<button class="btn-slim !justify-start" data-remote-model="${esc(m.id)}" data-remote-project="${esc(p.id)}">${esc(m.name)} <span class="font-mono text-[10px] text-zinc-600">${esc(m.metamodelLabel)} · ${m.elements} el / ${m.relationships} rel</span></button>`).join("")}
        </div>
      </div>`);
      remoteBox.append(card);
    }
    remoteBox.querySelectorAll<HTMLButtonElement>("[data-remote-model]").forEach((b) =>
      b.addEventListener("click", () => {
        pendingRemoteModelId = b.dataset.remoteModel!;
        toast(`Requesting project ${b.dataset.remoteProject} from the bridge…`);
        bridgeHandle?.requestProject(b.dataset.remoteProject!);
      })
    );
  }

  const recents = projSection.querySelector("#welcome-recents")!;
  if (project) {
    const models = project.models;
    const card = h(`<div class="welcome-choice">
      <div class="flex items-baseline justify-between gap-2">
        <span class="font-serif text-[15px] text-zinc-100">${esc(project.name)}</span>
        <span class="font-mono text-[10px] text-zinc-600">${models.length} ${models.length === 1 ? "model" : "models"}</span>
      </div>
      <div class="text-[11.5px] text-zinc-500 mt-2">Autosaved locally. Add a model with the metamodel selector above.</div>
    </div>`);
    recents.append(card);
  } else {
    void (async () => {
      const list = (await (await ensureStore()).list()).slice(0, 4);
      if (list.length === 0) {
        recents.append(
          h(`<div class="welcome-empty">
          Recent projects appear here — they are autosaved in your browser as you work, and can be exported as a single <span class="font-mono">.lazhar.json</span> file.</div>`)
        );
        return;
      }
      for (const r of list) {
        const card = h(`<button class="welcome-choice text-left">
          <div class="font-serif text-[15px] text-zinc-100 truncate">${esc(r.name)}</div>
          <div class="font-mono text-[10px] text-zinc-600 mt-1">${esc(new Date(r.updatedAt).toLocaleString())}</div>
        </button>`);
        card.addEventListener("click", async () => {
          const store = await ensureStore();
          const source = currentStorageSource();
          const output = currentStorageOutput();
          const doc = await store.load(r.id);
          if (!doc) {
            toast("Project could not be loaded", "error");
            return;
          }
          const errors = await ensureMetamodelsForDoc(doc);
          if (errors.length > 0) toast(errors[0]!, "error");
          openProjectDoc(doc, source, output);
          toast(`Opened “${doc.name}”`);
        });
        recents.append(card);
      }
      refreshIcons();
    })();
  }
  return el;
}

function beginInlineRename(row: HTMLElement, id: string, current: string) {
  const input = document.createElement("input");
  input.value = current;
  input.className = "field !py-0.5 !px-1.5";
  const nameEl = row.querySelector("[data-name]");
  if (!nameEl) return;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    if (!input.isConnected) return; // rail already rebuilt by apply's render
    state.apply({ type: "renameElement", id, name: input.value || current });
  };
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      input.blur();
    }
    if (ev.key === "Escape") {
      input.blur();
    }
  });
  input.addEventListener("blur", commit);
}

// ---------------------------------------------------------------- status bar

/** Diagnostics live behind the status bar's toggle (VS Code style). */
try {
  if (localStorage.getItem("lazhar:diag-open") === "1") document.body.classList.add("diag-open");
} catch {
  /* default closed */
}
$("#diag-toggle")!.addEventListener("click", () => {
  const open = document.body.classList.toggle("diag-open");
  try {
    localStorage.setItem("lazhar:diag-open", open ? "1" : "0");
  } catch {
    /* non-critical */
  }
});

// keyboard-shortcuts popup in the appbar
$("#kbd-help")!.addEventListener("click", () => {
  if ($("#modal-root").childElementCount > 0) closeShortcutsModal();
  else openShortcutsModal();
});

// ---------------------------------------------------------------- hand-off sidesheet

/** Slide-in right sheet presenting the generated specification. */
function showSpecSheet(title: string, body: string, isError = false) {
  const sheet = $("#sidesheet");
  sheet.setAttribute("aria-hidden", "false");
  sheet.innerHTML = `
    <div class="h-12 shrink-0 border-b border-hairline flex items-center gap-2 px-4">
      <span class="section-label">${esc(title)}</span>
      <span class="font-mono text-[11px] text-zinc-600">SPEC.md</span>
      <div class="flex-1"></div>
      ${isError ? "" : `<button id="spec-copy" class="btn !py-1 !px-2.5 flex items-center gap-1.5" title="Copy the specification to the clipboard"><i data-lucide="copy" class="w-3.5 h-3.5"></i>Copy</button>`}
      ${isError ? "" : `<button id="spec-download" class="btn !py-1 !px-2.5 flex items-center gap-1.5" title="Download SPEC.md"><i data-lucide="download" class="w-3.5 h-3.5"></i>Download</button>`}
      <button id="spec-close" class="tool-btn" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    ${
      isError
        ? `<pre id="spec-pre" class="text-zinc-200">${esc(body)}</pre>`
        : `<div id="spec-body" class="md-body">${renderMarkdown(body)}</div>`
    }`;
  sheet.classList.remove("hidden");
  requestAnimationFrame(() => sheet.classList.add("open"));
  sheet.querySelector("#spec-close")!.addEventListener("click", hideSpecSheet);
  sheet.querySelector("#spec-copy")?.addEventListener("click", () => {
    navigator.clipboard
      .writeText(body)
      .then(() => toast("SPEC.md copied to clipboard"))
      .catch(() => toast("Clipboard is not available here", "error"));
  });
  sheet.querySelector("#spec-download")?.addEventListener("click", downloadSpec);
  refreshIcons();
}

function hideSpecSheet() {
  const sheet = $("#sidesheet");
  sheet.classList.remove("open");
  sheet.setAttribute("aria-hidden", "true");
  setTimeout(() => sheet.classList.add("hidden"), 240);
}

// ---------------------------------------------------------------- settings & themes

function currentTheme(): Theme {
  return normalizeTheme(document.documentElement.dataset.theme);
}

function setTheme(theme: Theme) {
  applyDocumentTheme(theme);
  try {
    localStorage.setItem("lazhar:theme", theme);
  } catch {
    /* non-critical */
  }
  // the GPU canvas reads the palette at construction — rebuild it
  renderedKind = null;
  render();
}

/** Centered modal listing installed metamodels as cards; picking one starts a new model. */
function openMetamodelPicker() {
  const root = $("#modal-root");
  if (root.childElementCount > 0) {
    root.innerHTML = "";
    return;
  }
  const activeKey = state.active?.key ?? null;
  const cards = state.availableMetamodels
    .map(
      (ref) => `
    <button data-mm="${esc(ref.key)}" class="mm-card">
      <span class="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span class="truncate text-[14px] font-medium text-zinc-200">${esc(ref.name)}</span>
        <span class="truncate text-[11px] text-zinc-500">${esc(ref.pluginId)} · v${esc(ref.version)}${state.metamodels.has(ref.key) ? "" : " · not loaded yet"}</span>
      </span>
      ${ref.key === activeKey ? `<i data-lucide="check" class="w-4 h-4 shrink-0 text-zinc-300"></i>` : ""}
    </button>`
    )
    .join("");
  root.innerHTML = `
    <div id="mm-backdrop" class="modal-backdrop"></div>
    <div class="modal-card !w-[460px]">
      <div class="flex items-center mb-3">
        <span class="section-label">Start a new model with</span>
        <div class="flex-1"></div>
        <button id="mm-close" class="tool-btn" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="flex flex-col">${cards}</div>
      <p class="text-[11px] leading-snug text-zinc-600 mt-3">
        Picking a metamodel starts a new empty model in the current project. The active one is marked.
      </p>
    </div>`;
  root.querySelector("#mm-backdrop")!.addEventListener("click", closeMetamodelPicker);
  root.querySelector("#mm-close")!.addEventListener("click", closeMetamodelPicker);
  root.querySelectorAll<HTMLButtonElement>("[data-mm]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.mm!;
      closeMetamodelPicker();
      void (async () => {
        if (!state.metamodels.has(key)) {
          const ref = state.availableMetamodels.find((r) => r.key === key);
          if (!ref) {
            toast("Metamodel not in the index", "error");
            return;
          }
          const res = await loadMetamodelByRef(state, ref);
          if (!res.ok) {
            toast(res.errors[0] ?? "Could not load the metamodel", "error");
            return;
          }
          render();
        }
        toolbarCtx.newModelFromMetamodel(key);
      })();
    })
  );
  refreshIcons();
}

function closeMetamodelPicker() {
  $("#modal-root").innerHTML = "";
}

/** Centered modal listing every keyboard shortcut, grouped by scope. */
function openShortcutsModal() {
  const root = $("#modal-root");
  if (root.childElementCount > 0) {
    root.innerHTML = "";
    return;
  }
  const group = (title: string, rows: [string, string][]) => `
    <div>
      <div class="section-label mb-1.5">${esc(title)}</div>
      <div class="flex flex-col gap-1">
        ${rows
          .map(
            ([k, label]) => `
          <div class="flex items-center gap-3 text-[12.5px] text-zinc-300">
            <span class="flex-1">${esc(label)}</span>
            <span class="flex gap-1">${k
              .split(" ")
              .map((key) => `<kbd class="kbd">${esc(key)}</kbd>`)
              .join("")}</span>
          </div>`
          )
          .join("")}
      </div>
    </div>`;
  root.innerHTML = `
    <div id="kbd-backdrop" class="modal-backdrop"></div>
    <div class="modal-card !w-[480px]">
      <div class="flex items-center mb-4">
        <span class="section-label">Keyboard shortcuts</span>
        <div class="flex-1"></div>
        <button id="kbd-close" class="tool-btn" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="grid grid-cols-2 gap-x-6 gap-y-4">
        ${group("Tools", [
          ["V", "Move / select"],
          ["C", "Connect"],
          ["S", "Square select"],
          ["L", "Lasso select"],
          ["E", "Erase"],
        ])}
        ${group("Editing", [
          ["Ctrl+Z", "Undo"],
          ["Ctrl+Shift+Z", "Redo"],
          ["Ctrl+A", "Select all"],
          ["Ctrl+D", "Duplicate"],
          ["Del", "Delete selection"],
        ])}
        ${group("Canvas", [
          ["Tab", "Next element"],
          ["Shift+Tab", "Previous element"],
          ["Arrows", "Move selection (Shift = fine)"],
          ["+ / −", "Zoom in / out"],
          ["0", "Fit to view"],
          ["Ctrl+Shift+L", "Auto layout"],
        ])}
        ${group("Layout & general", [
          ["Alt+1", "Toggle left panel"],
          ["Alt+2", "Toggle inspector"],
          ["Alt+3", "Toggle diagnostics"],
          ["Ctrl+S", "Save project"],
          ["Esc", "Cancel / close"],
        ])}
      </div>
    </div>`;
  root.querySelector("#kbd-backdrop")!.addEventListener("click", closeShortcutsModal);
  root.querySelector("#kbd-close")!.addEventListener("click", closeShortcutsModal);
  refreshIcons();
}

function closeShortcutsModal() {
  $("#modal-root").innerHTML = "";
}

/** Duplicate the selection (multi first, else the single node) offset by one grid step. */
function duplicateSelection() {
  if (!state.session) return;
  const ids =
    canvasInstance && canvasInstance.multiIds().length > 0
      ? canvasInstance.multiIds()
      : state.selection?.kind === "element"
        ? [state.selection.id]
        : [];
  if (ids.length === 0) return;
  const byId = new Map(state.session.toDocument().elements.map((el) => [el.id, el]));
  const off = 24 / state.view.scale; // one grid step at current zoom
  let copies = 0;
  for (const id of ids) {
    const el = byId.get(id);
    if (!el) continue;
    const nid = state.nextElementId();
    const batch: ModelOp = {
      type: "batch",
      ops: [
        { type: "addElement", id: nid, typeId: el.typeId, name: `${el.name} copy` },
        ...Object.entries(el.properties).map(
          ([k, value]) => ({ type: "setProperty", elementId: nid, propertyId: k, value }) as ModelOp
        ),
      ],
    };
    const src = state.positions[id];
    state.pendingPosition = src ? { x: src.x + off, y: src.y + off } : null;
    if (state.apply(batch)) copies += 1;
    state.pendingPosition = null;
  }
  if (copies > 0) {
    toast(`Duplicated ${copies} element${copies > 1 ? "s" : ""} — Ctrl+Z to undo`);
    render();
  }
}

function toggleSettings() {
  const root = $("#modal-root");
  if (root.childElementCount > 0) {
    root.innerHTML = "";
    return;
  }
  const theme = currentTheme();
  const edgeStyle = state.edgeStyle;
  const sourceEndpoint = state.sourceEndpoint;
  const targetEndpoint = state.targetEndpoint;
  const elementStyle = state.elementStyle;
  const layoutAlgo = currentLayoutAlgo();
  const endpointOptions: { value: EdgeEndpoint; label: string }[] = [
    { value: "none", label: "None" },
    { value: "arrow", label: "Arrow" },
    { value: "triangle", label: "Triangle" },
    { value: "diamond", label: "Diamond" },
    { value: "circle", label: "Circle" },
  ];
  root.innerHTML = `
    <div id="settings-backdrop" class="modal-backdrop"></div>
    <div class="modal-card" style="max-height: 80vh; overflow-y: auto;">
      <div class="flex items-center mb-3">
        <span class="section-label">Settings</span>
        <div class="flex-1"></div>
        <button id="settings-close" class="tool-btn" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="flex flex-col gap-4">
        <div>
          <div class="section-label mb-1.5">theme</div>
          <div class="grid grid-cols-2 gap-1">
            ${THEME_OPTIONS.map((option) => `<button type="button" data-theme="${option.id}" aria-pressed="${theme === option.id}" class="seg-btn border border-hairline rounded-sm ${theme === option.id ? "active" : ""}">${option.label}</button>`).join("")}
          </div>
        </div>
        <div>
          <div class="section-label mb-1.5">edge style</div>
          <div class="flex border border-hairline rounded-sm overflow-hidden">
            <button data-edge="bezier" class="seg-btn ${edgeStyle === "bezier" ? "active" : ""}">Bezier curves</button>
            <button data-edge="orthogonal" class="seg-btn ${edgeStyle === "orthogonal" ? "active" : ""} border-l border-hairline">Sharp / Orthogonal</button>
          </div>
          <p class="text-[11px] leading-snug text-zinc-600 mt-1.5">
            Bezier: smooth curved connections. Orthogonal: sharp right-angle turns (UML-style).
          </p>
        </div>
        <div>
          <div class="section-label mb-1.5">edge endpoints</div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="text-[11px] text-zinc-500 mb-1 block">Source</label>
              <select data-endpoint="source" class="field w-full">
                ${endpointOptions.map((o) => `<option value="${o.value}" ${sourceEndpoint === o.value ? "selected" : ""}>${o.label}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="text-[11px] text-zinc-500 mb-1 block">Target</label>
              <select data-endpoint="target" class="field w-full">
                ${endpointOptions.map((o) => `<option value="${o.value}" ${targetEndpoint === o.value ? "selected" : ""}>${o.label}</option>`).join("")}
              </select>
            </div>
          </div>
        </div>
        <div>
          <div class="section-label mb-1.5">element style</div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="text-[11px] text-zinc-500 mb-1 block">Corner radius</label>
              <input type="number" data-el-style="cornerRadius" value="${elementStyle.cornerRadius ?? 4}" min="0" max="20" class="field w-full" />
            </div>
            <div>
              <label class="text-[11px] text-zinc-500 mb-1 block">Border width</label>
              <input type="number" data-el-style="borderWidth" value="${elementStyle.borderWidth ?? 1}" min="0" max="5" step="0.5" class="field w-full" />
            </div>
          </div>
        </div>
        <div>
          <div class="section-label mb-1.5">layout</div>
          <div class="flex gap-2">
            <select id="layout-algo" class="field flex-1 !py-1.5" title="Layout algorithm">
              <option value="layered" ${layoutAlgo === "layered" ? "selected" : ""}>Layered (hierarchical)</option>
              <option value="force-directed" ${layoutAlgo === "force-directed" ? "selected" : ""}>Force-directed (springs)</option>
            </select>
            <button id="auto-layout-btn" class="btn flex items-center justify-center gap-2 !py-1.5">
              <i data-lucide="workflow" class="w-4 h-4"></i>
              Apply
            </button>
          </div>
          <p class="text-[11px] leading-snug text-zinc-600 mt-1.5">
            Layered arranges top-down in ranks; force-directed uses spring physics (starts from the current positions) for an even, low-crossing arrangement. Also: Ctrl+Shift+L.
          </p>
        </div>
        <p class="text-[11px] leading-snug text-zinc-600">
          Choose OLED, grayscale, or a Rosé Pine variant. The choice is remembered per browser and applies to the canvas immediately.
        </p>
      </div>
    </div>`;
  root.querySelector("#settings-backdrop")!.addEventListener("click", toggleSettings);
  root.querySelector("#settings-close")!.addEventListener("click", toggleSettings);
  root.querySelectorAll<HTMLButtonElement>("[data-theme]").forEach((b) =>
    b.addEventListener("click", () => {
      setTheme(b.dataset.theme as Theme);
      toggleSettings();
    })
  );
  root.querySelectorAll<HTMLButtonElement>("[data-edge]").forEach((b) =>
    b.addEventListener("click", () => {
      state.setEdgeStyle(b.dataset.edge as "bezier" | "orthogonal");
      canvasInstance?.refresh();
      toggleSettings();
    })
  );
  root.querySelectorAll<HTMLSelectElement>("[data-endpoint]").forEach((s) =>
    s.addEventListener("change", () => {
      const source = s.dataset.endpoint === "source" ? (s.value as EdgeEndpoint) : state.sourceEndpoint;
      const target = s.dataset.endpoint === "target" ? (s.value as EdgeEndpoint) : state.targetEndpoint;
      state.setEndpoints(source, target);
      canvasInstance?.refresh();
      toggleSettings();
    })
  );
  root.querySelectorAll<HTMLInputElement>("[data-el-style]").forEach((inp) =>
    inp.addEventListener("change", () => {
      const key = inp.dataset.elStyle as "cornerRadius" | "borderWidth";
      const value = parseFloat(inp.value);
      if (!isNaN(value)) {
        state.setElementStyle({ [key]: value });
        canvasInstance?.refresh();
      }
    })
  );
  root.querySelector("#auto-layout-btn")?.addEventListener("click", () => {
    const algo = root.querySelector<HTMLSelectElement>("#layout-algo")?.value ?? currentLayoutAlgo();
    try {
      localStorage.setItem("lazhar:layout-algo", algo);
    } catch {
      /* non-critical */
    }
    toggleSettings();
    void runAutoLayout(algo);
  });
  refreshIcons();
}

// ---------------------------------------------------------------- auto layout

const LAYOUT_ALGO_KEY = "lazhar:layout-algo";

/** The persisted auto-layout algorithm choice ("layered" | "force-directed"). */
function currentLayoutAlgo(): string {
  try {
    const v = localStorage.getItem(LAYOUT_ALGO_KEY);
    return v === "force-directed" || v === "layered" ? v : "layered";
  } catch {
    return "layered";
  }
}

/** Run the auto-layout plugin (lazhar.layout) and apply positions to the active canvas. */
async function runAutoLayout(algorithm: string = currentLayoutAlgo()) {
  if (!state.session || !state.active) return;
  const model = state.session.toDocument();
  // prefer the plugin-contributed layout; fall back to the built-in step
  const algo = state.layoutPlugins.has(algorithm) ? algorithm : "layered";
  const layoutPlugin = state.layoutPlugins.get(algo);
  if (layoutPlugin) {
    const graph = {
      // seed with current positions: force-directed tidies in place, layered ignores x/y
      nodes: model.elements.map((el) => ({
        id: el.id,
        width: 180,
        height: 54,
        x: state.positions[el.id]?.x,
        y: state.positions[el.id]?.y,
      })),
      edges: model.relationships.map((r) => ({ id: r.id, source: r.source, target: r.target })),
    };
    const options =
      algo === "force-directed"
        ? { width: 1800, height: 1200, iterations: 400, edgeLength: 280, nodePadding: 44, originX: 80, originY: 80 }
        : { layerGap: 280, nodeGap: 92, originX: 80, originY: 80 };
    try {
      const result = await layoutPlugin.layout(graph, options);
      state.applyAutoLayout(result.positions);
      canvasInstance?.refresh();
      canvasInstance?.fit();
      toast(`Auto layout applied (${algo === "force-directed" ? "force-directed" : "layered"})`, "success");
      return;
    } catch (e) {
      toast(`Layout plugin failed: ${e instanceof Error ? e.message : e}`, "error");
    }
  }
  // fallback: bundled workflow step
  const compiled = state.active.compiled;
  const env = {
    metamodelOf: (id: string) => (id === compiled.id ? toSnapshot(compiled) : undefined),
    validate: (m: ModelDoc) => validateDoc(m, compiled),
  };
  const steps = chainResolvers(resolverFromDefs([...createBuiltinSteps(env), autoLayoutStep()]));
  const doc = WorkflowDocSchema.parse({
    id: "auto-layout",
    name: "Auto Layout",
    inputs: { model: { type: "model" } },
    steps: [
      { id: "mm", use: "core/steps/metamodel-of", in: { model: { input: "model" } } },
      {
        id: "layout",
        use: "lazhar/steps/auto-layout",
        in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" } },
      },
    ],
    outputs: { positions: { ref: "layout.positions" } },
  });
  const plan = compileWorkflow(doc, steps);
  if (!plan.ok) {
    toast(`Auto-layout failed to compile: ${plan.diagnostics[0]?.message}`, "error");
    return;
  }
  const res = await runWorkflow(plan.value, { model });
  const positions = res.outputs["positions"] as Record<string, { x: number; y: number }> | undefined;
  if (positions) {
    state.applyAutoLayout(positions);
    canvasInstance?.refresh();
    canvasInstance?.fit();
    toast("Auto layout applied", "success");
  } else {
    toast("Auto layout produced no positions", "warning");
  }
}

// ---------------------------------------------------------------- hand-off workflow

async function runHandoff() {
  if (!state.session || !state.active) return;
  outputStatus("Running workflow…");
  const compiled = state.active.compiled;
  const model = state.session.toDocument();
  const env = {
    metamodelOf: (id: string) => (id === compiled.id ? toSnapshot(compiled) : undefined),
    validate: (m: ModelDoc) => validateDoc(m, compiled),
  };
  const specStep = markdownSpecStep(modelName);
  const steps = chainResolvers(resolverFromDefs([...createBuiltinSteps(env), specStep]));

  const doc = WorkflowDocSchema.parse({
    id: "handoff",
    name: "Hand-off pack",
    inputs: { model: { type: "model" } },
    steps: [
      { id: "mm", use: "core/steps/metamodel-of", in: { model: { input: "model" } } },
      { id: "v", use: "core/steps/validate", in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" } } },
      {
        id: "gate",
        use: "core/steps/assert-no-errors",
        in: { model: { input: "model" }, diagnostics: { ref: "v.diagnostics" } },
      },
      {
        id: "spec",
        use: "lazhar/steps/markdown-spec",
        in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" }, diagnostics: { ref: "v.diagnostics" } },
      },
    ],
    outputs: { spec: { ref: "spec.string" } },
  });

  const plan = compileWorkflow(doc, steps);
  if (!plan.ok) {
    showSpecSheet(
      "Hand-off failed",
      `Workflow failed to compile:\n${plan.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n")}`,
      true
    );
    return;
  }
  const res = await runWorkflow(plan.value, { model });
  lastSpec = typeof res.outputs["spec"] === "string" ? (res.outputs["spec"] as string) : null;
  syncUI();
  if (lastSpec) {
    showSpecSheet("Hand-off output", lastSpec);
    toast("Hand-off ready — SPEC.md generated");
  } else {
    const report = Object.entries(res.steps)
      .map(([k, v]) => `${k}: ${v.status}${v.diagnostics.length ? ` — ${v.diagnostics[0]?.message}` : ""}`)
      .join("\n");
    showSpecSheet("Hand-off did not complete", report, true);
    toast("Hand-off did not complete — see the report", "error");
  }
}

/** Show progress in the sidesheet while the workflow runs. */
function outputStatus(msg: string) {
  const sheet = $("#sidesheet");
  sheet.setAttribute("aria-hidden", "false");
  sheet.classList.remove("hidden");
  requestAnimationFrame(() => sheet.classList.add("open"));
  sheet.innerHTML = `
    <div class="h-12 shrink-0 border-b border-hairline flex items-center gap-2 px-4">
      <span class="section-label">Hand-off output</span>
      <div class="flex-1"></div>
      <button id="spec-close" class="tool-btn" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <pre id="spec-pre">${esc(msg)}</pre>`;
  sheet.querySelector("#spec-close")!.addEventListener("click", hideSpecSheet);
  refreshIcons();
}

function downloadSpec() {
  if (lastSpec === null) return;
  const blob = new Blob([lastSpec], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "SPEC.md";
  a.click();
  URL.revokeObjectURL(a.href);
}

type NetworkExportKind = "iptables" | "router-config";
type NetworkExportResult = {
  files?: { name: string; mediaType: string; data: string }[];
  diagnostics?: { severity: string; message: string }[];
};
type NetworkExportModule = {
  exporters: Record<
    NetworkExportKind,
    {
      export(input: {
        model: ModelDoc;
        views: [];
        metamodel: ReturnType<typeof toSnapshot>;
      }): NetworkExportResult | Promise<NetworkExportResult>;
    }
  >;
};

/** Export through the bundled network plugin without coupling the editor to its implementation. */
async function downloadNetworkExport(kind: NetworkExportKind): Promise<void> {
  if (!state.session || !state.active) return;
  if (state.active.docId !== "lazhar.network-lite/network-lite") {
    toast("This export requires a network-lite model", "warning");
    return;
  }
  try {
    // Fetch the plugin source and import via blob URL — public/ files have no
    // JS MIME type in dev (?import query breaks them), so a direct import() fails.
    const base = "/plugins/" + "network-iptables/" + "network-iptables.js";
    const pluginUrl = new URL(base, window.location.origin).href;
    const res = await fetch(pluginUrl);
    if (!res.ok) throw new Error(`fetch ${pluginUrl}: HTTP ${res.status}`);
    const code = await res.text();
    const blobUrl = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    const { exporters } = (await import(/* @vite-ignore */ blobUrl)) as NetworkExportModule;
    URL.revokeObjectURL(blobUrl);
    const result = await exporters[kind].export({
      model: state.session.toDocument(),
      views: [],
      metamodel: toSnapshot(state.active.compiled),
    });
    const errors = (result.diagnostics ?? []).filter((diagnostic) => diagnostic.severity === "error");
    if (errors.length > 0 || !result.files?.length) {
      toast(`Export failed: ${errors[0]?.message ?? "the plugin produced no files"}`, "error");
      return;
    }
    for (const file of result.files) {
      const blob = new Blob([file.data], { type: file.mediaType });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      URL.revokeObjectURL(a.href);
    }
    toast(`Exported ${result.files.map((file) => file.name).join(", ")}`, "success");
  } catch (error) {
    toast(`Export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

// ---------------------------------------------------------------- keyboard & pwa

document.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
  if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void saveNow();
    toast("Project saved");
    return;
  }
  if (e.key === "z" && (e.ctrlKey || e.metaKey) && e.shiftKey) {
    e.preventDefault();
    state.redo();
  } else if (e.key === "z" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    state.undo();
  } else if (e.key === "Escape") {
    closeWorkflowView();
    closeCanvasContextMenu();
    canvasInstance?.clearMulti();
    $("#modal-root").innerHTML = "";
    hideSpecSheet();
    state.escape();
  } else if (e.key === "v" || e.key === "V") state.setTool("move");
  else if (e.key === "c" || e.key === "C") {
    // no popup: pick the relationship type in the Insert pane
    state.setTool(state.tool === "connect" ? "move" : "connect");
  } else if (e.key === "e" || e.key === "E") state.setTool("erase");
  else if (e.key === "s" || e.key === "S") state.setTool("square");
  else if ((e.key === "l" || e.key === "L") && (e.ctrlKey || e.metaKey) && e.shiftKey) {
    e.preventDefault();
    void runAutoLayout();
  } else if ((e.key === "l" || e.key === "L") && !e.ctrlKey && !e.metaKey && !e.altKey) state.setTool("lasso");
  else if (e.altKey && e.key === "1") {
    e.preventDefault();
    togglePane("--rail-w");
  } else if (e.altKey && e.key === "2") {
    e.preventDefault();
    togglePane("--inspector-w");
  } else if (e.altKey && e.key === "3") {
    e.preventDefault();
    togglePane("--bottom-h");
  } else if (e.key === "?" || (e.shiftKey && e.key === "/")) {
    e.preventDefault();
    openShortcutsModal();
  } else if ((e.key === "a" || e.key === "A") && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    canvasInstance?.selectAll();
  } else if ((e.key === "d" || e.key === "D") && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    duplicateSelection();
  } else if (e.key === "Tab" && canvasInstance?.hasSelection()) {
    e.preventDefault();
    canvasInstance.cycleSelection(e.shiftKey ? -1 : 1);
  } else if (e.key.startsWith("Arrow") && canvasInstance?.hasSelection()) {
    e.preventDefault();
    const step = e.shiftKey ? 2 : 24; // fine vs one grid step
    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
    canvasInstance.moveSelectionBy(dx, dy);
  } else if (e.key === "+" || e.key === "=") canvasInstance?.zoomIn();
  else if (e.key === "-" || e.key === "_") canvasInstance?.zoomOut();
  else if (e.key === "0") canvasInstance?.fit();
  else if (e.key === "Delete" || e.key === "Backspace") {
    const sel: Selection | null = state.selection;
    if (!sel && !canvasInstance?.hasMulti()) return;
    e.preventDefault();
    // multi-selection first, then the single selection — always with a confirmation
    confirmDelete(
      sel
        ? `Delete the selected ${sel.kind === "element" ? "element" : "relationship"}${" and any multi-selection"}? <span class="text-zinc-500">Undo with Ctrl+Z.</span>`
        : 'Delete the multi-selection? <span class="text-zinc-500">Undo with Ctrl+Z.</span>',
      () => {
        if (canvasInstance?.deleteMulti()) {
          toast("Deleted — Ctrl+Z to undo");
          return;
        }
        if (!sel) return;
        if (sel.kind === "element") {
          if (state.apply({ type: "removeElement", id: sel.id })) toast("Deleted — Ctrl+Z to undo");
        } else if (state.apply({ type: "disconnect", id: sel.id })) toast("Relationship removed — Ctrl+Z to undo");
      }
    );
    return;
  }
});

// Offline support is for the built app only: in dev, a service worker would
// cache-stomp Vite's HMR and can make the dev origin serve stale/blocked
// content, so skip registration entirely when import.meta.env.DEV.
if (!import.meta.env.DEV && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

let lastSavedRevision = -1;
state.subscribe(() => {
  render();
  if (project && state.revision !== lastSavedRevision) {
    lastSavedRevision = state.revision;
    scheduleSave();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void saveNow();
});
initSplitters();

// ---------------------------------------------------------------- live bridge
// Real-time co-design with the MCP server (bun run mcp -- --ws 9977). Local
// edits are broadcast as model-sync frames; remote frames replace the active
// model. See docs/CO-DESIGN.md — on static hosting, sync is file-based.

let bridgeHandle: ReturnType<typeof startLiveBridge> | null = null;
let remoteCatalog: CatalogProject[] = [];
let pendingRemoteModelId: string | null = null;

// debug/console handle: window.__lazhar.bridge.status(), .catalog(), .requestProject(id)
bridgeHandle = startLiveBridge(state, {
  onStatusChange: (status) => {
    if ((status === "unreachable" || status === "off") && pendingMcpOutput) {
      pendingMcpOutput = null;
      toast("MCP output handoff failed: bridge unavailable", "error");
    }
    syncUI();
  },
  onCatalog: (projects) => {
    remoteCatalog = projects;
    renderedKind = null; // welcome tile embeds the remote list — force its rebuild
    render();
  },
  onProjectSync: (doc) => {
    void (async () => {
      // remote projects may reference metamodels not yet compiled: lazy-load them,
      // using the local index or the metamodelUrl carried by the catalog entry
      const errors = await ensureMetamodelsForDoc(doc);
      if (errors.length > 0) {
        toast(errors[0] ?? `Could not load a metamodel for ${doc.name}`, "error");
        return;
      }
      if (pendingRemoteModelId) {
        const m = doc.models.find((x) => x.id === pendingRemoteModelId);
        if (m) doc.activeModelId = m.id;
        pendingRemoteModelId = null;
      }
      try {
        const source = currentMcpSource();
        openProjectDoc(doc, source, source);
        toast(`Opened “${doc.name}” from MCP bridge (${doc.models.length} models)`);
        render();
      } catch (e) {
        toast(`Could not open remote project: ${e instanceof Error ? e.message : e}`, "error");
      }
    })();
  },
  onProjectPushResult: (msg) => {
    const pending = pendingMcpOutput;
    if (!project || !pending || pending.projectId !== msg.projectId || project.id !== msg.projectId) return;
    pendingMcpOutput = null;
    if (msg.ok) {
      projectOutput = pending.output;
      toast(`“${project.name}” is ready for MCP co-design`, "success");
    } else {
      toast(`MCP handoff failed: ${msg.errors[0] ?? "unknown error"}`, "error");
    }
    syncUI();
  },
  buildSync: (origin) => {
    if (pendingMcpOutput || !isMcpProjectSource(projectOutput)) return null;
    if (!state.session || !state.active || !activeModelEntryId) return null;
    return modelSync({
      origin,
      projectId: project?.id ?? null,
      modelId: activeModelEntryId,
      metamodelKey: state.active.key,
      doc: state.session.toDocument(),
      view: { positions: { ...state.positions }, viewport: { ...state.view } },
      revision: state.revision,
    });
  },
  applyRemote: (msg) => {
    if (pendingMcpOutput) return;
    if (project && !isMcpProjectSource(projectOutput)) return;
    if (!project || msg.projectId !== project.id || !msg.modelId || !msg.doc) {
      // model-sync for a project we don't have open: pull it from the bridge
      if (msg.projectId && msg.projectId !== project?.id && remoteCatalog.some((p) => p.id === msg.projectId)) {
        bridgeHandle?.requestProject(msg.projectId);
      }
      return;
    }
    const entry = project.models.find((m) => m.id === msg.modelId);
    if (!entry || entry.metamodelId !== msg.doc.metamodelId) return;
    const mm = [...state.metamodels.values()].find((m) => m.docId === msg.doc!.metamodelId);
    if (!mm) {
      toast(`Bridge sent a model for unloaded metamodel ${msg.doc.metamodelId}`, "error");
      return;
    }
    entry.model = msg.doc;
    if (msg.view) entry.view = msg.view;
    project.activeModelId = entry.id;
    activeModelEntryId = entry.id;
    modelName = entry.name;
    state.openModel(mm.key, msg.doc, msg.view);
    render();
  },
});

(window as unknown as { __lazhar: unknown }).__lazhar = {
  state,
  get bridge() {
    return bridgeHandle;
  },
  get remoteCatalog() {
    return remoteCatalog;
  },
};

boot();
