import { describe, it, expect } from "bun:test";
import {
  ProjectDocSchema,
  createProjectDoc,
  newModelEntry,
  touchProject,
  exportProject,
  exportFilename,
  importProject,
  openProjectStore,
} from "./index";

function sampleProject() {
  const p = createProjectDoc("EA baseline");
  const m = newModelEntry(p, "mm/sysml-lite", "SysML Lite");
  m.model.elements.push({ id: "e1", typeId: "Block", name: "Vehicle", properties: {} });
  m.view.positions["e1"] = { x: 80, y: 80 };
  p.activeModelId = m.id;
  return p;
}

describe("project schema", () => {
  it("roundtrips parse → toJSON → parse", () => {
    const p = sampleProject();
    const again = ProjectDocSchema.parse(JSON.parse(JSON.stringify(p)));
    expect(again).toEqual(p);
    expect(again.models[0]!.model.elements[0]!.name).toBe("Vehicle");
  });

  it("rejects an invalid project with a path'd issue", () => {
    const bad = { formatVersion: 2, id: "", name: "" };
    const r = ProjectDocSchema.safeParse(bad);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.length).toBeGreaterThan(0);
  });

  it("allocates unique sequential model ids", () => {
    const p = createProjectDoc();
    const a = newModelEntry(p, "mm/a", "A");
    const b = newModelEntry(p, "mm/b", "B");
    expect(a.id).toBe("model-1");
    expect(b.id).toBe("model-2");
    newModelEntry(p, "mm/a", "A");
    expect(p.models.length).toBe(3);
  });

  it("touchProject bumps updatedAt", () => {
    const p = createProjectDoc();
    const before = p.updatedAt;
    const later = touchProject(p);
    expect(new Date(later.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(before).getTime());
  });
});

describe("serialize", () => {
  it("exports a JSON blob with a derived filename", async () => {
    const p = sampleProject();
    const blob = exportProject(p);
    expect(blob.type.startsWith("application/json")).toBe(true);
    expect(exportFilename(p)).toBe("EA-baseline.lazhar.json");

    const round = await importProject(new File([blob], "x.lazhar.json", { type: "application/json" }));
    expect(round.ok).toBe(true);
    if (round.ok) expect(round.doc.name).toBe("EA baseline");
  });

  it("import rejects garbage and schema violations with readable errors", async () => {
    const junk = await importProject(new File(["not json{"], "junk.json"));
    expect(junk.ok).toBe(false);
    if (!junk.ok) expect(junk.errors[0]).toContain("not valid JSON");

    const wrong = await importProject(new File([JSON.stringify({ hello: 1 })], "wrong.json"));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.errors.length).toBeGreaterThan(0);
  });
});

describe("project store (OPFS with in-memory fallback)", () => {
  it("save → list → load → remove roundtrip", async () => {
    const store = await openProjectStore();
    const p = sampleProject();
    await store.save(p);

    const listed = await store.list();
    expect(listed.some((x) => x.id === p.id)).toBe(true);

    const loaded = await store.load(p.id);
    expect(loaded).not.toBeNull();
    expect(loaded!.name).toBe("EA baseline");
    expect(loaded!.models[0]!.view.positions["e1"]).toEqual({ x: 80, y: 80 });

    await store.remove(p.id);
    expect(await store.load(p.id)).toBeNull();
  });

  it("load returns null for unknown ids", async () => {
    const store = await openProjectStore();
    expect(await store.load("does-not-exist")).toBeNull();
  });
});
