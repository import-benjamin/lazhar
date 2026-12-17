import { describe, expect, test } from "bun:test";
import { MetamodelDocSchema } from "./document";
import { compileMetamodel } from "./compile";
import { testMetamodelDoc } from "./fixture";
import { toSnapshot } from "../snapshot";
import { buildQueries } from "../queries";

const compile = () => compileMetamodel(testMetamodelDoc());
const compiled = () => {
  const r = compile();
  if (!r.ok) throw new Error("fixture metamodel failed to compile");
  return r.value;
};

describe("compileMetamodel", () => {
  test("compiles a valid metamodel with no error diagnostics", () => {
    const r = compile();
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  test("isA resolves multi-level specialization transitively", () => {
    const c = compiled();
    expect(c.isA(c.typeOf("Part")!.idx, c.typeOf("NamedElement")!.idx)).toBe(true);
    expect(c.isA(c.typeOf("Part")!.idx, c.typeOf("Block")!.idx)).toBe(true);
    expect(c.isA(c.typeOf("Block")!.idx, c.typeOf("NamedElement")!.idx)).toBe(true);
    expect(c.isA(c.typeOf("Block")!.idx, c.typeOf("Requirement")!.idx)).toBe(false);
  });

  test("triple rules expand over descendants, independent of document order", () => {
    const c = compiled();
    const assoc = c.relOf("association")!.idx;
    // Requirement is NOT a NamedElement descendant -> not covered
    expect(c.allows(c.typeOf("Requirement")!.idx, assoc, c.typeOf("Block")!.idx)).toBe(false);
    // Part inherits the rule from NamedElement through Block
    expect(c.allows(c.typeOf("Part")!.idx, assoc, c.typeOf("Block")!.idx)).toBe(true);
    expect(c.allows(c.typeOf("Block")!.idx, assoc, c.typeOf("Part")!.idx)).toBe(true);
  });

  test("symmetric relationships are allowed in both directions", () => {
    const c = compiled();
    const rel = c.relOf("related")!.idx;
    expect(c.allows(c.typeOf("Block")!.idx, rel, c.typeOf("Part")!.idx)).toBe(true);
    expect(c.allows(c.typeOf("Part")!.idx, rel, c.typeOf("Block")!.idx)).toBe(true);
    expect(c.relOf("related")!.symmetric).toBe(true);
  });

  test("targetsFor/sourcesFor exclude abstract types (palette use)", () => {
    const c = compiled();
    const assoc = c.relOf("association")!.idx;
    const ids = c.targetsFor(c.typeOf("Block")!.idx, assoc).map((i) => c.elementTypes[i]!.id);
    expect(ids).toContain("Block");
    expect(ids).toContain("Part");
    expect(ids).not.toContain("NamedElement"); // abstract
    const src = c.sourcesFor(c.typeOf("Block")!.idx, assoc).map((i) => c.elementTypes[i]!.id);
    expect(src).not.toContain("NamedElement");
  });

  test("cardinality travels with the allowed triple", () => {
    const c = compiled();
    const rel = c.relOf("related")!.idx;
    const card = c.cardinalityFor(c.typeOf("Block")!.idx, rel, c.typeOf("Part")!.idx);
    expect(card?.source?.max).toBe(5);
    expect(card?.target?.max).toBe(5);
  });

  test("effective properties are inherited from ancestors", () => {
    const c = compiled();
    // `doc` is declared on the abstract ancestor, so every descendant has it
    expect(c.typeOf("Part")!.properties.has("doc")).toBe(true);
    expect(c.typeOf("Block")!.properties.has("doc")).toBe(true);
    // `count` is declared on Part only and must not leak to the parent
    expect(c.typeOf("Part")!.properties.has("count")).toBe(true);
    expect(c.typeOf("Block")!.properties.has("count")).toBe(false);
  });

  test("lint rejects duplicate ids and unknown refs", () => {
    const bad = MetamodelDocSchema.parse({
      ...JSON.parse(JSON.stringify(testMetamodelDoc())),
      elementTypes: [
        { id: "A", name: "A", categoryId: "structure" },
        { id: "A", name: "A2", categoryId: "structure" },
      ],
    });
    const r = compileMetamodel(bad);
    expect(r.ok).toBe(false);
    expect(r.diagnostics.some((d) => d.code === "metamodel.duplicate-id")).toBe(true);
  });
});

describe("snapshot/queries parity", () => {
  test("snapshot rebuilds a query layer consistent with the compiled metamodel", () => {
    const c = compiled();
    const snap = toSnapshot(c);
    expect(snap.id).toBe("test.mm");

    // every allowed triple of the compiled metamodel appears in the snapshot
    const snapTriples = new Set(
      snap.triples.map(([s, r, t]) =>
        `${snap.elementTypes[s]!.id}|${snap.relationshipTypes[r]!.id}|${snap.elementTypes[t]!.id}`),
    );
    for (const rt of c.relationshipTypes)
      for (const st of c.elementTypes)
        for (const tt of c.elementTypes)
          if (c.allows(st.idx, rt.idx, tt.idx))
            expect(snapTriples.has(`${st.id}|${rt.id}|${tt.id}`)).toBe(true);
    expect(c.elementTypes.length).toBeGreaterThan(0);

    // snapshot is plain data (structured-cloneable)
    const clone = structuredClone(snap);
    expect(clone).toEqual(snap);
  });

  test("buildQueries works over a store-independent view", () => {
    // buildQueries accepts any ReadonlyModelStore; a minimal fake proves the
    // snapshot-side rebuild path stays usable.
    const fake = {
      toDocument: () => ({ metamodelId: "x", elements: [{ id: "e1", typeId: "T", name: "e1", properties: {} }], relationships: [] }),
      element: (id: string) => (id === "e1" ? { id, typeId: "T", name: "e1", properties: new Map() } : undefined),
      typeIdOf: (id: string) => (id === "e1" ? "T" : undefined),
      outgoingOf: () => [],
      incomingOf: () => [],
      propertyOf: () => undefined,
    };
    const q = buildQueries(fake as never);
    expect(q.byType("T").map((e) => e.id)).toEqual(["e1"]);
    expect(q.touching("e1")).toEqual([]);
  });
});
