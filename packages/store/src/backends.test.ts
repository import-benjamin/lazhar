import { describe, expect, test, beforeEach } from "bun:test";
import { httpBackend, localStorageBackend } from "./backends";
import { createProjectDoc, touchProject } from "./project";

// bun test has no writable localStorage: stub a Map-based one
const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
};

describe("storage backends", () => {
  beforeEach(() => {
    mem.clear();
  });

  test("localStorage backend round-trips a project", async () => {
    const b = localStorageBackend();
    expect(await b.list()).toEqual([]);
    const doc = createProjectDoc("Backend test");
    await b.save(doc);
    expect((await b.list()).map((p) => p.id)).toEqual([doc.id]);
    const loaded = await b.load(doc.id);
    expect(loaded?.name).toBe("Backend test");
    await b.remove(doc.id);
    expect(await b.list()).toEqual([]);
    expect(await b.load(doc.id)).toBeNull();
  });

  test("http backend speaks REST (stubbed fetch)", async () => {
    const calls: { method: string; url: string; body?: string }[] = [];
    const store = new Map<string, string>();
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      calls.push({ method, url: u, body: init?.body as string | undefined });
      const m = u.match(/\/projects\/([^/]+)$/);
      if (method === "GET" && !m)
        return new Response(JSON.stringify([...store.keys()].map((id) => ({ id, name: "n", updatedAt: "t" }))), {
          status: 200,
        });
      if (method === "GET" && m) {
        const v = store.get(m[1]!);
        return v ? new Response(v, { status: 200 }) : new Response("nf", { status: 404 });
      }
      if (method === "PUT" && m) {
        store.set(m[1]!, init!.body as string);
        return new Response("ok", { status: 200 });
      }
      if (method === "DELETE" && m) {
        store.delete(m[1]!);
        return new Response("ok", { status: 200 });
      }
      return new Response("?", { status: 400 });
    }) as typeof fetch;
    try {
      const b = httpBackend("https://s3.example.com/lazhar", "S3 endpoint");
      const doc = touchProject(createProjectDoc("Remote"));
      await b.save(doc);
      expect(await b.load(doc.id)).toMatchObject({ id: doc.id, name: "Remote" });
      await b.remove(doc.id);
      expect(await b.load(doc.id)).toBeNull();
      expect(calls.map((c) => c.method)).toEqual(["PUT", "GET", "DELETE", "GET"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
