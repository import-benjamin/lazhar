import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeMessage, encodeMessage, hello, modelSync, type SyncMessage } from "@repo/sync";
import { ProjectDocSchema } from "@repo/store";
import { Workspace } from "./workspace";
import { Bridge } from "./bridge";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Collect decoded messages arriving on a socket. */
function collector(ws: WebSocket, into: SyncMessage[]): void {
  ws.addEventListener("message", (ev) => {
    const decoded = decodeMessage(String(ev.data));
    if (decoded.ok) into.push(decoded.message);
  });
}

function waitFor<T>(fn: () => T | undefined, timeoutMs = 3000, label = "?"): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const v = fn();
      if (v !== undefined) return resolve(v);
      if (Date.now() - start > timeoutMs) return reject(new Error("timeout waiting for: " + label));
      setTimeout(tick, 15);
    };
    tick();
  });
}

describe("live bridge", () => {
  let dir: string;
  let ws: Workspace;
  let bridge: Bridge;
  let port: number;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lazhar-bridge-test-"));
    ws = new Workspace({ dir, pluginsDir: path.join(repoRoot, "plugins") });
    await ws.loadMetamodels();
    await ws.createProject("Bridge test");
    const entry = ws.createModel("network-lite", "Net");
    await ws.applyOps(entry.id, [{ type: "addElement", id: "e1", typeId: "Network", name: "seed" }]);
    port = 19000 + Math.floor(Math.random() * 2000);
    bridge = new Bridge(ws, port, "mcp-test");
    bridge.start();
  });

  afterEach(async () => {
    bridge.stop();
    await rm(dir, { recursive: true, force: true });
  });

  test("editor connects, receives snapshot, edits flow into the project file", async () => {
    const editorMsgs: SyncMessage[] = [];
    const sock = new WebSocket(`ws://127.0.0.1:${port}`);
    collector(sock, editorMsgs); // attach before open: the server pushes its snapshot immediately
    await new Promise<void>((res, rej) => {
      sock.addEventListener("open", () => res(), { once: true });
      sock.addEventListener("error", () => rej(new Error("ws error")), { once: true });
    });
    sock.send(encodeMessage(hello("editor-test", "editor", "test editor")));

    // bridge greets us and pushes the current model snapshot
    const snap = await waitFor(() => editorMsgs.find((m) => m.type === "model-sync" && m.origin === "mcp-test"), 3000, "initial snapshot");
    expect(snap).toMatchObject({ type: "model-sync", projectId: ws.project!.id, modelId: "model-1" });
    if (snap.type === "model-sync") {
      expect(snap.doc?.elements.map((e) => e.id)).toEqual(["e1"]);
    }
    expect(await waitFor(() => editorMsgs.find((m) => m.type === "hello" && m.clientId === "mcp-test"), 3000, "hello")).toBeTruthy();

    // editor pushes an edit
    const entry = ws.project!.models[0]!;
    sock.send(encodeMessage(modelSync({
      origin: "editor-test",
      projectId: ws.project!.id,
      modelId: entry.id,
      metamodelKey: "network-lite",
      doc: {
        metamodelId: entry.metamodelId,
        elements: [
          { id: "e1", typeId: "Network", name: "seed", properties: {} },
          { id: "e2", typeId: "Subnet", name: "DMZ", properties: { cidr: "10.0.0.0/24" } },
        ],
        relationships: [],
      },
      revision: 2,
    })));

    // workspace adopted the edit and persisted it (debounced save)
    await waitFor(() => (ws.project!.models[0]!.model.elements.length === 2 ? true : undefined), 3000, "workspace adopt edit");
    await new Promise((r) => setTimeout(r, 700)); // outlast the 400 ms debounce
    const onDisk = ProjectDocSchema.parse(JSON.parse(await readFile(path.join(dir, "bridge-test.lazhar.json"), "utf8")));
    expect(onDisk.models[0]!.model.elements.map((e) => e.id).sort()).toEqual(["e1", "e2"]);

    // a second editor sees the relayed frame
    const editor2Msgs: SyncMessage[] = [];
    const sock2 = new WebSocket(`ws://127.0.0.1:${port}`);
    collector(sock2, editor2Msgs);
    await new Promise<void>((res) => sock2.addEventListener("open", () => res(), { once: true }));
    sock.send(encodeMessage(modelSync({
      origin: "editor-test",
      projectId: ws.project!.id,
      modelId: entry.id,
      metamodelKey: "network-lite",
      doc: { metamodelId: entry.metamodelId, elements: [{ id: "e9", typeId: "Network", name: "x", properties: {} }], relationships: [] },
      revision: 3,
    })));
    const relayed = await waitFor(() => editor2Msgs.find((m) => m.type === "model-sync" && m.origin === "editor-test" && m.revision === 3), 3000, "relayed frame");
    expect(relayed).toBeTruthy();

    sock.close();
    sock2.close();
  });

  test("editor can request the catalog and a full project", async () => {
    const msgs: SyncMessage[] = [];
    const sock = new WebSocket(`ws://127.0.0.1:${port}`);
    sock.addEventListener("message", (ev) => {
      const d = decodeMessage(String(ev.data));
      if (d.ok) msgs.push(d.message);
    });
    await new Promise<void>((res, rej) => {
      sock.addEventListener("open", () => res(), { once: true });
      sock.addEventListener("error", () => rej(new Error("ws error")), { once: true });
    });
    sock.send(encodeMessage(hello("editor-cat", "editor")));

    // catalog arrives unsolicited after hello
    const catalog = await waitFor(() => msgs.find((m) => m.type === "catalog"), 3000, "catalog after hello");
    expect(catalog).toMatchObject({ type: "catalog" });
    if (catalog.type === "catalog") {
      expect(catalog.projects.length).toBeGreaterThan(0);
      expect(catalog.projects[0]!.models[0]).toMatchObject({ id: "model-1", elements: 1 });
    }

    // request the full project document
    sock.send(encodeMessage({ type: "request", origin: "editor-cat", kind: "project", projectId: ws.project!.id }));
    const psync = await waitFor(() => msgs.find((m) => m.type === "project-sync"), 3000, "project-sync");
    if (psync.type === "project-sync") {
      expect(psync.project.id).toBe(ws.project!.id);
      expect(psync.project.models[0]!.model.elements.map((e) => e.id)).toEqual(["e1"]);
    }
    sock.close();
  });
});
