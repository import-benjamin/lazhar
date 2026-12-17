import { describe, expect, test } from "bun:test";
import { compileMetamodel } from "./metamodel/compile";
import { testMetamodelDoc } from "./metamodel/fixture";
import { ModelSession, type ModelOp, type ModelDoc } from "./store";
import type { ConstraintDoc } from "./constraints";

function session(constraints: readonly { doc: ConstraintDoc; source: string }[] = []) {
  const r = compileMetamodel(testMetamodelDoc());
  if (!r.ok) throw new Error("fixture metamodel failed to compile");
  return new ModelSession({ metamodel: r.value, constraints });
}

describe("ModelSession ops", () => {
  test("addElement / rename / setProperty / connect succeed and are queryable", () => {
    const s = session();
    expect(s.apply({ type: "addElement", id: "p1", typeId: "Part", name: "Wheel" }).ok).toBe(true);
    expect(s.apply({ type: "renameElement", id: "p1", name: "Wheel Front" }).ok).toBe(true);
    expect(s.apply({ type: "setProperty", elementId: "p1", propertyId: "count", value: 4 }).ok).toBe(true);
    expect(s.apply({ type: "addElement", id: "b1", typeId: "Block", name: "Vehicle" }).ok).toBe(true);
    expect(s.apply({ type: "connect", id: "r1", typeId: "association", source: "b1", target: "p1" }).ok).toBe(true);

    expect(s.elementCount).toBe(2);
    expect(s.relationshipCount).toBe(1);
    expect(s.element("p1")!.name).toBe("Wheel Front");
    expect(s.propertyOf("p1", "count")).toBe(4);
    expect(s.outgoingOf("b1").map((r) => r.id)).toEqual(["r1"]);
    expect(s.incomingOf("p1").map((r) => r.id)).toEqual(["r1"]);
  });

  test("rejects duplicate ids, abstract types, and invalid ids", () => {
    const s = session();
    expect(s.apply({ type: "addElement", id: "e1", typeId: "Part", name: "x" }).ok).toBe(true);
    const dup = s.apply({ type: "addElement", id: "e1", typeId: "Block", name: "y" });
    expect(dup.ok).toBe(false);
    expect(dup.diagnostics[0]?.code).toBe("model.duplicate-id");

    const abs = s.apply({ type: "addElement", id: "e2", typeId: "NamedElement", name: "y" });
    expect(abs.ok).toBe(false);
    expect(abs.diagnostics[0]?.code).toBe("model.abstract-type");

    const proto = s.apply({ type: "addElement", id: "__proto__", typeId: "Block", name: "y" });
    expect(proto.ok).toBe(false);
    expect(proto.diagnostics[0]?.code).toBe("model.bad-id");
  });

  test("conform mode vetoes ops that break conformance; diagnose mode loads them", () => {
    const s = session();
    // Requirement requires property `text` -> conform add fails
    const bad = { type: "addElement", id: "req1", typeId: "Requirement", name: "R1" } as const;
    expect(s.apply(bad).ok).toBe(false);

    // diagnose mode lets imperfect models in; validate() surfaces the problem
    expect(s.apply(bad, "diagnose").ok).toBe(true);
    const diags = s.validate();
    expect(diags.some((d) => d.code === "model.missing-required-property")).toBe(true);
  });

  test("conform mode rejects bad property values and disallowed triples", () => {
    const s = session();
    s.apply({ type: "addElement", id: "p1", typeId: "Part", name: "P" }, "diagnose");
    s.apply({ type: "addElement", id: "req1", typeId: "Requirement", name: "R" }, "diagnose");

    const badCount = s.apply({ type: "setProperty", elementId: "p1", propertyId: "count", value: "four" });
    expect(badCount.ok).toBe(false);
    expect(badCount.diagnostics.some((d) => d.code === "model.bad-property-value")).toBe(true);
    // rolled back
    expect(s.propertyOf("p1", "count")).toBeUndefined();

    // Requirement -> association -> Requirement is not allowed
    const dis = s.apply({ type: "connect", id: "r9", typeId: "association", source: "req1", target: "req1" });
    expect(dis.ok).toBe(false);
    expect(dis.diagnostics[0]?.code).toBe("model.disallowed-relationship");
    expect(s.relationshipCount).toBe(0);
  });

  test("removeElement cascades to attached relationships", () => {
    const s = session();
    s.apply({ type: "addElement", id: "a", typeId: "Block", name: "A" });
    s.apply({ type: "addElement", id: "b", typeId: "Part", name: "B" });
    s.apply({ type: "connect", id: "r1", typeId: "association", source: "a", target: "b" });
    expect(s.apply({ type: "removeElement", id: "b" }).ok).toBe(true);
    expect(s.relationshipCount).toBe(0);
    expect(s.element("b")).toBeUndefined();
  });
});

describe("op inverses", () => {
  const forward: ModelOp[] = [
    { type: "addElement", id: "b1", typeId: "Block", name: "Vehicle" },
    { type: "addElement", id: "p1", typeId: "Part", name: "Wheel" },
    { type: "setProperty", elementId: "p1", propertyId: "label", value: "FL" },
    { type: "setProperty", elementId: "p1", propertyId: "count", value: 4 },
    { type: "renameElement", id: "p1", name: "Wheel Front" },
    { type: "connect", id: "r1", typeId: "association", source: "b1", target: "p1" },
    { type: "connect", id: "r2", typeId: "related", source: "p1", target: "b1" },
    { type: "setProperty", elementId: "p1", propertyId: "label", value: "FRONT-LEFT" },
  ];

  test("apply-then-inverse restores the original document exactly", () => {
    const s = session();
    const before = s.toDocument();
    const inverses: ModelOp[] = [];
    for (const op of forward) {
      const r = s.apply(op);
      expect(r.ok).toBe(true);
      expect(r.inverse).toBeDefined();
      inverses.unshift(r.inverse!);
    }
    for (const inv of inverses) expect(s.apply(inv).ok).toBe(true);
    expect(s.toDocument()).toEqual(before);
  });

  test("removing an element with properties and attached rels inverts exactly", () => {
    const s = session();
    for (const op of forward) s.apply(op);
    const before = s.toDocument();
    const r = s.apply({ type: "removeElement", id: "p1" });
    expect(r.ok).toBe(true);
    expect(s.apply(r.inverse!).ok).toBe(true);
    expect(s.toDocument()).toEqual(before);
  });

  test("batch rollback leaves no trace on failure", () => {
    const s = session();
    const batch: ModelOp = {
      type: "batch",
      ops: [
        { type: "addElement", id: "b1", typeId: "Block", name: "Vehicle" },
        // disallowed: Requirement has no association rule coverage
        { type: "addElement", id: "req1", typeId: "Requirement", name: "R" },
        { type: "connect", id: "r1", typeId: "association", source: "req1", target: "b1" },
      ],
    };
    const r = s.apply(batch);
    expect(r.ok).toBe(false);
    expect(s.elementCount).toBe(0);
    expect(s.toDocument().elements).toEqual([]);
  });

  test("successful batch produces a single undoable inverse", () => {
    const s = session();
    const before = s.toDocument();
    const r = s.apply({
      type: "batch",
      ops: [
        { type: "addElement", id: "b1", typeId: "Block", name: "Vehicle" },
        { type: "addElement", id: "p1", typeId: "Part", name: "Wheel" },
        { type: "connect", id: "r1", typeId: "association", source: "b1", target: "p1" },
      ],
    });
    expect(r.ok).toBe(true);
    expect(s.apply(r.inverse!).ok).toBe(true);
    expect(s.toDocument()).toEqual(before);
  });
});

describe("document serialization", () => {
  test("toDocument is canonical (sorted ids, sorted keys) and cloneable", () => {
    const s = session();
    s.apply({ type: "addElement", id: "zz", typeId: "Block", name: "Z" }, "diagnose");
    s.apply({ type: "addElement", id: "aa", typeId: "Part", name: "A" }, "diagnose");
    s.apply({ type: "setProperty", elementId: "aa", propertyId: "kind", value: "a" }, "diagnose");
    const doc = s.toDocument();
    expect(doc.elements.map((e) => e.id)).toEqual(["aa", "zz"]);
    expect(Object.keys(doc.elements[0]!.properties)).toEqual(["kind"]);
    expect(structuredClone(doc)).toEqual(doc);
  });

  test("metamodelId round-trips through the document", () => {
    const s = session();
    const doc: ModelDoc = s.toDocument();
    expect(doc.metamodelId).toBe("test.mm");
  });
});

describe("declarative constraints", () => {
  test("requiredProperty constraint flags missing values", () => {
    const s = session([{ doc: { kind: "requiredProperty", typeId: "Part", propertyId: "label" }, source: "test" }]);
    s.apply({ type: "addElement", id: "p1", typeId: "Part", name: "P" }, "diagnose");
    expect(s.validate().some((d) => d.code === "constraint.required-property" && d.source === "test")).toBe(true);
    s.apply({ type: "setProperty", elementId: "p1", propertyId: "label", value: "ok" }, "diagnose");
    expect(s.validate().some((d) => d.code === "constraint.required-property")).toBe(false);
  });

  test("uniqueProperty constraint flags duplicates and clears when fixed", () => {
    const s = session([{ doc: { kind: "uniqueProperty", typeId: "Part", propertyId: "label" }, source: "test" }]);
    s.apply({ type: "addElement", id: "p1", typeId: "Part", name: "P1" }, "diagnose");
    s.apply({ type: "addElement", id: "p2", typeId: "Part", name: "P2" }, "diagnose");
    s.apply({ type: "setProperty", elementId: "p1", propertyId: "label", value: "same" }, "diagnose");
    s.apply({ type: "setProperty", elementId: "p2", propertyId: "label", value: "same" }, "diagnose");
    expect(s.validate().filter((d) => d.code === "constraint.unique-property").length).toBe(2);
    s.apply({ type: "setProperty", elementId: "p2", propertyId: "label", value: "other" }, "diagnose");
    expect(s.validate().some((d) => d.code === "constraint.unique-property")).toBe(false);
  });

  test("cardinality constraint counts only its own relationship type", () => {
    const s = session([{ doc: { kind: "cardinality", relationshipTypeId: "satisfies", subjectTypeId: "Block", end: "target", min: 1 }, source: "test" }]);
    s.apply({ type: "addElement", id: "b1", typeId: "Block", name: "B" }, "diagnose");
    s.apply({ type: "addElement", id: "b2", typeId: "Block", name: "B2" }, "diagnose");
    s.apply({ type: "addElement", id: "req", typeId: "Requirement", name: "R" }, "diagnose");
    // req -> satisfies -> b1 satisfies b1's min-1; b2 has none
    s.apply({ type: "connect", id: "s1", typeId: "satisfies", source: "req", target: "b1" }, "diagnose");
    // an unrelated association must not count toward the satisfies minimum
    s.apply({ type: "connect", id: "a1", typeId: "association", source: "b2", target: "b1" }, "diagnose");
    const codes = s.validate().filter((d) => d.code === "constraint.cardinality-min").map((d) => d.subject?.id);
    expect(codes).toEqual(["b2"]);
  });
});

describe("notifications", () => {
  test("listeners receive a ChangeSet and current diagnostics on each apply", () => {
    const s = session();
    const events: { changes: unknown; diags: unknown }[] = [];
    s.subscribe((changes, diags) => events.push({ changes, diags }));
    s.apply({ type: "addElement", id: "b1", typeId: "Block", name: "B" });
    expect(events.length).toBe(1);
    expect((events[0]!.changes as { addedElements: string[] }).addedElements).toEqual(["b1"]);
    s.apply({ type: "removeElement", id: "b1" });
    expect((events[1]!.changes as { removedElements: string[] }).removedElements).toEqual(["b1"]);
  });
});
