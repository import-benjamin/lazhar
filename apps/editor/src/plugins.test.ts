import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EditorState } from "./state";
import { fetchMetamodelIndex, findRefForDocId, loadMetamodelByRef, type MetamodelRef } from "./plugins";

const repoRoot = path.resolve(import.meta.dir, "../../..");
const mmFile = path.join(repoRoot, "plugins/network-lite/metamodels/network-lite.json");

function stubFetch(map: Record<string, unknown>) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u in map) return new Response(JSON.stringify(map[u]), { status: 200 });
    return new Response("nf", { status: 404 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

describe("lazy metamodel loading", () => {
  test("fetchMetamodelIndex returns name+url entries without fetching metamodels", async () => {
    const restore = stubFetch({
      "/plugins/metamodels.json": [
        {
          key: "network-lite",
          pluginId: "lazhar.network-lite",
          name: "Network-lite",
          version: "0.1.0",
          url: "/plugins/network-lite/metamodels/network-lite.json",
        },
      ],
    });
    try {
      const refs = await fetchMetamodelIndex("/plugins/");
      expect(refs).toHaveLength(1);
      expect(refs[0]).toMatchObject({ key: "network-lite", name: "Network-lite" });
    } finally {
      restore();
    }
  });

  test("loadMetamodelByRef fetches and compiles only on selection", async () => {
    const raw = JSON.parse(readFileSync(mmFile, "utf8"));
    const restore = stubFetch({ "/plugins/network-lite/metamodels/network-lite.json": raw });
    try {
      const state = new EditorState();
      expect(state.metamodels.size).toBe(0); // nothing compiled yet
      const res = await loadMetamodelByRef(state, {
        key: "network-lite",
        pluginId: "lazhar.network-lite",
        name: "Network-lite",
        version: "0.1.0",
        url: "/plugins/network-lite/metamodels/network-lite.json",
      });
      expect(res.ok).toBe(true);
      expect(state.metamodels.get("network-lite")?.compiled.elementTypes.length).toBeGreaterThan(0);
    } finally {
      restore();
    }
  });

  test("findRefForDocId matches a project's metamodelId to an index entry", () => {
    const available: MetamodelRef[] = [
      {
        key: "essential-lite",
        pluginId: "lazhar.essential-lite",
        name: "Essential-lite",
        version: "0.1.0",
        url: "/plugins/essential-lite/metamodels/essential-lite.json",
      },
      {
        key: "network-lite",
        pluginId: "lazhar.network-lite",
        name: "Network-lite",
        version: "0.1.0",
        url: "/plugins/network-lite/metamodels/network-lite.json",
      },
    ];
    expect(findRefForDocId(available, "lazhar.essential-lite/essential-lite")?.key).toBe("essential-lite");
    expect(findRefForDocId(available, "lazhar.network-lite/network-lite")?.key).toBe("network-lite");
    expect(findRefForDocId(available, "unknown/metamodel")).toBeUndefined();
  });

  test("loadMetamodelByRef reports errors without throwing", async () => {
    const restore = stubFetch({ "/plugins/x.json": { nope: true } });
    try {
      const state = new EditorState();
      const res = await loadMetamodelByRef(state, {
        key: "x",
        pluginId: "p",
        name: "X",
        version: "0",
        url: "/plugins/x.json",
      });
      expect(res.ok).toBe(false);
      expect(res.errors[0]).toContain("/plugins/x.json");
    } finally {
      restore();
    }
  });
});
