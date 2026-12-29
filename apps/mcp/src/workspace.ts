import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  MetamodelDocSchema,
  ModelSession,
  compileMetamodel,
  toSnapshot,
  type CompiledMetamodel,
  type Diagnostic,
  type ModelDoc,
  type ModelOp,
} from "@repo/core";
import {
  ProjectDocSchema,
  createProjectDoc,
  newModelEntry,
  touchProject,
  type ProjectDoc,
  type ProjectModelEntry,
} from "@repo/store";
import type { CatalogProject } from "@repo/sync";
import { renderSpec } from "@repo/spec";

export interface LoadedMetamodel {
  /** Manifest-contribution key, e.g. "network-lite" — what tools accept. */
  key: string;
  pluginId: string;
  docId: string;
  label: string;
  compiled: CompiledMetamodel;
}

export interface ProjectSummary {
  file: string;
  id: string;
  name: string;
  models: number;
  updatedAt: string;
}

export interface ApplyOpsResult {
  ok: boolean;
  mode: "conform" | "diagnose";
  appliedOps: number;
  diagnostics: Diagnostic[];
  error?: string;
}

/**
 * Headless Lazhar workspace: the MCP server's source of truth. Owns a
 * directory of `.lazhar.json` project files plus the plugin metamodels, and
 * runs the exact same kernel (@repo/core ModelSession) the editor uses, so
 * validation results are identical on both sides.
 *
 * Sessions are rebuilt from the stored document on each call — the project
 * file is the state, which keeps file sync and live-bridge sync consistent.
 */
export class Workspace {
  readonly dir: string;
  readonly pluginsDir: string;
  readonly metamodels = new Map<string, LoadedMetamodel>();
  /** docId -> public URL of the metamodel JSON (for bridge catalog entries). */
  readonly metamodelUrls = new Map<string, string>();
  project: ProjectDoc | null = null;
  projectPath: string | null = null;
  loadErrors: string[] = [];

  constructor(opts: { dir: string; pluginsDir: string }) {
    this.dir = opts.dir;
    this.pluginsDir = opts.pluginsDir;
  }

  // --- metamodels -----------------------------------------------------------

  /** Load every plugin listed in `<pluginsDir>/index.json`. Returns error strings. */
  async loadMetamodels(): Promise<string[]> {
    const errors: string[] = [];
    let list: string[] = [];
    try {
      list = JSON.parse(await readFile(path.join(this.pluginsDir, "index.json"), "utf8")) as string[];
    } catch (e) {
      errors.push(`plugins index: ${e instanceof Error ? e.message : String(e)}`);
      this.loadErrors.push(...errors);
      return errors;
    }
    for (const dirName of list) {
      try {
        const manifest = JSON.parse(await readFile(path.join(this.pluginsDir, dirName, "manifest.json"), "utf8")) as {
          id?: string;
          name?: string;
          contributes?: { metamodels?: { id: string; file: string }[] };
        };
        for (const mm of manifest.contributes?.metamodels ?? []) {
          const file = path.join(this.pluginsDir, dirName, mm.file.replace(/^\.\//, ""));
          const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
          const parsed = MetamodelDocSchema.safeParse(raw);
          if (!parsed.success) { errors.push(`${file}: ${parsed.error.issues[0]?.message}`); continue; }
          const compiled = compileMetamodel(parsed.data);
          if (!compiled.ok) { errors.push(`${file}: ${compiled.diagnostics[0]?.message}`); continue; }
          this.metamodels.set(mm.id, {
            key: mm.id,
            pluginId: manifest.id ?? "?",
            docId: parsed.data.id,
            label: parsed.data.name,
            compiled: compiled.value,
          });
          this.metamodelUrls.set(parsed.data.id, `/plugins/${dirName}/${mm.file.replace(/^\.\//, "")}`);
        }
      } catch (e) {
        errors.push(`${dirName}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    this.loadErrors.push(...errors);
    return errors;
  }

  metamodelByKey(key: string): LoadedMetamodel | undefined {
    return this.metamodels.get(key);
  }

  metamodelByDocId(docId: string): LoadedMetamodel | undefined {
    return [...this.metamodels.values()].find((m) => m.docId === docId);
  }

  // --- projects -------------------------------------------------------------

  async listProjects(): Promise<ProjectSummary[]> {
    await mkdir(this.dir, { recursive: true });
    const out: ProjectSummary[] = [];
    for (const f of (await readdir(this.dir)).sort()) {
      if (!f.endsWith(".lazhar.json")) continue;
      try {
        const doc = ProjectDocSchema.parse(JSON.parse(await readFile(path.join(this.dir, f), "utf8")));
        out.push({ file: path.join(this.dir, f), id: doc.id, name: doc.name, models: doc.models.length, updatedAt: doc.updatedAt });
      } catch { /* skip unreadable files */ }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Full catalog for the bridge: every project file in the workspace dir. */
  async catalog(): Promise<CatalogProject[]> {
    await mkdir(this.dir, { recursive: true });
    const out: CatalogProject[] = [];
    for (const f of (await readdir(this.dir)).sort()) {
      if (!f.endsWith(".lazhar.json")) continue;
      try {
        const doc = ProjectDocSchema.parse(JSON.parse(await readFile(path.join(this.dir, f), "utf8")));
        out.push({
          id: doc.id,
          name: doc.name,
          updatedAt: doc.updatedAt,
          models: doc.models.map((m) => ({
            id: m.id,
            name: m.name,
            metamodelId: m.metamodelId,
            metamodelLabel: m.metamodelLabel,
            elements: m.model.elements.length,
            relationships: m.model.relationships.length,
            metamodelUrl: this.metamodelUrls.get(m.metamodelId),
          })),
        });
      } catch { /* skip unreadable */ }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Load a project by id from the workspace dir (for bridge project-sync). */
  async projectById(id: string): Promise<ProjectDoc | null> {
    for (const f of await readdir(this.dir).catch(() => [] as string[])) {
      if (!f.endsWith(".lazhar.json")) continue;
      try {
        const doc = ProjectDocSchema.parse(JSON.parse(await readFile(path.join(this.dir, f), "utf8")));
        if (doc.id === id) return doc;
      } catch { /* skip */ }
    }
    return null;
  }

  async openProject(file: string): Promise<{ ok: boolean; errors: string[] }> {
    const errors: string[] = [];
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
      const parsed = ProjectDocSchema.safeParse(raw);
      if (!parsed.success) return { ok: false, errors: [parsed.error.issues[0]?.message ?? "invalid project file"] };
      for (const m of parsed.data.models) {
        if (!this.metamodelByDocId(m.metamodelId)) errors.push(`model "${m.name}" uses metamodel ${m.metamodelId} which is not loaded`);
      }
      this.project = parsed.data;
      this.projectPath = path.resolve(file);
      return { ok: true, errors };
    } catch (e) {
      return { ok: false, errors: [e instanceof Error ? e.message : String(e)] };
    }
  }

  async openProjectDocument(doc: ProjectDoc): Promise<{ ok: boolean; errors: string[] }> {
    const parsed = ProjectDocSchema.safeParse(doc);
    if (!parsed.success) return { ok: false, errors: [parsed.error.issues[0]?.message ?? "invalid project document"] };
    const errors = parsed.data.models.flatMap((m) =>
      this.metamodelByDocId(m.metamodelId) ? [] : [`model "${m.name}" uses metamodel ${m.metamodelId} which is not loaded`]
    );
    if (errors.length > 0) return { ok: false, errors };
    await mkdir(this.dir, { recursive: true });
    const previousProject = this.project;
    const previousPath = this.projectPath;
    this.project = parsed.data;
    this.projectPath = path.join(this.dir, `${encodeURIComponent(parsed.data.id)}.lazhar.json`);
    try {
      await this.saveProject();
    } catch (e) {
      this.project = previousProject;
      this.projectPath = previousPath;
      throw e;
    }
    return { ok: true, errors: [] };
  }

  /** Create a fresh project in the workspace dir and make it current. */
  async createProject(name: string): Promise<ProjectDoc> {
    await mkdir(this.dir, { recursive: true });
    this.project = createProjectDoc(name);
    this.projectPath = path.join(this.dir, `${slugify(name)}.lazhar.json`);
    await this.saveProject();
    return this.project;
  }

  async saveProject(): Promise<void> {
    if (!this.project || !this.projectPath) throw new Error("no project is open");
    touchProject(this.project);
    await writeFile(this.projectPath, JSON.stringify(this.project, null, 2) + "\n", "utf8");
  }

  // --- models ---------------------------------------------------------------

  requireProject(): ProjectDoc {
    if (!this.project) throw new Error("no project open — call project_open or project_create first");
    return this.project;
  }

  modelEntry(modelId: string): ProjectModelEntry {
    const entry = this.requireProject().models.find((m) => m.id === modelId);
    if (!entry) throw new Error(`no model "${modelId}" in project "${this.project!.name}"`);
    return entry;
  }

  /** Fresh ModelSession replayed from the stored document (diagnose mode). */
  sessionFor(modelId: string): { entry: ProjectModelEntry; mm: LoadedMetamodel; session: ModelSession } {
    const entry = this.modelEntry(modelId);
    const mm = this.metamodelByDocId(entry.metamodelId);
    if (!mm) throw new Error(`metamodel ${entry.metamodelId} (model "${entry.name}") is not loaded — known: ${[...this.metamodels.keys()].join(", ") || "none"}`);
    const session = new ModelSession({ metamodel: mm.compiled });
    for (const e of entry.model.elements) {
      session.apply({ type: "addElement", id: e.id, typeId: e.typeId, name: e.name }, "diagnose");
      for (const [pid, v] of Object.entries(e.properties)) {
        if (v !== undefined) session.apply({ type: "setProperty", elementId: e.id, propertyId: pid, value: v }, "diagnose");
      }
    }
    for (const r of entry.model.relationships) {
      session.apply({ type: "connect", id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: r.properties }, "diagnose");
    }
    return { entry, mm, session };
  }

  createModel(metamodelKey: string, name?: string): ProjectModelEntry {
    const mm = this.metamodelByKey(metamodelKey);
    if (!mm) throw new Error(`unknown metamodel "${metamodelKey}" — known: ${[...this.metamodels.keys()].join(", ") || "none"}`);
    const project = this.requireProject();
    const entry = newModelEntry(project, mm.docId, mm.label, name);
    project.activeModelId = entry.id;
    return entry;
  }

  deleteModel(modelId: string): void {
    const project = this.requireProject();
    project.models = project.models.filter((m) => m.id !== modelId);
    if (project.activeModelId === modelId) project.activeModelId = project.models[0]?.id ?? null;
  }

  /**
   * Apply a batch of ops transactionally (single `batch` op → rollback on
   * failure). Tries conform mode first; on rejection retries in diagnose
   * mode so incomplete-but-valid work is not lost, and reports which mode
   * was used. The project document is updated and persisted on success.
   */
  async applyOps(modelId: string, ops: ModelOp[]): Promise<ApplyOpsResult> {
    const { entry, session } = this.sessionFor(modelId);
    const batch: ModelOp = ops.length === 1 ? ops[0]! : { type: "batch", ops };

    let r = session.apply(batch, "conform");
    let mode: "conform" | "diagnose" = "conform";
    if (!r.ok) {
      const retry = this.sessionFor(modelId).session;
      r = retry.apply(batch, "diagnose");
      mode = "diagnose";
      if (r.ok) {
        // adopt the retried session's resulting document
        entry.model = retry.toDocument();
        touchProject(this.requireProject());
        await this.saveProject();
        return { ok: true, mode, appliedOps: ops.length, diagnostics: r.diagnostics };
      }
    }
    if (!r.ok) {
      return {
        ok: false,
        mode,
        appliedOps: 0,
        diagnostics: r.diagnostics,
        error: r.diagnostics.find((d) => d.severity === "error")?.message ?? "op rejected",
      };
    }
    entry.model = session.toDocument();
    touchProject(this.requireProject());
    await this.saveProject();
    return { ok: true, mode, appliedOps: ops.length, diagnostics: r.diagnostics };
  }

  /** Replace a whole model document (LLM-generated designs). Validated in diagnose mode. */
  async replaceModel(modelId: string, doc: ModelDoc): Promise<{ ok: boolean; diagnostics: Diagnostic[]; errors: string[] }> {
    const { entry, mm } = this.sessionFor(modelId);
    const errors: string[] = [];
    if (doc.metamodelId !== entry.metamodelId) errors.push(`doc.metamodelId "${doc.metamodelId}" != model's "${entry.metamodelId}"`);
    const session = new ModelSession({ metamodel: mm.compiled });
    for (const e of doc.elements) {
      session.apply({ type: "addElement", id: e.id, typeId: e.typeId, name: e.name }, "diagnose");
      for (const [pid, v] of Object.entries(e.properties ?? {})) {
        if (v !== undefined) session.apply({ type: "setProperty", elementId: e.id, propertyId: pid, value: v }, "diagnose");
      }
    }
    for (const r of doc.relationships) {
      session.apply({ type: "connect", id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: r.properties }, "diagnose");
    }
    entry.model = session.toDocument();
    const diagnostics = session.validate();
    touchProject(this.requireProject());
    await this.saveProject();
    return { ok: errors.length === 0, diagnostics, errors };
  }

  validate(modelId: string): Diagnostic[] {
    return this.sessionFor(modelId).session.validate();
  }

  specFor(modelId: string): string {
    const { entry, mm, session } = this.sessionFor(modelId);
    return renderSpec(entry.name, session.toDocument(), toSnapshot(mm.compiled), session.validate());
  }

  query(modelId: string, filter: { typeId?: string; nameContains?: string }): ModelDoc["elements"] {
    const { session } = this.sessionFor(modelId);
    const needle = filter.nameContains?.toLowerCase();
    return session
      .toDocument()
      .elements.filter((e) => (filter.typeId ? e.typeId === filter.typeId : true))
      .filter((e) => (needle ? e.name.toLowerCase().includes(needle) : true));
  }

  neighbors(modelId: string, elementId: string): { outgoing: { id: string; typeId: string; target: string }[]; incoming: { id: string; typeId: string; source: string }[] } {
    const { session } = this.sessionFor(modelId);
    if (!session.element(elementId)) throw new Error(`no element "${elementId}"`);
    return {
      outgoing: session.outgoingOf(elementId).map((r) => ({ id: r.id, typeId: r.typeId, target: r.target })),
      incoming: session.incomingOf(elementId).map((r) => ({ id: r.id, typeId: r.typeId, source: r.source })),
    };
  }
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
}
