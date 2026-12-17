import { MetamodelDocSchema, compileMetamodel } from "@repo/core";
import { httpBackend, localStorageBackend, opfsBackend, type StorageBackend } from "@repo/store";
import { getAuth } from "./storage-auth";
import type { EditorState, LoadedMetamodel } from "./state";
import type { ModelCanvas } from "./gcanvas"; // type-only

/**
 * Plugin host glue for the editor. Metamodels are lazy: the app ships/fetches
 * only an index (name + url); the metamodel JSON is fetched and compiled the
 * moment the user selects it. Storage backends and canvas editors are plugins
 * too: manifests contribute them (`contributes.storage`, `contributes.canvases`)
 * and their modules are dynamic-imported from the plugin URL.
 */

export interface MetamodelRef {
  key: string;
  pluginId: string;
  name: string;
  version: string;
  /** URL of the metamodel JSON, fetched only on selection. */
  url: string;
}

export type CanvasFactory = (container: HTMLElement, state: EditorState) => Promise<ModelCanvas>;

export interface CanvasPlugin {
  id: string;
  name: string;
  source: string;
  create: CanvasFactory;
}

export interface StoragePluginEntry {
  id: string;
  name: string;
  description?: string;
  source: string;
  kind: "opfs" | "local" | "http" | "custom";
  baseUrl?: string;
  file?: string;
}

export interface SyncPluginEntry {
  id: string;
  name: string;
  source: string;
  kind: "mcp-ws" | "custom";
  url?: string;
  file?: string;
}

/** Non-canvas editor view plugins (e.g. the JSON editor). "json" is host-native. */
export interface EditorPluginEntry {
  id: string;
  name: string;
  description?: string;
  source: string;
  kind: "json" | "custom";
  file?: string;
}

export interface ExportImageOptions {
  format?: "image/webp" | "image/png";
  scale?: number;
  cropToContent?: boolean;
  transparent?: boolean;
}

export interface ExporterPlugin {
  id: string;
  name: string;
  source: string;
  produces: string[];
  requires: string[];
  /** Host-native canvas exporter; custom exporters load a module file instead. */
  kind: "canvas-image" | "custom";
  run?: (opts: ExportImageOptions) => Promise<void>;
}

export interface LayoutPlugin {
  id: string;
  name: string;
  source: string;
  layout: (
    graph: unknown,
    options: Record<string, unknown>
  ) => Promise<{ positions: Record<string, { x: number; y: number }> }>;
}

export interface StepPlugin {
  stepId: string;
  pluginId: string;
  run: (inputs: Record<string, unknown>) => unknown;
}

interface Manifest {
  id: string;
  name?: string;
  main?: string;
  contributes?: {
    metamodels?: { id: string; file: string }[];
    storage?: Omit<StoragePluginEntry, "source">[];
    canvases?: { id: string; name: string; description?: string; kind?: "pixi" | "custom"; file?: string }[];
    editors?: Omit<EditorPluginEntry, "source">[];
    sync?: Omit<SyncPluginEntry, "source">[];
    exporters?: {
      id: string;
      name: string;
      description?: string;
      produces: string[];
      requires?: string[];
      kind?: "canvas-image" | "custom";
      file?: string;
    }[];
    layouts?: { id: string; name: string; description?: string }[];
    steps?: {
      id: string;
      name: string;
      description?: string;
      inputs?: Record<string, unknown>;
      outputs?: Record<string, unknown>;
      pure?: boolean;
      version?: string;
    }[];
  };
}

/**
 * Load a plugin ES module from a public/ URL. Files in public/ are served
 * as-is (no JS MIME type, and Vite dev appends ?import which breaks them),
 * so we fetch the source and import it through a blob URL with the correct
 * Content-Type. This works identically in dev and production.
 */
async function importPluginModule<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url}: HTTP ${res.status}`);
  const code = await res.text();
  const blobUrl = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
  try {
    return (await import(/* @vite-ignore */ blobUrl)) as T;
  } finally {
    // revoke after the module is evaluated (import is async but the module
    // body runs synchronously once fetched; revoke on next tick is safe)
    setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
  }
}

/** Fetch the lazy metamodel index (`/plugins/metamodels.json`). */
export async function fetchMetamodelIndex(baseUrl = "/plugins/"): Promise<MetamodelRef[]> {
  const res = await fetch(`${baseUrl}metamodels.json`);
  if (!res.ok) return [];
  const list = (await res.json()) as MetamodelRef[];
  return list.filter((m) => m && typeof m.url === "string" && typeof m.key === "string");
}

/** Find the index entry whose metamodel doc a project model refers to. */
export function findRefForDocId(available: MetamodelRef[], docId: string): MetamodelRef | undefined {
  return (
    available.find(
      (r) => docId === r.pluginId || docId.startsWith(`${r.pluginId}/`) || docId.startsWith(`${r.pluginId}.`)
    ) ??
    available.find((r) => docId.includes(r.key)) ??
    available.find((r) => docId.includes(r.pluginId.split(".").pop() ?? "\0"))
  );
}

/** Fetch + compile one metamodel on selection. */
export async function loadMetamodelByRef(
  state: EditorState,
  ref: MetamodelRef
): Promise<{ ok: boolean; errors: string[] }> {
  const errors: string[] = [];
  try {
    const raw = await (await fetch(ref.url)).json();
    const parsed = MetamodelDocSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, errors: [`${ref.url}: ${parsed.error.issues[0]?.message}`] };
    const compiled = compileMetamodel(parsed.data);
    if (!compiled.ok) return { ok: false, errors: [`${ref.url}: ${compiled.diagnostics[0]?.message}`] };
    const mm: LoadedMetamodel = {
      key: ref.key,
      pluginId: ref.pluginId,
      docId: parsed.data.id,
      label: parsed.data.name,
      compiled: compiled.value,
    };
    state.metamodels.set(ref.key, mm);
    state.loadedPluginIds.add(ref.pluginId);
    state.emit();
    return { ok: true, errors };
  } catch (e) {
    errors.push(`${ref.url}: ${e instanceof Error ? e.message : String(e)}`);
    state.loadErrors.push(...errors);
    return { ok: false, errors };
  }
}

/**
 * Nothing is hardcoded here: canvas, storage, sync and exporter plugins all
 * arrive as manifest contributions (plugins/*). Native kinds (pixi canvas,
 * opfs/local/http storage, mcp-ws sync, canvas-image export) are implemented
 * host-side; custom kinds dynamic-import the plugin's module file.
 */
export function registerBuiltins(state: EditorState): void {
  // host-side factory for the native "pixi" canvas kind, used when a
  // canvases contribution of kind "pixi" is declared by a plugin manifest
  state.nativeCanvasFactory = (container: HTMLElement, st: EditorState): Promise<ModelCanvas> =>
    import("./gcanvas").then((m) => m.ModelCanvas.create(container, st));
}

/** Backend id a storage entry resolves to (mirrors the registration logic). */
export function storageBackendId(
  e: { kind: StoragePluginEntry["kind"]; baseUrl?: string },
  paramBase?: string | null
): string | null {
  if (e.kind === "opfs") return "opfs";
  if (e.kind === "local") return "local";
  if (e.kind === "http") return `http:${(paramBase ?? e.baseUrl ?? "").replace(/\/+$/, "")}`;
  return null; // custom kinds: the module's createBackend() picks the id
}

/** Load plugin manifests: register storage + canvas contributions from each. */
export async function loadPluginContributions(
  state: EditorState,
  pluginDirs: string[],
  baseUrl = "/plugins/"
): Promise<string[]> {
  const errors: string[] = [];
  for (const dir of pluginDirs) {
    let manifest: Manifest;
    try {
      manifest = (await (await fetch(`${baseUrl}${dir}/manifest.json`)).json()) as Manifest;
    } catch (e) {
      errors.push(`${dir}: manifest ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    for (const s of manifest.contributes?.storage ?? []) {
      try {
        // ?storage-base= overrides the manifest baseUrl (e.g. your S3 gateway)
        const paramBase = new URLSearchParams(location.search).get("storage-base");
        const base = paramBase ?? s.baseUrl;
        if (s.kind === "opfs") state.registerStorageBackend(opfsBackend());
        else if (s.kind === "local") state.registerStorageBackend(localStorageBackend());
        else if (s.kind === "http" && base) {
          // re-attach remembered credentials (bearer / custom header) for this endpoint
          state.registerStorageBackend(httpBackend(base, s.name, getAuth(base)));
        } else if (s.file) {
          const url = `${baseUrl}${dir}/${s.file.replace(/^\.\//, "")}`;
          const mod = await importPluginModule<{ createBackend?: (ctx: { baseUrl?: string }) => StorageBackend }>(url);
          if (typeof mod.createBackend !== "function") throw new Error(`${url}: missing createBackend export`);
          state.registerStorageBackend(mod.createBackend({ baseUrl: base }));
        } else {
          throw new Error(`storage contribution "${s.id}" has neither a native kind nor a module file`);
        }
        state.storageEntries.set(s.id, { ...s, source: manifest.id });
      } catch (e) {
        errors.push(`${dir}/${s.file ?? s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const c of manifest.contributes?.canvases ?? []) {
      try {
        if (c.kind === "pixi") {
          if (!state.nativeCanvasFactory) throw new Error("host provides no native pixi canvas");
          state.registerCanvasPlugin({
            id: c.id,
            name: c.name,
            source: manifest.id,
            create: state.nativeCanvasFactory,
          });
        } else if (c.file) {
          const url = `${baseUrl}${dir}/${c.file.replace(/^\.\//, "")}`;
          const mod = await importPluginModule<{ createCanvas?: CanvasFactory }>(url);
          if (typeof mod.createCanvas !== "function") throw new Error(`${url}: missing createCanvas export`);
          state.registerCanvasPlugin({ id: c.id, name: c.name, source: manifest.id, create: mod.createCanvas });
        } else {
          throw new Error(`canvas contribution "${c.id}" has neither kind "pixi" nor a module file`);
        }
      } catch (e) {
        errors.push(`${dir}/${c.file ?? c.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const e of manifest.contributes?.editors ?? []) {
      // editor views of the model: "json" is host-native (main.ts renders it);
      // custom kinds are reserved for future host support / module files
      if (e.kind === "json" || e.file)
        state.registerEditorPlugin({ ...e, kind: e.kind ?? "json", source: manifest.id });
      else errors.push(`${dir}/${e.id}: editor contribution has neither kind "json" nor a module file`);
    }
    for (const s of manifest.contributes?.sync ?? []) {
      // native mcp-ws: the host runs the bridge client (live.ts) against s.url
      state.registerSyncPlugin({ ...s, kind: s.kind ?? "mcp-ws", source: manifest.id });
    }
    for (const ex of manifest.contributes?.exporters ?? []) {
      // canvas-bound exporters are host-native runners over the active canvas;
      // they declare what they need via `requires` (e.g. ["canvas:pixi"])
      if (ex.kind === "canvas-image") {
        state.registerExporter({
          id: ex.id,
          name: ex.name,
          source: manifest.id,
          produces: ex.produces,
          requires: ex.requires ?? [],
          kind: "canvas-image",
        });
      }
      // custom exporter modules are loaded on demand by the workflow runner
    }
    // load layout + step modules from the plugin's main file (if declared)
    if (manifest.main) {
      try {
        const url = `${baseUrl}${dir}/${manifest.main.replace(/^\.\//, "")}`;
        const mod = await importPluginModule<{
          layouts?: Record<string, { layout: LayoutPlugin["layout"] }>;
          steps?: Record<string, { run: StepPlugin["run"] }>;
        }>(url);
        for (const l of manifest.contributes?.layouts ?? []) {
          const handler = mod.layouts?.[l.id];
          if (handler)
            state.registerLayoutPlugin({ id: l.id, name: l.name, source: manifest.id, layout: handler.layout });
        }
        for (const s of manifest.contributes?.steps ?? []) {
          const handler = mod.steps?.[s.id];
          if (handler)
            state.registerStepPlugin({ stepId: `${manifest.id}/${s.id}`, pluginId: manifest.id, run: handler.run });
        }
      } catch (e) {
        errors.push(`${dir}/${manifest.main}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    state.loadedPluginIds.add(manifest.id);
  }
  state.loadErrors.push(...errors);
  return errors;
}
