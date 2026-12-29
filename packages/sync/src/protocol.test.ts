import { describe, expect, test } from "bun:test";
import { decodeMessage, encodeMessage, hello, modelSync, PROTOCOL_VERSION, type CatalogMessage, type ProjectPushMessage, type ProjectPushResultMessage, type ProjectSyncMessage, type SyncMessage } from "./index";

describe("sync protocol", () => {
  test("hello round-trips", () => {
    const msg = hello("editor-1", "editor", "Lazhar editor");
    const decoded = decodeMessage(encodeMessage(msg));
    expect(decoded).toEqual({ ok: true, message: msg });
  });

  test("model-sync round-trips with a document", () => {
    const msg = modelSync({
      origin: "mcp-1",
      projectId: "p-1",
      modelId: "model-1",
      metamodelKey: "network-lite",
      doc: {
        metamodelId: "lazhar.network-lite/network-lite",
        elements: [{ id: "e1", typeId: "Host", name: "web-1", properties: {} }],
        relationships: [],
      },
      view: { positions: { e1: { x: 10, y: 20 } }, viewport: { x: 0, y: 0, scale: 1 } },
      revision: 7,
    });
    const decoded = decodeMessage(encodeMessage(msg));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.message).toEqual(msg);
  });

  test("catalog, project sync, and handoff messages round-trip", () => {
    const catalog: CatalogMessage = {
      type: "catalog",
      origin: "mcp-1",
      projects: [{ id: "p-1", name: "Demo", updatedAt: "2025-01-01", models: [{ id: "model-1", name: "Net", metamodelId: "mm", metamodelLabel: "Network-lite", elements: 3, relationships: 2 }] }],
    };
    const psync: ProjectSyncMessage = {
      type: "project-sync",
      origin: "mcp-1",
      project: {
        formatVersion: 1, id: "p-1", name: "Demo", createdAt: "2025-01-01", updatedAt: "2025-01-01",
        activeModelId: "model-1",
        models: [{ id: "model-1", name: "Net", metamodelId: "mm", metamodelLabel: "Network-lite", model: { metamodelId: "mm", elements: [], relationships: [] }, view: { positions: {}, viewport: { x: 0, y: 0, scale: 1 } } }],
      },
    };
    const push: ProjectPushMessage = { type: "project-push", origin: "e1", project: psync.project };
    const result: ProjectPushResultMessage = { type: "project-push-result", origin: "mcp-1", projectId: "p-1", ok: true, errors: [] };
    const msgs: SyncMessage[] = [catalog, psync, push, result, { type: "request", origin: "e1", kind: "project", projectId: "p-1" }];
    for (const msg of msgs) {
      const decoded = decodeMessage(encodeMessage(msg));
      expect(decoded.ok).toBe(true);
      if (decoded.ok) expect(decoded.message).toEqual(msg);
    }
  });

  test("rejects garbage and wrong shapes without throwing", () => {
    expect(decodeMessage("not json").ok).toBe(false);
    expect(decodeMessage(JSON.stringify({ type: "nope" })).ok).toBe(false);
    expect(decodeMessage(JSON.stringify({ type: "hello", protocol: 999, clientId: "x", role: "editor" })).ok).toBe(false);
    expect(decodeMessage(JSON.stringify({ type: "model-sync", origin: "x" })).ok).toBe(false);
  });

  test("protocol version is pinned", () => {
    expect(PROTOCOL_VERSION).toBe(1);
  });
});
