import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Workspace } from "./workspace";
import { registerTools } from "./tools";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

interface Ctx {
  client: Client;
  ws: Workspace;
  dir: string;
}

async function makeServer(): Promise<Ctx> {
  const dir = await mkdtemp(path.join(tmpdir(), "lazhar-mcp-test-"));
  const ws = new Workspace({ dir, pluginsDir: path.join(repoRoot, "plugins") });
  const errors = await ws.loadMetamodels();
  expect(errors).toEqual([]);
  const server = new McpServer({ name: "lazhar-test", version: "0.0.0" }, { capabilities: { tools: {} } });
  registerTools(server, ws, null);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return { client, ws, dir };
}

async function call<T = Record<string, unknown>>(ctx: Ctx, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await ctx.client.callTool({ name, arguments: args });
  if (res.isError) throw new Error(`tool ${name} failed: ${JSON.stringify(res.content)}`);
  const text = (res.content as { type: string; text: string }[])[0]!.text;
  return JSON.parse(text) as T;
}

let ctx: Ctx;
let cleanupDir: string;

beforeEach(async () => {
  ctx = await makeServer();
  cleanupDir = ctx.dir;
});

afterEach(async () => {
  await ctx.client.close();
  await rm(cleanupDir, { recursive: true, force: true });
});

describe("lazhar mcp server", () => {
  test("metamodels_list includes the bundled plugins", async () => {
    const list = await call<{ key: string }[]>(ctx, "metamodels_list");
    const keys = list.map((m) => m.key);
    expect(keys).toContain("network-lite");
    expect(keys).toContain("sysml-lite");
    expect(keys).toContain("essential-lite");
  });

  test("metamodel_describe exposes types, relations and properties", async () => {
    const mm = await call<{ elementTypes: { id: string; abstract: boolean }[]; relationshipTypes: { id: string }[] }>(ctx, "metamodel_describe", { key: "network-lite" });
    expect(mm.elementTypes.some((t) => t.id === "Host" && !t.abstract)).toBe(true);
    expect(mm.elementTypes.some((t) => t.id === "NetworkElement" && t.abstract)).toBe(true);
    expect(mm.relationshipTypes.some((r) => r.id === "connects")).toBe(true);
  });

  test("full co-design flow: create project, model, apply ops, validate, query, spec", async () => {
    const created = await call<{ file: string }>(ctx, "project_create", { name: "Demo" });
    expect(created.file).toContain("demo.lazhar.json");

    const model = await call<{ id: string; metamodelId: string }>(ctx, "model_create", { metamodelKey: "network-lite", name: "Topology" });
    expect(model.metamodelId).toContain("network-lite");

    const applied = await call<{ ok: boolean; diagnostics: unknown[] }>(ctx, "model_apply", {
      modelId: model.id,
      ops: [
        { type: "addElement", id: "net-1", typeId: "Network", name: "Corp network" },
        { type: "addElement", id: "sub-1", typeId: "Subnet", name: "DMZ" },
        { type: "addElement", id: "host-1", typeId: "Host", name: "web-1" },
        { type: "addElement", id: "if-1", typeId: "Interface", name: "eth0" },
        { type: "connect", id: "r1", typeId: "contains", source: "net-1", target: "sub-1" },
        { type: "connect", id: "r2", typeId: "connects", source: "host-1", target: "if-1" },
        { type: "connect", id: "r3", typeId: "connects", source: "if-1", target: "sub-1" },
        { type: "setProperty", elementId: "host-1", propertyId: "address", value: "10.0.0.8" },
        { type: "setProperty", elementId: "if-1", propertyId: "address", value: "10.0.0.1" },
        { type: "setProperty", elementId: "sub-1", propertyId: "cidr", value: "10.0.0.0/24" },
      ],
    });
    expect(applied.ok).toBe(true);

    const got = await call<{ doc: { elements: { id: string }[]; relationships: { id: string }[] }; diagnostics: { severity: string }[]; spec: string }>(ctx, "model_get", { modelId: model.id });
    expect(got.doc.elements.map((e) => e.id).sort()).toEqual(["host-1", "if-1", "net-1", "sub-1"]);
    expect(got.doc.relationships.map((r) => r.id).sort()).toEqual(["r1", "r2", "r3"]);
    expect(got.spec).toContain("# Topology — Specification");
    expect(got.spec).toContain("web-1");

    const queried = await call<{ elements: { id: string; typeId: string }[] }>(ctx, "model_query", { modelId: model.id, typeId: "Host" });
    expect(queried.elements.map((e) => e.id)).toEqual(["host-1"]);

    const neighbors = await call<{ outgoing: { id: string; target: string }[]; incoming: { id: string; source: string }[] }>(ctx, "model_neighbors", { modelId: model.id, elementId: "sub-1" });
    expect(neighbors.incoming.some((r) => r.source === "if-1")).toBe(true);

    const validation = await call<{ diagnostics: { severity: string; code: string }[] }>(ctx, "model_validate", { modelId: model.id });
    expect(validation.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  test("invalid connection is rejected and rolled back", async () => {
    await call(ctx, "project_create", { name: "Bad" });
    const model = await call<{ id: string }>(ctx, "model_create", { metamodelKey: "network-lite" });
    await call(ctx, "model_apply", {
      modelId: model.id,
      ops: [{ type: "addElement", id: "a", typeId: "Host", name: "A" }],
    });
    const res = await call<{ ok: boolean; error?: string; diagnostics: { message: string }[] }>(ctx, "model_apply", {
      modelId: model.id,
      ops: [
        { type: "addElement", id: "b", typeId: "Host", name: "B" },
        { type: "connect", id: "rx", typeId: "routesTo", source: "a", target: "b" }, // hosts don't routeTo hosts
      ],
    });
    expect(res.ok).toBe(false);
    // rollback: b must not exist
    const got = await call<{ doc: { elements: { id: string }[] } }>(ctx, "model_get", { modelId: model.id });
    expect(got.doc.elements.map((e) => e.id)).toEqual(["a"]);
  });

  test("model_replace pushes a whole document and reports diagnostics", async () => {
    await call(ctx, "project_create", { name: "Replace" });
    const model = await call<{ id: string; metamodelId: string }>(ctx, "model_create", { metamodelKey: "sysml-lite" });
    const res = await call<{ ok: boolean; diagnostics: unknown[] }>(ctx, "model_replace", {
      modelId: model.id,
      doc: {
        metamodelId: model.metamodelId,
        elements: [{ id: "e1", typeId: "Block", name: "Flight computer", properties: {} }],
        relationships: [],
      },
    });
    expect(res.ok).toBe(true);
    const got = await call<{ doc: { elements: { name: string }[] } }>(ctx, "model_get", { modelId: model.id });
    expect(got.doc.elements[0]?.name).toBe("Flight computer");
  });

  test("bridge_connect reports disabled without --ws", async () => {
    const res = await call<{ enabled: boolean; note?: string }>(ctx, "bridge_connect");
    expect(res.enabled).toBe(false);
    expect(res.note).toContain("--ws");
  });

  test("bridge_connect returns the app URL carrying the bridge param", async () => {
    const { Bridge } = await import("./bridge");
    const bridge = new Bridge(ctx.ws, 19300 + Math.floor(Math.random() * 500), "mcp-test");
    bridge.start();
    try {
      const server2 = new McpServer({ name: "lazhar-test-2", version: "0.0.0" }, { capabilities: { tools: {} } });
      registerTools(server2, ctx.ws, bridge, { appUrl: "http://localhost:5173" });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const client2 = new Client({ name: "test-client-2", version: "0.0.0" });
      await Promise.all([client2.connect(ct), server2.connect(st)]);
      const res = await client2.callTool({ name: "bridge_connect", arguments: {} });
      const text = (res.content as { text: string }[])[0]!.text;
      const info = JSON.parse(text);
      expect(info.enabled).toBe(true);
      expect(info.bridgeUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/);
      expect(info.appUrl).toBe(`${info.appUrl.split("?")[0]}?bridge=${encodeURIComponent(info.bridgeUrl)}`);
      expect(info.appUrl.startsWith("http://localhost:5173/?bridge=")).toBe(true);
      await client2.close();
    } finally {
      bridge.stop();
    }
  });

  test("project file round-trips through disk", async () => {
    const created = await call<{ file: string }>(ctx, "project_create", { name: "Persisted" });
    const model = await call<{ id: string }>(ctx, "model_create", { metamodelKey: "essential-lite" });
    await call(ctx, "model_apply", { modelId: model.id, ops: [{ type: "addElement", id: "e1", typeId: "Actor", name: "User" }] });

    // reopen from disk in a fresh workspace
    const dir2 = await mkdtemp(path.join(tmpdir(), "lazhar-mcp-test2-"));
    try {
      const ws2 = new Workspace({ dir: dir2, pluginsDir: path.join(repoRoot, "plugins") });
      await ws2.loadMetamodels();
      const res = await ws2.openProject(created.file);
      expect(res.ok).toBe(true);
      const doc = ws2.sessionFor(model.id).session.toDocument();
      expect(doc.elements[0]?.name).toBe("User");
    } finally {
      await rm(dir2, { recursive: true, force: true });
    }
  });
});
