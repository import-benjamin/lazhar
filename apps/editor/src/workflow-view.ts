import { toSnapshot, type Diagnostic, type ModelDoc } from "@repo/core";
import {
  WorkflowDocSchema,
  compileWorkflow,
  createBuiltinSteps,
  resolverFromDefs,
  runWorkflow,
  type StepDef,
  type WorkflowDoc,
} from "@repo/workflow";
import { esc, h } from "./dom";
import { markdownSpecStep } from "./exporter";
import { refreshIcons } from "./icons";
import { autoLayoutStep } from "./layout";
import type { EditorState } from "./state";
import { toast } from "./toasts";
import { validateDoc } from "./validate";
import { inspectWorkflow, type WorkflowGraphNode, type WorkflowInspection } from "./workflow-graph";

interface StepDeclaration {
  id: string;
  name: string;
  description?: string;
  inputs?: StepDef["inputs"];
  outputs?: StepDef["outputs"];
  pure?: boolean;
  version?: string;
}

interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  main?: string;
  dependencies?: Record<string, string>;
  contributes?: {
    metamodels?: { id: string; file: string }[];
    steps?: StepDeclaration[];
    workflows?: { id: string; name: string; file: string }[];
  };
}

interface PluginRecord {
  directory: string;
  baseUrl: string;
  manifest: PluginManifest;
  workflows: WorkflowRecord[];
  error?: string;
}

interface WorkflowRecord {
  plugin: PluginRecord;
  declaration: { id: string; name: string; file: string };
  doc: WorkflowDoc;
  original: WorkflowDoc;
  error?: string;
}

export interface WorkflowViewDeps {
  state: EditorState;
  render(): void;
}

type PluginStepModule = {
  steps?: Record<
    string,
    {
      run(
        inputs: Record<string, unknown>,
        options?: unknown
      ): Record<string, unknown> | Promise<Record<string, unknown>>;
    }
  >;
};

let overlay: HTMLElement | null = null;
let catalog: PluginRecord[] = [];
let selectedKey: string | null = null;
let draft: WorkflowDoc | null = null;
let draftError: string | null = null;
let editorText: string | null = null;
let additionalInputsText = "{}";
let runOutput = "Run the workflow to see its outputs.";
let catalogError: string | null = null;

const keyFor = (pluginId: string, workflowId: string) => `${pluginId}/${workflowId}`;
const cloneDoc = (doc: WorkflowDoc): WorkflowDoc => JSON.parse(JSON.stringify(doc)) as WorkflowDoc;

function currentRecord(): WorkflowRecord | undefined {
  for (const plugin of catalog) {
    const record = plugin.workflows.find(
      (workflow) => keyFor(plugin.manifest.id, workflow.declaration.id) === selectedKey
    );
    if (record) return record;
  }
  return undefined;
}

function dependencies(): Record<string, readonly string[]> {
  return Object.fromEntries(
    catalog.map((plugin) => [plugin.manifest.id, Object.keys(plugin.manifest.dependencies ?? {})])
  );
}

function builtinSteps(state: EditorState): StepDef[] {
  const metamodelFor = (id: string) => [...state.metamodels.values()].find((metamodel) => metamodel.docId === id);
  return [
    ...createBuiltinSteps({
      metamodelOf: (id) => {
        const metamodel = metamodelFor(id);
        return metamodel ? toSnapshot(metamodel.compiled) : undefined;
      },
      validate: (model: ModelDoc) => {
        const metamodel = metamodelFor(model.metamodelId);
        return metamodel ? validateDoc(model, metamodel.compiled) : [];
      },
    }),
    autoLayoutStep(),
    markdownSpecStep("Workflow model"),
  ];
}

function declarationStep(plugin: PluginRecord, declaration: StepDeclaration): StepDef {
  return {
    qid: `${plugin.manifest.id}/steps/${declaration.id}`,
    version: declaration.version ?? "1",
    pure: declaration.pure ?? true,
    inputs: declaration.inputs ?? {},
    outputs: declaration.outputs ?? {},
    // Inspection only needs the declaration. Execution replaces this with the
    // plugin module handler below.
    run: async () => ({}),
  };
}

function allStepDefs(): StepDef[] {
  return catalog.flatMap((plugin) =>
    (plugin.manifest.contributes?.steps ?? []).map((step) => declarationStep(plugin, step))
  );
}

function inspectionFor(state: EditorState, doc: WorkflowDoc): WorkflowInspection {
  return inspectWorkflow(
    doc,
    resolverFromDefs([...builtinSteps(state), ...allStepDefs()]),
    state.loadedPluginIds,
    dependencies()
  );
}

async function loadWorkflowCatalog(): Promise<void> {
  catalogError = null;
  try {
    const response = await fetch("/plugins/index.json");
    if (!response.ok) throw new Error(`Could not read plugin catalog (${response.status})`);
    const directories = (await response.json()) as string[];
    const plugins = await Promise.all(
      directories.map(async (directory): Promise<PluginRecord> => {
        const baseUrl = `/plugins/${directory}/`;
        try {
          const manifest = (await (await fetch(`${baseUrl}manifest.json`)).json()) as PluginManifest;
          const plugin: PluginRecord = { directory, baseUrl, manifest, workflows: [] };
          plugin.workflows = await Promise.all(
            (manifest.contributes?.workflows ?? []).map(async (declaration): Promise<WorkflowRecord> => {
              try {
                const response = await fetch(`${baseUrl}${declaration.file.replace(/^\.\//, "")}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const parsed = WorkflowDocSchema.safeParse(await response.json());
                if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid workflow document");
                return { plugin, declaration, doc: parsed.data, original: cloneDoc(parsed.data) };
              } catch (error) {
                return {
                  plugin,
                  declaration,
                  doc: {
                    id: declaration.id,
                    name: declaration.name,
                    description: "",
                    inputs: {},
                    steps: [{ id: "invalid", use: "core/steps/validate", in: {} }],
                    outputs: {},
                  },
                  original: {
                    id: declaration.id,
                    name: declaration.name,
                    description: "",
                    inputs: {},
                    steps: [{ id: "invalid", use: "core/steps/validate", in: {} }],
                    outputs: {},
                  },
                  error: error instanceof Error ? error.message : String(error),
                };
              }
            })
          );
          return plugin;
        } catch (error) {
          return {
            directory,
            baseUrl,
            manifest: { id: directory, name: directory, version: "unknown", contributes: {} },
            workflows: [],
            error: error instanceof Error ? error.message : String(error),
          };
        }
      })
    );
    catalog = plugins;
    if (!selectedKey || !currentRecord()) {
      const first = catalog.flatMap((plugin) => plugin.workflows)[0];
      selectedKey = first ? keyFor(first.plugin.manifest.id, first.declaration.id) : null;
      draft = first ? cloneDoc(first.doc) : null;
      editorText = null;
      additionalInputsText = "{}";
      runOutput = "Run the workflow to see its outputs.";
    } else {
      const selected = currentRecord();
      if (selected && !draft) draft = cloneDoc(selected.doc);
    }
  } catch (error) {
    catalog = [];
    selectedKey = null;
    draft = null;
    editorText = null;
    catalogError = error instanceof Error ? error.message : String(error);
  }
  render();
}

function nodeDepths(inspection: WorkflowInspection): Map<string, number> {
  const depths = new Map<string, number>();
  for (const node of inspection.nodes) if (node.kind === "step") depths.set(node.id, 0);
  // Longest-path layering. The iteration bound also keeps malformed cyclic
  // workflows renderable; compileWorkflow reports the cycle separately.
  for (let iteration = 0; iteration < inspection.nodes.length; iteration++) {
    let changed = false;
    for (const edge of inspection.edges) {
      const source = depths.get(edge.source);
      const target = depths.get(edge.target);
      if (source === undefined || target === undefined) continue;
      if (source + 1 > target) {
        depths.set(edge.target, source + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return depths;
}

function graphSvg(inspection: WorkflowInspection): string {
  if (inspection.nodes.length === 0)
    return `<div class="wf-empty">This workflow has no inputs, steps, or outputs.</div>`;
  const depths = nodeDepths(inspection);
  const stepDepths = [...depths.values()];
  const maxStepDepth = stepDepths.length > 0 ? Math.max(...stepDepths) : 0;
  const columns = new Map<string, number>();
  for (const node of inspection.nodes) {
    if (node.kind === "input") columns.set(node.id, 0);
    else if (node.kind === "step") columns.set(node.id, 1 + (depths.get(node.id) ?? 0));
    else columns.set(node.id, maxStepDepth + 2);
  }
  const maxColumn = Math.max(1, ...columns.values());
  const byColumn = new Map<number, WorkflowGraphNode[]>();
  for (const node of inspection.nodes) {
    const column = columns.get(node.id) ?? 0;
    byColumn.set(column, [...(byColumn.get(column) ?? []), node]);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const [column, nodes] of byColumn) {
    nodes.forEach((node, index) => positions.set(node.id, { x: 20 + column * 220, y: 30 + index * 92 }));
  }
  const width = Math.max(560, (maxColumn + 1) * 220 + 20);
  const height = Math.max(240, ...[...byColumn.values()].map((nodes) => 60 + nodes.length * 92));
  const lines = inspection.edges
    .map((edge) => {
      const source = positions.get(edge.source)!;
      const target = positions.get(edge.target)!;
      return `<line class="wf-edge" x1="${source.x + 180}" y1="${source.y + 28}" x2="${target.x}" y2="${target.y + 28}" marker-end="url(#wf-arrow)"><title>${esc(edge.label)}</title></line>`;
    })
    .join("");
  const nodes = inspection.nodes
    .map((node) => {
      const position = positions.get(node.id)!;
      const detail = node.detail.length > 32 ? `${node.detail.slice(0, 31)}…` : node.detail;
      return `<g class="wf-node wf-node--${node.kind}" transform="translate(${position.x} ${position.y})">
      <rect width="180" height="56" rx="5"></rect>
      <text class="wf-node-label" x="10" y="22">${esc(node.label)}</text>
      <text class="wf-node-detail" x="10" y="40">${esc(detail)}</text>
      ${node.pluginId ? `<title>${esc(node.pluginId)}</title>` : ""}
    </g>`;
    })
    .join("");
  return `<svg class="wf-dag" viewBox="0 0 ${width} ${height}" role="img" aria-label="Workflow directed acyclic graph">
    <defs><marker id="wf-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z"></path></marker></defs>
    ${lines}${nodes}
  </svg>`;
}

function pluginRows(state: EditorState): string {
  if (catalog.length === 0) return `<div class="wf-empty">No plugins found.</div>`;
  return catalog
    .map((plugin) => {
      const id = plugin.manifest.id;
      const loaded = state.loadedPluginIds.has(id);
      const steps = plugin.manifest.contributes?.steps?.length ?? 0;
      const workflows = plugin.workflows.length;
      const dependencies = Object.keys(plugin.manifest.dependencies ?? {});
      return `<div class="wf-plugin ${loaded ? "is-loaded" : ""}">
      <div class="wf-plugin-heading"><span>${esc(plugin.manifest.name)}</span><span class="wf-status">${loaded ? "loaded" : "unloaded"}</span></div>
      <div class="wf-plugin-meta">${esc(id)} · ${steps} step${steps === 1 ? "" : "s"} · ${workflows} workflow${workflows === 1 ? "" : "s"}</div>
      ${dependencies.length ? `<div class="wf-plugin-meta">requires ${esc(dependencies.join(", "))}</div>` : ""}
      ${plugin.error ? `<div class="wf-error">${esc(plugin.error)}</div>` : ""}
      <button class="btn-slim wf-plugin-button" data-wf-action="toggle-plugin" data-plugin="${esc(id)}">${loaded ? "Unload" : "Load"}</button>
    </div>`;
    })
    .join("");
}

function requiredRows(inspection: WorkflowInspection, state: EditorState): string {
  if (inspection.requiredPlugins.length === 0) return `<div class="wf-empty">Only built-in steps are required.</div>`;
  return inspection.requiredPlugins
    .map((id) => {
      const loaded = state.loadedPluginIds.has(id);
      return `<div class="wf-requirement ${loaded ? "is-loaded" : "is-missing"}"><span>${esc(id)}</span><span>${loaded ? "loaded" : "missing"}</span></div>`;
    })
    .join("");
}

function outputRows(inspection: WorkflowInspection): string {
  if (inspection.expectedOutputs.length === 0) return `<div class="wf-empty">No outputs declared.</div>`;
  return inspection.expectedOutputs
    .map(
      (output) =>
        `<div class="wf-output-row"><span>${esc(output.name)}</span><span class="wf-type">${esc(output.type)}</span><span class="wf-output-source">${esc(output.source)}</span></div>`
    )
    .join("");
}

function diagnosticRows(diagnostics: Diagnostic[]): string {
  if (diagnostics.length === 0) return `<div class="wf-empty">No workflow diagnostics.</div>`;
  return diagnostics
    .map(
      (diagnostic) =>
        `<div class="wf-diagnostic wf-diagnostic--${diagnostic.severity}"><span>${esc(diagnostic.severity)}</span> ${esc(diagnostic.message)}</div>`
    )
    .join("");
}

function render(): void {
  if (!overlay) return;
  const content = overlay.querySelector("#wf-content");
  if (!content) return;
  const state = depsState;
  const record = currentRecord();
  const inspection = record && draft && !draftError ? inspectionFor(state, draft) : null;
  const options = catalog
    .flatMap((plugin) =>
      plugin.workflows.map((workflow) => {
        const key = keyFor(plugin.manifest.id, workflow.declaration.id);
        return `<option value="${esc(key)}" ${key === selectedKey ? "selected" : ""} ${workflow.error ? "disabled" : ""}>${esc(plugin.manifest.name)} / ${esc(workflow.declaration.name)}</option>`;
      })
    )
    .join("");
  content.innerHTML = `
    <div class="wf-plugins">
      <div class="section-label">Plugins <span class="wf-count">${catalog.length}</span></div>
      <div class="wf-plugin-list">${catalogError ? `<div class="wf-error">${esc(catalogError)}</div>` : pluginRows(state)}</div>
    </div>
    <div class="wf-center">
      <div class="wf-toolbar">
        <select id="wf-select" class="field" aria-label="Workflow">${options || `<option>No workflows available</option>`}</select>
        <button class="btn" data-wf-action="apply" ${!draft ? "disabled" : ""}>Apply</button>
        <button class="btn" data-wf-action="reset" ${!draft ? "disabled" : ""}>Reset</button>
        <button class="btn btn-solid wf-run" data-wf-action="run" ${!draft ? "disabled" : ""}><i data-lucide="play" class="w-3.5 h-3.5"></i>Run</button>
      </div>
      ${record?.error ? `<div class="wf-error wf-record-error">${esc(record.error)}</div>` : ""}
      ${draftError ? `<div class="wf-error wf-record-error">${esc(draftError)}</div>` : ""}
      <div class="wf-graph">${inspection ? graphSvg(inspection) : `<div class="wf-empty">Select a valid workflow to see its DAG.</div>`}</div>
      <div class="wf-editor">
        <div class="section-label">Workflow JSON <span>inputs → processing → outputs</span></div>
        <textarea id="wf-json" class="wf-json" spellcheck="false" aria-label="Workflow JSON" ${!draft ? "disabled" : ""}>${esc(editorText ?? (draft ? JSON.stringify(draft, null, 2) : ""))}</textarea>
      </div>
    </div>
    <aside class="wf-side">
      <section><div class="section-label">Required plugins</div>${inspection ? requiredRows(inspection, state) : `<div class="wf-empty">—</div>`}</section>
      <section><div class="section-label">Expected outputs</div>${inspection ? outputRows(inspection) : `<div class="wf-empty">—</div>`}</section>
      <section><div class="section-label">Diagnostics</div>${inspection ? diagnosticRows(inspection.diagnostics) : `<div class="wf-empty">—</div>`}</section>
      <section><div class="section-label">Additional run inputs (JSON)</div><textarea id="wf-inputs" class="wf-inputs" spellcheck="false" aria-label="Additional workflow inputs">${esc(additionalInputsText)}</textarea></section>
      <section class="wf-result"><div class="section-label">Run output</div><pre id="wf-output">${esc(runOutput)}</pre></section>
    </aside>`;
  refreshIcons();
}

// The active state is supplied when the overlay opens. Keeping it in one
// module variable avoids passing it through every render helper.
let depsState: EditorState;
let viewDeps: WorkflowViewDeps;

async function togglePlugin(pluginId: string): Promise<void> {
  const plugin = catalog.find((candidate) => candidate.manifest.id === pluginId);
  if (!plugin) return;
  const loaded = depsState.loadedPluginIds.has(pluginId);
  if (loaded) {
    const dependents = catalog.filter(
      (candidate) =>
        candidate.manifest.id !== pluginId &&
        depsState.loadedPluginIds.has(candidate.manifest.id) &&
        Object.keys(candidate.manifest.dependencies ?? {}).includes(pluginId)
    );
    if (dependents.length > 0) {
      toast(
        `Cannot unload ${pluginId}: required by ${dependents.map((candidate) => candidate.manifest.id).join(", ")}`,
        "error"
      );
      return;
    }
    depsState.unloadPlugin(pluginId);
    toast(`Unloaded ${pluginId}`);
  } else {
    const missingDependencies = Object.keys(plugin.manifest.dependencies ?? {}).filter(
      (dependency) => !depsState.loadedPluginIds.has(dependency)
    );
    if (missingDependencies.length > 0) {
      toast(`Load ${missingDependencies.join(", ")} before ${pluginId}`, "error");
      return;
    }
    const result = await depsState.loadFromManifest(plugin.manifest, plugin.baseUrl);
    if (!result.ok) {
      toast(`Could not load ${pluginId}: ${result.errors[0] ?? "unknown error"}`, "error");
      return;
    }
    toast(`Loaded ${pluginId}`);
  }
  viewDeps.render();
  render();
}

async function runSelectedWorkflow(): Promise<void> {
  const record = currentRecord();
  if (!record || !draft || draftError) return;
  const inspection = inspectionFor(depsState, draft);
  if (inspection.missingPlugins.length > 0) {
    runOutput = `Missing plugins: ${inspection.missingPlugins.join(", ")}`;
    render();
    return;
  }
  let additional: unknown;
  try {
    additional = JSON.parse(additionalInputsText);
    if (!additional || typeof additional !== "object" || Array.isArray(additional))
      throw new Error("expected a JSON object");
  } catch (error) {
    runOutput = `Invalid additional inputs: ${error instanceof Error ? error.message : String(error)}`;
    render();
    return;
  }
  const inputs: Record<string, unknown> = { ...(additional as Record<string, unknown>) };
  if (draft.inputs.model) {
    if (!depsState.session) {
      runOutput = "Open a model before running a workflow with a model input.";
      render();
      return;
    }
    inputs.model = depsState.session.toDocument();
  }
  runOutput = "Running workflow…";
  render();
  try {
    const requiredPlugins = new Set(inspection.requiredPlugins);
    const pluginDefs = (
      await Promise.all(
        catalog.map(async (plugin) => {
          if (
            !requiredPlugins.has(plugin.manifest.id) ||
            !depsState.loadedPluginIds.has(plugin.manifest.id) ||
            !plugin.manifest.main ||
            (plugin.manifest.contributes?.steps?.length ?? 0) === 0
          )
            return [];
          // Absolute URLs bypass Vite's dev-only `?import` injection for
          // runtime-loaded public plugin modules.
          const moduleUrl = new URL(
            `${plugin.baseUrl}${plugin.manifest.main.replace(/^\.\//, "")}`,
            window.location.origin
          ).href;
          const module = (await import(/* @vite-ignore */ moduleUrl)) as PluginStepModule;
          return (plugin.manifest.contributes?.steps ?? []).map((declaration) => {
            const base = declarationStep(plugin, declaration);
            return {
              ...base,
              run: async (stepInputs: Record<string, unknown>, options: Parameters<StepDef["run"]>[1]) => {
                const handler = module.steps?.[declaration.id];
                if (!handler) throw new Error(`Plugin module does not export step ${declaration.id}`);
                return await handler.run(stepInputs, options);
              },
            } satisfies StepDef;
          });
        })
      )
    ).flat();
    const resolver = resolverFromDefs([...builtinSteps(depsState), ...pluginDefs]);
    const compiled = compileWorkflow(draft, resolver);
    if (!compiled.ok) {
      runOutput = compiled.diagnostics.map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`).join("\n");
      render();
      return;
    }
    const result = await runWorkflow(compiled.value, inputs);
    runOutput = JSON.stringify({ ok: result.ok, outputs: result.outputs, diagnostics: result.diagnostics }, null, 2);
  } catch (error) {
    runOutput = `Workflow failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  render();
}

function bindEvents(): void {
  if (!overlay) return;
  overlay.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-wf-action]");
    if (!target) return;
    const action = target.dataset.wfAction;
    if (action === "close") {
      closeWorkflowView();
      return;
    }
    if (action === "toggle-plugin") {
      void togglePlugin(target.dataset.plugin!);
      return;
    }
    if (action === "apply") {
      const textarea = overlay?.querySelector<HTMLTextAreaElement>("#wf-json");
      if (!textarea) return;
      editorText = textarea.value;
      try {
        const parsed = WorkflowDocSchema.safeParse(JSON.parse(textarea.value));
        if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid workflow");
        draft = parsed.data;
        editorText = null;
        const record = currentRecord();
        if (record) record.doc = cloneDoc(parsed.data);
        draftError = null;
        runOutput = "Workflow updated. Run it to see the new outputs.";
      } catch (error) {
        draftError = error instanceof Error ? error.message : String(error);
      }
      render();
      return;
    }
    if (action === "reset") {
      const record = currentRecord();
      if (record) {
        draft = cloneDoc(record.original);
        record.doc = cloneDoc(record.original);
        editorText = null;
        draftError = null;
        render();
      }
      return;
    }
    if (action === "run") void runSelectedWorkflow();
  });
  overlay.addEventListener("change", (event) => {
    const target = event.target as HTMLSelectElement;
    if (target.id !== "wf-select") return;
    selectedKey = target.value;
    const record = currentRecord();
    draft = record ? cloneDoc(record.doc) : null;
    editorText = null;
    draftError = null;
    additionalInputsText = "{}";
    runOutput = "Run the workflow to see its outputs.";
    render();
  });
  overlay.addEventListener("input", (event) => {
    const target = event.target as HTMLTextAreaElement;
    if (target.id === "wf-json") editorText = target.value;
    if (target.id === "wf-inputs") additionalInputsText = target.value;
  });
}

export function closeWorkflowView(): void {
  overlay?.remove();
  overlay = null;
}

export async function openWorkflowView(deps: WorkflowViewDeps): Promise<void> {
  closeWorkflowView();
  depsState = deps.state;
  viewDeps = deps;
  selectedKey = null;
  draft = null;
  draftError = null;
  editorText = null;
  runOutput = "Run the workflow to see its outputs.";
  overlay = h(`<div class="workflow-overlay">
    <div class="workflow-backdrop" data-wf-action="close"></div>
    <div class="workflow-panel">
      <div class="workflow-header">
        <div><div class="section-label">Workflows</div><div class="workflow-subtitle">Plugins, directed acyclic graphs, and typed outputs</div></div>
        <div class="flex-1"></div>
        <button class="tool-btn" data-wf-action="close" title="Close (Esc)" aria-label="Close workflows"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div id="wf-content" class="workflow-content"></div>
    </div>
  </div>`);
  document.body.append(overlay);
  bindEvents();
  await loadWorkflowCatalog();
}
