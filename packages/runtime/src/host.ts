import {
  MetamodelDocSchema, compileMetamodel, hasErrors, zodIssuesToDiagnostics,
  type Diagnostic, type Result,
} from "@repo/core";
import {
  analyzeManifest, parseManifest,
  type Capabilities, type Manifest, type PluginModule, type Tier,
} from "@repo/plugin-api";
import type { HostRegistries, ImporterEntry, ExporterEntry, LayoutEntry, StepEntry } from "./entries";
import { InProcessInvoker } from "./invoker/in-process";
import { WorkerInvoker } from "./invoker/worker-client";
import { DuplicateContributionError, Registry, type Disposable } from "./registry";
import { qualify } from "./qualify";
import { createServices, type KeyValueStore, type LogSink } from "./services";
import { toSnapshot } from "./snapshot";
import type { CallOptions, Invoker } from "./types";
import { verifyExports } from "./verify";

export type PluginOrigin = "first-party" | "installed";

export interface PluginSource {
  readonly origin: PluginOrigin;
  readManifest(): Promise<unknown>;
  readText(path: string): Promise<string>;
  /** URL the worker imports. Plugins must ship as ONE bundled ES module (no bare imports). */
  resolveModule(path: string): string;
  /** In-process import, only provided for bundled first-party plugins. */
  importModule?(path: string): Promise<PluginModule>;
}

export interface HostPolicy {
  /** The host, never the plugin, decides the highest tier a plugin may run in. */
  maxTier(origin: PluginOrigin, pluginId: string): Tier;
  /** Returns the granted subset of what the plugin requested (may prompt the user). */
  grant(pluginId: string, requested: Capabilities): Promise<Capabilities>;
}

export interface HostDeps {
  policy: HostPolicy;
  workerUrl: string | URL;
  kv: KeyValueStore;
  log: LogSink;
  /** Inject `semver.satisfies`. Without it, dependencies are only checked for presence. */
  satisfies?: (version: string, range: string) => boolean;
  limits?: { timeoutMs?: number; idleMs?: number };
}

export interface InstalledPlugin {
  manifest: Manifest;
  tier: Tier;
  granted: Capabilities;
  diagnostics: Diagnostic[];
}

const RANK: Record<Tier, number> = { declarative: 0, sandboxed: 1, trusted: 2 };

export class PluginHost {
  readonly registries: HostRegistries = {
    metamodels: new Registry(), constraints: new Registry(), importers: new Registry(),
    exporters: new Registry(), layouts: new Registry(), steps: new Registry(),
    notations: new Registry(), viewpoints: new Registry(), workflows: new Registry(),
  };
  private installed = new Map<string, { info: InstalledPlugin; subs: Disposable[]; invoker?: Invoker }>();

  constructor(private readonly deps: HostDeps) {}

  list(): InstalledPlugin[] { return [...this.installed.values()].map((v) => v.info); }

  uninstall(pluginId: string): void {
    const p = this.installed.get(pluginId);
    if (!p) return;
    p.subs.forEach((d) => d.dispose());
    p.invoker?.dispose();
    this.installed.delete(pluginId);
  }

  /** Atomic: either every contribution registers, or none do. */
  async install(source: PluginSource): Promise<Result<InstalledPlugin>> {
    const diagnostics: Diagnostic[] = [];
    const fail = (d: Diagnostic[] = []): Result<InstalledPlugin> => ({ ok: false, diagnostics: [...diagnostics, ...d] });

    // 1. manifest
    let raw: unknown;
    try { raw = await source.readManifest(); } catch (e) {
      return fail([{ code: "plugin.manifest-unreadable", severity: "error", message: String(e) }]);
    }
    const parsed = parseManifest(raw);
    if (!parsed.success) return fail(zodIssuesToDiagnostics(parsed.error.issues));
    const m = parsed.data;
    const src = (d: Omit<Diagnostic, "source">): Diagnostic => ({ ...d, source: m.id });

    if (this.installed.has(m.id)) return fail([src({ code: "plugin.already-installed", severity: "error", message: `"${m.id}" is already installed` })]);

    // 2. static analysis + tier decision
    const analysis = analyzeManifest(m);
    diagnostics.push(...analysis.diagnostics.map((d) => ({ ...d, source: m.id })));
    if (hasErrors(diagnostics)) return fail();

    const tier = analysis.requiredTier;
    const max = this.deps.policy.maxTier(source.origin, m.id);
    if (RANK[tier] > RANK[max])
      return fail([src({ code: "plugin.tier-denied", severity: "error", message: `Needs the "${tier}" tier; this host allows "${max}" for ${source.origin} plugins` })]);

    // 3. dependencies
    for (const [dep, range] of Object.entries(m.dependencies)) {
      const d = this.installed.get(dep);
      if (!d) diagnostics.push(src({ code: "plugin.missing-dependency", severity: "error", message: `Requires plugin "${dep}"` }));
      else if (this.deps.satisfies && !this.deps.satisfies(d.info.manifest.version, range))
        diagnostics.push(src({ code: "plugin.dependency-version", severity: "error", message: `Requires ${dep}@${range}, found ${d.info.manifest.version}` }));
    }
    if (hasErrors(diagnostics)) return fail();

    // 4. capabilities (granted <= requested)
    const granted = await this.deps.policy.grant(m.id, m.capabilities);
    for (const cap of Object.keys(m.capabilities) as (keyof Capabilities)[])
      if (!granted[cap]) diagnostics.push(src({ code: "plugin.capability-denied", severity: "warning", message: `Capability "${cap}" not granted; handlers will run without it` }));

    // 5. invoker + module verification
    const services = createServices(m.id, granted, { log: this.deps.log, kv: this.deps.kv });
    let invoker: Invoker | undefined;
    let trustedModule: PluginModule | undefined;

    if (tier !== "declarative") {
      invoker = tier === "trusted"
        ? await this.makeTrusted(source, m, services)
        : new WorkerInvoker({
            services, workerUrl: this.deps.workerUrl, moduleUrl: source.resolveModule(m.main!),
            timeoutMs: this.deps.limits?.timeoutMs, idleMs: this.deps.limits?.idleMs,
          });
      if (!invoker) return fail([src({ code: "plugin.no-in-process-loader", severity: "error", message: "Trusted tier requires a bundled first-party plugin" })]);

      try {
        diagnostics.push(...verifyExports(m, await invoker.probe()));
        if (tier === "trusted") trustedModule = await (invoker as InProcessInvoker).loadModule();
      } catch (e) {
        invoker.dispose();
        return fail([src({ code: "plugin.load-failed", severity: "error", message: e instanceof Error ? e.message : String(e) })]);
      }
      if (hasErrors(diagnostics)) { invoker.dispose(); return fail(); }
    }

    // 6. register, all or nothing
    const subs: Disposable[] = [];
    try {
      await this.register(m, source, invoker, trustedModule, subs, diagnostics);
    } catch (e) {
      subs.forEach((d) => d.dispose());
      invoker?.dispose();
      const message = e instanceof DuplicateContributionError ? e.message : e instanceof Error ? e.message : String(e);
      return fail([src({ code: "plugin.register-failed", severity: "error", message })]);
    }
    if (hasErrors(diagnostics)) { subs.forEach((d) => d.dispose()); invoker?.dispose(); return fail(); }

    const info: InstalledPlugin = { manifest: m, tier, granted, diagnostics };
    this.installed.set(m.id, { info, subs, invoker });
    return { ok: true, value: info, diagnostics };
  }

  private async makeTrusted(source: PluginSource, m: Manifest, services: ReturnType<typeof createServices>) {
    if (source.origin !== "first-party" || !source.importModule || !m.main) return undefined;
    return new InProcessInvoker(() => source.importModule!(m.main!), services);
  }

  private async register(
    m: Manifest, source: PluginSource, invoker: Invoker | undefined, mod: PluginModule | undefined,
    subs: Disposable[], diagnostics: Diagnostic[],
  ) {
    const R = this.registries;
    const c = m.contributes;
    const q = (kind: string, id: string) => qualify(m.id, kind, id);
    const base = (kind: string, id: string) => ({ qid: q(kind, id), pluginId: m.id });
    const add = <T>(r: Registry<T>, qid: string, v: T) => { subs.push(r.register(qid, v)); };
    const call = (kind: "importers" | "exporters" | "layouts" | "steps", id: string, method: string) =>
      (...a: unknown[]) => {
        const opts = a.pop() as CallOptions | undefined;
        return invoker!.call(kind, id, method, a, opts);
      };
    const read = (p: string) => source.readText(p);

    // metamodels: data, parsed + compiled at install time so errors surface immediately
    const docIds = new Set<string>();
    for (const d of c.metamodels) {
      let json: unknown;
      try { json = JSON.parse(await source.readText(d.file)); } catch (e) {
        diagnostics.push({ code: "plugin.metamodel-unreadable", severity: "error", source: m.id, message: `${d.file}: ${e instanceof Error ? e.message : e}` });
        continue;
      }
      const doc = MetamodelDocSchema.safeParse(json);
      if (!doc.success) { diagnostics.push(...zodIssuesToDiagnostics(doc.error.issues).map((x) => ({ ...x, source: m.id }))); continue; }
      const compiled = compileMetamodel(doc.data);
      if (!compiled.ok) { diagnostics.push(...compiled.diagnostics.map((x) => ({ ...x, source: m.id }))); continue; }
      docIds.add(doc.data.id);
      add(R.metamodels, q("metamodels", d.id), { ...base("metamodels", d.id), doc: doc.data, compiled: compiled.value, snapshot: toSnapshot(compiled.value) });
    }

    // references to metamodels are doc ids (what Model.metamodelId stores)
    const known = (id: string) => docIds.has(id) || R.metamodels.list().some((e) => e.doc.id === id);
    const refs = [...c.notations.map((n) => n.metamodel), ...c.viewpoints.map((v) => v.metamodel)];
    for (const ref of refs)
      if (!known(ref)) diagnostics.push({ code: "plugin.unknown-metamodel", severity: "warning", source: m.id, message: `Metamodel "${ref}" is not installed (yet)` });

    for (const d of c.importers) add(R.importers, q("importers", d.id), { ...base("importers", d.id), decl: d, import: call("importers", d.id, "import") as ImporterEntry["import"] });
    for (const d of c.exporters) add(R.exporters, q("exporters", d.id), { ...base("exporters", d.id), decl: d, export: call("exporters", d.id, "export") as ExporterEntry["export"] });
    for (const d of c.layouts) add(R.layouts, q("layouts", d.id), { ...base("layouts", d.id), decl: d, layout: call("layouts", d.id, "layout") as LayoutEntry["layout"] });
    for (const d of c.steps) add(R.steps, q("steps", d.id), { ...base("steps", d.id), decl: d, run: call("steps", d.id, "run") as StepEntry["run"] });

    for (const d of c.constraints) {
      if ("code" in d) {
        const handler = (mod as { constraints?: Record<string, never> } | undefined)?.constraints?.[d.id];
        add(R.constraints, q("constraints", d.id), { ...base("constraints", d.id), kind: "code", appliesTo: d.appliesTo, handler: handler! });
      } else {
        add(R.constraints, q("constraints", d.id), { ...base("constraints", d.id), kind: "declarative", doc: d.doc });
      }
    }

    for (const d of c.notations) add(R.notations, q("notations", d.id), { ...base("notations", d.id), decl: d, read });
    for (const d of c.viewpoints) add(R.viewpoints, q("viewpoints", d.id), { ...base("viewpoints", d.id), decl: d, read });
    for (const d of c.workflows) add(R.workflows, q("workflows", d.id), { ...base("workflows", d.id), decl: d, read });
  }
}

