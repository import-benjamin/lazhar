import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ModelDoc } from "@repo/core";
import { ModelDocSchema } from "@repo/store";
import { ModelOpSchema } from "./ops";
import type { Workspace } from "./workspace";
import type { Bridge } from "./bridge";

/**
 * Registers the Lazhar tool surface on an MCP server. Every tool returns a
 * JSON text payload; handlers translate workspace errors into
 * `isError: true` results so the LLM sees them as tool failures.
 */
export interface ToolsOptions {
  /** Editor origin used to build the appUrl returned by bridge_connect. */
  appUrl?: string;
}

export function registerTools(server: McpServer, ws: Workspace, bridge: Bridge | null, opts: ToolsOptions = {}): void {
  const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
  const runAsync = async (fn: () => Promise<unknown>) => {
    try {
      return json(await fn());
    } catch (e) {
      return { isError: true as const, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
    }
  };
  /** Push the current workspace state to live editors after a mutation. */
  const changed = () => bridge?.broadcastModelSync();

  // --- projects -------------------------------------------------------------

  server.registerTool(
    "projects_list",
    { description: "List `.lazhar.json` projects in the workspace directory.", inputSchema: {} },
    () => runAsync(() => ws.listProjects()),
  );

  server.registerTool(
    "project_open",
    {
      description: "Open a `.lazhar.json` project file (absolute path, or relative to the workspace dir). Makes it the active project for all other tools.",
      inputSchema: { path: z.string().min(1).describe("Path to the .lazhar.json project file") },
    },
    ({ path: p }) => runAsync(async () => {
      const file = p.endsWith(".lazhar.json") && !p.includes("/") ? `${ws.dir}/${p}` : p;
      const res = await ws.openProject(file);
      return { ...res, project: res.ok ? { id: ws.project!.id, name: ws.project!.name, models: ws.project!.models.map((m) => ({ id: m.id, name: m.name, metamodelId: m.metamodelId })) } : undefined };
    }),
  );

  server.registerTool(
    "project_create",
    {
      description: "Create a new empty project in the workspace dir and open it.",
      inputSchema: { name: z.string().min(1).default("Untitled project") },
    },
    ({ name }) => runAsync(async () => {
      const doc = await ws.createProject(name);
      return { id: doc.id, name: doc.name, file: ws.projectPath };
    }),
  );

  server.registerTool(
    "project_status",
    {
      description: "Current project, its models, loaded metamodels, and live-bridge clients.",
      inputSchema: {},
    },
    () => runAsync(async () => ({
      project: ws.project ? { id: ws.project.id, name: ws.project.name, file: ws.projectPath, models: ws.project.models.map((m) => ({ id: m.id, name: m.name, metamodelId: m.metamodelId, metamodelLabel: m.metamodelLabel })) } : null,
      workspaceDir: ws.dir,
      metamodels: [...ws.metamodels.values()].map((m) => ({ key: m.key, docId: m.docId, label: m.label, pluginId: m.pluginId })),
      metamodelLoadErrors: ws.loadErrors,
      bridge: bridge ? { port: bridge.port, clients: bridge.clientSummaries() } : null,
    })),
  );

  // --- metamodels -------------------------------------------------------------

  server.registerTool(
    "metamodels_list",
    { description: "List loaded metamodels (modeling languages) available for new models.", inputSchema: {} },
    () => runAsync(async () => [...ws.metamodels.values()].map((m) => ({
      key: m.key,
      docId: m.docId,
      label: m.label,
      pluginId: m.pluginId,
      elementTypes: m.compiled.elementTypes.length,
      relationshipTypes: m.compiled.relationshipTypes.length,
    }))),
  );

  server.registerTool(
    "metamodel_describe",
    {
      description: "Full description of a metamodel: element types with properties, relationship types, and allowed source→relationship→target triples. Read this before creating elements or connections.",
      inputSchema: { key: z.string().min(1).describe("Metamodel key, e.g. \"network-lite\" or \"sysml-lite\"") },
    },
    ({ key }) => runAsync(async () => {
      const mm = ws.metamodelByKey(key);
      if (!mm) throw new Error(`unknown metamodel "${key}" — known: ${[...ws.metamodels.keys()].join(", ") || "none"}`);
      const c = mm.compiled;
      const relName = (idx: number) => c.relationshipTypes[idx]?.id ?? `#${idx}`;
      return {
        key: mm.key,
        docId: mm.docId,
        label: mm.label,
        version: c.version,
        elementTypes: c.elementTypes.map((t) => ({
          id: t.id,
          name: t.name,
          categoryId: t.categoryId,
          abstract: t.abstract,
          description: t.description,
          properties: [...t.properties.values()].map((p) => ({ id: p.id, type: p.type, required: p.required, default: p.default, description: p.description })),
          outgoingRelationships: [...t.outgoing].map(relName),
          incomingRelationships: [...t.incoming].map(relName),
        })),
        relationshipTypes: c.relationshipTypes.map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          symmetric: r.symmetric,
          description: r.description,
          properties: [...r.properties.values()].map((p) => ({ id: p.id, type: p.type, required: p.required, default: p.default })),
        })),
      };
    }),
  );

  // --- models -----------------------------------------------------------------

  server.registerTool(
    "models_list",
    { description: "List models in the open project.", inputSchema: {} },
    () => runAsync(async () => ws.requireProject().models.map((m) => ({
      id: m.id,
      name: m.name,
      metamodelId: m.metamodelId,
      metamodelLabel: m.metamodelLabel,
      elements: m.model.elements.length,
      relationships: m.model.relationships.length,
    }))),
  );

  server.registerTool(
    "model_create",
    {
      description: "Create a new empty model in the open project, against a loaded metamodel.",
      inputSchema: {
        metamodelKey: z.string().min(1).describe("e.g. \"network-lite\", \"sysml-lite\", \"essential-lite\""),
        name: z.string().optional(),
      },
    },
    ({ metamodelKey, name }) => runAsync(async () => {
      const entry = ws.createModel(metamodelKey, name);
      await ws.saveProject();
      changed();
      return { id: entry.id, name: entry.name, metamodelId: entry.metamodelId };
    }),
  );

  server.registerTool(
    "model_delete",
    { description: "Delete a model from the open project.", inputSchema: { modelId: z.string().min(1) } },
    ({ modelId }) => runAsync(async () => { ws.deleteModel(modelId); await ws.saveProject(); changed(); return { deleted: modelId }; }),
  );

  server.registerTool(
    "model_get",
    {
      description: "Full model document (elements + relationships), validation diagnostics, and the rendered Markdown specification.",
      inputSchema: { modelId: z.string().min(1) },
    },
    ({ modelId }) => runAsync(async () => {
      const { entry, session } = ws.sessionFor(modelId);
      return {
        id: entry.id,
        name: entry.name,
        metamodelId: entry.metamodelId,
        doc: session.toDocument(),
        diagnostics: session.validate(),
        spec: ws.specFor(modelId),
      };
    }),
  );

  server.registerTool(
    "model_apply",
    {
      description: "Apply a batch of model ops transactionally (addElement, removeElement, renameElement, setProperty, connect, disconnect, batch). Conform-checked; on rejection the batch rolls back and errors are returned. The project file is saved on success.",
      inputSchema: {
        modelId: z.string().min(1),
        ops: z.array(ModelOpSchema).min(1),
      },
    },
    ({ modelId, ops }) => runAsync(async () => { const r = await ws.applyOps(modelId, ops); if (r.ok) changed(); return r; }),
  );

  server.registerTool(
    "model_replace",
    {
      description: "Replace a whole model document at once — the efficient way to push a complete LLM-generated design. The doc is loaded in diagnose mode and diagnostics are reported.",
      inputSchema: { modelId: z.string().min(1), doc: ModelDocSchema },
    },
    ({ modelId, doc }) => runAsync(async () => { const r = await ws.replaceModel(modelId, doc as ModelDoc); changed(); return r; }),
  );

  server.registerTool(
    "model_validate",
    { description: "Run validation on a model and return diagnostics (errors and warnings).", inputSchema: { modelId: z.string().min(1) } },
    ({ modelId }) => runAsync(async () => ({ diagnostics: ws.validate(modelId) })),
  );

  server.registerTool(
    "model_query",
    {
      description: "List elements of a model, optionally filtered by typeId and/or name substring.",
      inputSchema: {
        modelId: z.string().min(1),
        typeId: z.string().optional(),
        nameContains: z.string().optional(),
      },
    },
    ({ modelId, typeId, nameContains }) => runAsync(async () => ({ elements: ws.query(modelId, { typeId, nameContains }) })),
  );

  server.registerTool(
    "model_neighbors",
    {
      description: "Outgoing and incoming relationships of one element.",
      inputSchema: { modelId: z.string().min(1), elementId: z.string().min(1) },
    },
    ({ modelId, elementId }) => runAsync(async () => ws.neighbors(modelId, elementId)),
  );

  server.registerTool(
    "spec_render",
    {
      description: "Render the model's Markdown specification (same deterministic output as the editor's hand-off).",
      inputSchema: { modelId: z.string().min(1) },
    },
    ({ modelId }) => runAsync(async () => ({ spec: ws.specFor(modelId) })),
  );

  // --- live bridge --------------------------------------------------------------

  server.registerTool(
    "bridge_status",
    {
      description: "Live-bridge (WebSocket) status: how many editor clients are connected and their labels. Empty when the server was not started with --ws.",
      inputSchema: {},
    },
    () => runAsync(async () => bridge ? { port: bridge.port, clients: bridge.clientSummaries() } : { enabled: false }),
  );

  // --- JSON I/O (lazhar.json-io plugin) -----------------------------------------

  server.registerTool(
    "json_parse",
    {
      description: "Parse a JSON string into a structured value (json-io plugin: json-parse step). Useful for feeding LLM-generated JSON into model_replace.",
      inputSchema: { raw: z.string().min(1) },
    },
    ({ raw }) => runAsync(() => JSON.parse(raw)),
  );

  server.registerTool(
    "json_stringify",
    {
      description: "Serialize a JSON value to a pretty-printed string (json-io plugin: json-stringify step).",
      inputSchema: { value: z.unknown() },
    },
    ({ value }) => runAsync(async () => JSON.stringify(value, null, 2)),
  );

  server.registerTool(
    "model_to_json",
    {
      description: "Get the current model as a raw JSON document (json-io plugin: model-to-json step). Same as model_get.doc but without diagnostics/spec.",
      inputSchema: { modelId: z.string().min(1) },
    },
    ({ modelId }) => runAsync(async () => ws.sessionFor(modelId).session.toDocument()),
  );

  // --- package.json explorer (lazhar.package-json plugin) ---------------------

  server.registerTool(
    "package_fetch",
    {
      description: "Fetch a package.json from a CDN (unpkg/jsdelivr) by name and optional version (package-json plugin: fetch-package step).",
      inputSchema: {
        name: z.string().min(1).describe("npm package name, e.g. \"lucide\" or \"@scope/pkg\""),
        version: z.string().optional().describe("Version or dist-tag; defaults to latest"),
        cdn: z.enum(["unpkg", "jsdelivr"]).optional().describe("CDN to use (default unpkg)"),
      },
    },
    ({ name, version, cdn }) => runAsync(async () => {
      const base = cdn === "jsdelivr"
        ? `https://cdn.jsdelivr.net/npm/${name}${version ? `@${version}` : ""}/package.json`
        : `https://unpkg.com/${name}${version ? `@${version}` : ""}/package.json`;
      const res = await fetch(base);
      if (!res.ok) throw new Error(`fetch ${base}: HTTP ${res.status}`);
      return res.json();
    }),
  );

  server.registerTool(
    "package_resolve_deps",
    {
      description: "Resolve a package's dependency graph recursively from CDNs (package-json plugin: resolve-deps step). Returns a nested tree of dependencies with versions.",
      inputSchema: {
        name: z.string().min(1),
        version: z.string().optional(),
        maxDepth: z.number().int().min(0).max(5).optional().describe("Max recursion depth (default 2)"),
      },
    },
    ({ name, version, maxDepth }) => runAsync(async () => {
      const seen = new Set<string>();
      const resolve = async (n: string, v: string | undefined, depth: number): Promise<unknown> => {
        const key = `${n}@${v ?? "latest"}`;
        if (seen.has(key) || depth > (maxDepth ?? 2)) return { name: n, version: v ?? "latest", dependencies: [], deduped: seen.has(key) };
        seen.add(key);
        const url = `https://unpkg.com/${n}${v ? `@${v}` : ""}/package.json`;
        const res = await fetch(url);
        if (!res.ok) return { name: n, version: v, dependencies: [], error: `HTTP ${res.status}` };
        const pkg = (await res.json()) as { name?: string; version?: string; dependencies?: Record<string, string> };
        const children = [];
        for (const [dn, dr] of Object.entries(pkg.dependencies ?? {})) {
          children.push(await resolve(dn, dr, depth + 1));
        }
        return { name: pkg.name ?? n, version: pkg.version ?? v ?? "latest", dependencies: children };
      };
      return resolve(name, version, 0);
    }),
  );

  server.registerTool(
    "bridge_connect",
    {
      description: "Tell a browser editor to connect to the live bridge: returns the exact app URL to open (it carries ?bridge=ws://127.0.0.1:<port>, which makes the editor connect and show the live feed immediately). Open that URL in the app's Browser panel or any local browser, then open the same project file in the editor. Also reports already-connected editors.",
      inputSchema: {
        appUrl: z.string().optional().describe("Editor origin, e.g. http://localhost:5173 (default) or the GitHub Pages URL"),
      },
    },
    ({ appUrl }) => runAsync(async () => {
      if (!bridge) return { enabled: false, note: "server was started without --ws <port> — restart with e.g. bun run mcp:ws" };
      const bridgeUrl = `ws://127.0.0.1:${bridge.port}`;
      const origin = (appUrl ?? opts.appUrl ?? "http://localhost:5173").replace(/\/+$/, "");
      return {
        enabled: true,
        bridgeUrl,
        appUrl: `${origin}/?bridge=${encodeURIComponent(bridgeUrl)}`,
        instruction: "Open appUrl in a browser, then in the app use Open project and pick the same .lazhar.json this server has open — the status bar pill turns 'live' and the model syncs both ways.",
        clients: bridge.clientSummaries(),
      };
    }),
  );
}
