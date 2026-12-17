import { describe, expect, test } from "bun:test";
import { ManifestSchema } from "./manifest";
import { analyzeManifest } from "./analyze";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("storage/canvas contributions", () => {
  test("storage plugin manifests parse and analyze without warnings", () => {
    for (const dir of ["storage-opfs", "storage-local", "storage-http"]) {
      const raw = JSON.parse(
        readFileSync(path.resolve(import.meta.dir, "../../../plugins", dir, "manifest.json"), "utf8")
      );
      const parsed = ManifestSchema.safeParse(raw);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        const analysis = analyzeManifest(parsed.data);
        expect(analysis.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(analysis.diagnostics.filter((d) => d.code === "plugin.unknown-contribution")).toEqual([]);
        expect(parsed.data.contributes.storage.length).toBe(1);
      }
    }
  });

  test("custom storage contribution with module file parses", () => {
    const res = ManifestSchema.safeParse({
      id: "acme.s3",
      name: "S3",
      version: "1.0.0",
      apiVersion: 1,
      contributes: { storage: [{ id: "s3", name: "S3", file: "./s3.js", kind: "custom" }] },
    });
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.contributes.storage[0]?.kind).toBe("custom");
  });

  test("canvas contribution parses", () => {
    const res = ManifestSchema.safeParse({
      id: "acme.canvas",
      name: "C",
      version: "1.0.0",
      apiVersion: 1,
      contributes: { canvases: [{ id: "svg", name: "SVG canvas", file: "./svg.js" }] },
    });
    expect(res.success).toBe(true);
  });

  test("editor contribution parses (native json kind + custom kind)", () => {
    const native = ManifestSchema.safeParse({
      id: "acme.json-editor",
      name: "JSON",
      version: "1.0.0",
      apiVersion: 1,
      contributes: { editors: [{ id: "json", name: "JSON editor" }] },
    });
    expect(native.success).toBe(true);
    if (native.success) expect(native.data.contributes.editors[0]?.kind).toBe("json");
    const custom = ManifestSchema.safeParse({
      id: "acme.tree-editor",
      name: "Tree",
      version: "1.0.0",
      apiVersion: 1,
      contributes: { editors: [{ id: "tree", name: "Tree editor", kind: "custom", file: "./tree.js" }] },
    });
    expect(custom.success).toBe(true);
    if (custom.success) expect(custom.data.contributes.editors[0]?.file).toBe("./tree.js");
  });

  test("bundled sync/canvas/exporter plugin manifests parse without warnings", () => {
    for (const dir of ["mcp-sync", "pixi-canvas", "canvas-image-export"]) {
      const raw = JSON.parse(
        readFileSync(path.resolve(import.meta.dir, "../../../plugins", dir, "manifest.json"), "utf8")
      );
      const parsed = ManifestSchema.safeParse(raw);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        const analysis = analyzeManifest(parsed.data);
        expect(analysis.diagnostics.filter((d) => d.code === "plugin.unknown-contribution")).toEqual([]);
      }
    }
    // exporter declares its canvas dependency
    const raw = JSON.parse(
      readFileSync(path.resolve(import.meta.dir, "../../../plugins/canvas-image-export/manifest.json"), "utf8")
    );
    const parsed = ManifestSchema.parse(raw);
    expect(parsed.contributes.exporters[0]?.requires).toEqual(["canvas:pixi"]);
    const sync = ManifestSchema.parse(
      JSON.parse(readFileSync(path.resolve(import.meta.dir, "../../../plugins/mcp-sync/manifest.json"), "utf8"))
    );
    expect(sync.contributes.sync[0]?.url).toBe("ws://127.0.0.1:9977");
  });
});
