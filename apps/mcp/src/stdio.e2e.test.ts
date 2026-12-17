import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * End-to-end: spawn the real server entrypoint over stdio and drive it with
 * an MCP client — the same way an LLM host (Vibe, Claude Desktop, …) does.
 */
describe("stdio e2e", () => {
  let dir: string;
  let client: Client;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lazhar-stdio-"));
    const entry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "index.ts");
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["run", entry, "--dir", dir],
      stderr: "pipe",
    });
    client = new Client({ name: "e2e", version: "0.0.0" });
    await client.connect(transport);
  });

  afterEach(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("initialize, list tools, co-design a network-lite model", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    for (const expected of ["projects_list", "project_create", "metamodel_describe", "model_create", "model_apply", "model_get", "model_validate", "spec_render", "bridge_status"])
      expect(names).toContain(expected);

    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name, arguments: args });
      if (res.isError) throw new Error(`${name}: ${JSON.stringify(res.content)}`);
      return JSON.parse((res.content as { text: string }[])[0]!.text);
    };

    await call("project_create", { name: "E2E" });
    const model = await call("model_create", { metamodelKey: "network-lite", name: "Edge network" });
    const applied = await call("model_apply", {
      modelId: model.id,
      ops: [
        { type: "addElement", id: "net", typeId: "Network", name: "Edge" },
        { type: "addElement", id: "sub", typeId: "Subnet", name: "Users", properties: {} },
        { type: "addElement", id: "fw", typeId: "FirewallChain", name: "Perimeter" },
        { type: "connect", id: "r1", typeId: "contains", source: "net", target: "sub" },
        { type: "connect", id: "r2", typeId: "contains", source: "net", target: "fw" },
        { type: "setProperty", elementId: "sub", propertyId: "cidr", value: "192.168.10.0/24" },
      ],
    });
    expect(applied.ok).toBe(true);

    const got = await call("model_get", { modelId: model.id });
    expect(got.doc.elements.length).toBe(3);
    expect(got.doc.relationships.length).toBe(2);
    expect(got.spec).toContain("# Edge network — Specification");
    expect(got.spec).toContain("192.168.10.0/24");

    const validation = await call("model_validate", { modelId: model.id });
    expect(validation.diagnostics.filter((d: { severity: string }) => d.severity === "error")).toEqual([]);

    const bridge = await call("bridge_status");
    expect(bridge.enabled).toBe(false); // started without --ws
  });
});
