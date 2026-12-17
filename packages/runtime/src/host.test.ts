import { describe, expect, test } from "bun:test";
import { PluginHost, type PluginSource, type HostPolicy } from "./host";
import type { Capabilities } from "@repo/plugin-api";

function source(manifest: unknown, files: Record<string, string> = {}): PluginSource {
  return {
    origin: "installed",
    readManifest: async () => manifest,
    readText: async (p) => {
      if (p === "./manifest.json") return JSON.stringify(manifest);
      const f = files[p];
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return f;
    },
    resolveModule: (p) => `file:///plugins/${p}`,
  };
}

const kv = {
  get: async (key: string) => kvMap.get(key),
  set: async (key: string, value: unknown) => { kvMap.set(key, value); },
  delete: async (key: string) => { kvMap.delete(key); },
};
const kvMap = new Map<string, unknown>();

const deps = {
  policy: {
    maxTier: () => "sandboxed" as const,
    grant: async (_id: string, requested: Capabilities) => requested,
  } satisfies HostPolicy,
  workerUrl: "file:///worker.js",
  kv,
  log: () => {},
};

const declarativeManifest = {
  id: "acme.demo",
  name: "Demo",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    metamodels: [{ id: "core", file: "./metamodel.json" }],
    constraints: [
      { id: "req-text", name: "Requirement text", doc: { kind: "requiredProperty", typeId: "Requirement", propertyId: "text" } },
    ],
  },
};

const metamodelJson = JSON.stringify({
  id: "acme.demo-mm",
  name: "Demo MM",
  version: "1.0.0",
  categories: [{ id: "c", name: "C" }],
  elementTypes: [{ id: "Requirement", name: "Requirement", categoryId: "c" }],
  relationshipTypes: [],
  specializations: [],
  tripleRules: [],
});

describe("PluginHost", () => {
  test("installs a declarative plugin and registers compiled metamodels", async () => {
    const host = new PluginHost(deps);
    const r = await host.install(source(declarativeManifest, { "./metamodel.json": metamodelJson }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.tier).toBe("declarative");

    const entries = host.registries.metamodels.list();
    expect(entries.length).toBe(1);
    const e = entries[0]!;
    expect(e.qid).toBe("acme.demo/metamodels/core");
    expect(e.doc.id).toBe("acme.demo-mm");
    expect(e.compiled.typeOf("Requirement")).toBeDefined();
    expect(e.snapshot.id).toBe("acme.demo-mm");
  });

  test("uninstall removes every contribution (atomicity)", async () => {
    const host = new PluginHost(deps);
    const r = await host.install(source(declarativeManifest, { "./metamodel.json": metamodelJson }));
    expect(r.ok).toBe(true);
    host.uninstall("acme.demo");
    expect(host.registries.metamodels.list().length).toBe(0);
    expect(host.list().length).toBe(0);
  });

  test("a plugin with handlers but no main is rejected with a diagnostic", async () => {
    const host = new PluginHost(deps);
    const m = { ...declarativeManifest, contributes: { exporters: [{ id: "md", name: "Markdown", produces: ["text/markdown"] }] } };
    const r = await host.install(source(m));
    expect(r.ok).toBe(false);
    expect(r.diagnostics.some((d) => d.code === "plugin.missing-main")).toBe(true);
    expect(host.registries.exporters.list().length).toBe(0);
  });

  test("the host caps the tier: a sandboxed plugin is denied for declarative-only origins", async () => {
    const host = new PluginHost({ ...deps, policy: { maxTier: () => "declarative", grant: async (_i, r) => r } });
    const m = {
      ...declarativeManifest,
      main: "./index.js",
      contributes: { ...declarativeManifest.contributes, steps: [{ id: "s", name: "S", inputs: {}, outputs: {} }] },
    };
    const r = await host.install(source(m, { "./index.js": "" }));
    expect(r.ok).toBe(false);
    expect(r.diagnostics.some((d) => d.code === "plugin.tier-denied")).toBe(true);
  });

  test("an unreadable metamodel file produces a diagnostic, not a throw", async () => {
    const host = new PluginHost(deps);
    const r = await host.install(source(declarativeManifest));
    expect(r.ok).toBe(false);
    expect(r.diagnostics.some((d) => d.code === "plugin.metamodel-unreadable")).toBe(true);
  });
});
