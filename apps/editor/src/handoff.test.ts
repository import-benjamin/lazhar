import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { MetamodelDocSchema, compileMetamodel, ModelSession, toSnapshot, type CompiledMetamodel } from "@repo/core";
import {
  WorkflowDocSchema,
  compileWorkflow,
  runWorkflow,
  createBuiltinSteps,
  chainResolvers,
  resolverFromDefs,
} from "@repo/workflow";
import { markdownSpecStep } from "./exporter";
import { validateDoc } from "./validate";

/**
 * Headless end-to-end of the editor's main flow:
 * load plugin JSON -> compile metamodel -> build a model through the store ->
 * run the real hand-off workflow -> verify the generated SPEC.md.
 */

const publicDir = join(import.meta.dir, "../public/plugins");

function loadInstalledMetamodels(): Map<string, { label: string; compiled: CompiledMetamodel }> {
  const out = new Map<string, { label: string; compiled: CompiledMetamodel }>();
  if (!existsSync(publicDir)) return out;
  for (const dir of readdirSync(publicDir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const manifest = JSON.parse(readFileSync(join(publicDir, dir.name, "manifest.json"), "utf8"));
    for (const mm of manifest.contributes?.metamodels ?? []) {
      const raw = JSON.parse(readFileSync(join(publicDir, dir.name, mm.file), "utf8"));
      const parsed = MetamodelDocSchema.safeParse(raw);
      if (!parsed.success) throw new Error(`${dir.name}/${mm.file}: ${parsed.error.issues[0]?.message}`);
      const compiled = compileMetamodel(parsed.data);
      if (!compiled.ok) throw new Error(`${dir.name}: ${compiled.diagnostics[0]?.message}`);
      out.set(mm.id, { label: parsed.data.name, compiled: compiled.value });
    }
  }
  return out;
}

function buildModel(compiled: CompiledMetamodel) {
  const s = new ModelSession({ metamodel: compiled });
  if (compiled.typeOf("Block")) {
    // SysML-style: containment + satisfies
    s.apply({ type: "addElement", id: "e1", typeId: "Block", name: "Vehicle" });
    s.apply({ type: "addElement", id: "e2", typeId: "Block", name: "Powertrain" });
    s.apply({ type: "connect", id: "rel-1", typeId: "containment", source: "e1", target: "e2" });
    s.apply({ type: "addElement", id: "e3", typeId: "Requirement", name: "Carries load" }, "diagnose");
    s.apply({ type: "setProperty", elementId: "e3", propertyId: "text", value: "The vehicle shall carry 500 kg." });
    s.apply({ type: "setProperty", elementId: "e3", propertyId: "risk", value: "high" });
    s.apply({ type: "connect", id: "rel-2", typeId: "satisfies", source: "e3", target: "e2" });
    return { session: s, doc: s.toDocument(), relName: "Containment", anchor: "Powertrain" };
  }
  if (compiled.typeOf("Recipe")) {
    // Cuisine-style: a meal's course featuring a recipe over an ingredient
    s.apply({ type: "addElement", id: "e1", typeId: "Recipe", name: "Pasta al limone" });
    s.apply({ type: "addElement", id: "e2", typeId: "Ingredient", name: "Lemon" });
    s.apply({ type: "connect", id: "rel-1", typeId: "uses-ingredient", source: "e1", target: "e2" });
    s.apply({ type: "addElement", id: "e3", typeId: "Course", name: "Main" }, "diagnose");
    s.apply({ type: "setProperty", elementId: "e3", propertyId: "kind", value: "main" });
    s.apply({ type: "connect", id: "rel-2", typeId: "composed-of", source: "e3", target: "e1" });
    return { session: s, doc: s.toDocument(), relName: "Uses ingredient", anchor: "Lemon" };
  }
  if (compiled.typeOf("Network")) {
    // Network-style: a network contains an addressed interface.
    s.apply({ type: "addElement", id: "e1", typeId: "Network", name: "Corporate" }, "diagnose");
    s.apply({ type: "addElement", id: "e2", typeId: "Interface", name: "LAN" }, "diagnose");
    s.apply({ type: "setProperty", elementId: "e2", propertyId: "address", value: "192.168.1.1/24" }, "diagnose");
    s.apply({ type: "connect", id: "rel-1", typeId: "contains", source: "e1", target: "e2" }, "diagnose");
    return { session: s, doc: s.toDocument(), relName: "Contains", anchor: "LAN" };
  }
  // Essential-style: application realizes a business process, requirement associated
  s.apply({ type: "addElement", id: "e1", typeId: "ApplicationProvider", name: "CRM" });
  s.apply({ type: "addElement", id: "e2", typeId: "BusinessProcess", name: "Order Handling" });
  s.apply({ type: "connect", id: "rel-1", typeId: "realizes", source: "e1", target: "e2" });
  s.apply({ type: "addElement", id: "e3", typeId: "Requirement", name: "Carries load" }, "diagnose");
  s.apply({
    type: "setProperty",
    elementId: "e3",
    propertyId: "text",
    value: "The platform shall carry 500 orders per minute.",
  });
  s.apply({ type: "connect", id: "rel-2", typeId: "association", source: "e2", target: "e3" });
  return { session: s, doc: s.toDocument(), relName: "Realizes", anchor: "Order Handling" };
}

for (const [mmId, { label, compiled }] of loadInstalledMetamodels()) {
  describe(`hand-off end-to-end over ${mmId}`, () => {
    test("model -> workflow -> SPEC.md", async () => {
      const { doc, relName, anchor } = buildModel(compiled);

      const env = {
        metamodelOf: (id: string) => (id === compiled.id ? toSnapshot(compiled) : undefined),
        validate: (m: Parameters<typeof validateDoc>[0]) => validateDoc(m, compiled),
      };
      const steps = chainResolvers(resolverFromDefs([...createBuiltinSteps(env), markdownSpecStep(`${label} model`)]));

      const wf = WorkflowDocSchema.parse({
        id: "handoff",
        name: "Hand-off pack",
        inputs: { model: { type: "model" } },
        steps: [
          { id: "mm", use: "core/steps/metamodel-of", in: { model: { input: "model" } } },
          {
            id: "v",
            use: "core/steps/validate",
            in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" } },
          },
          {
            id: "gate",
            use: "core/steps/assert-no-errors",
            in: { model: { input: "model" }, diagnostics: { ref: "v.diagnostics" } },
          },
          {
            id: "spec",
            use: "lazhar/steps/markdown-spec",
            in: {
              model: { input: "model" },
              metamodel: { ref: "mm.metamodel" },
              diagnostics: { ref: "v.diagnostics" },
            },
          },
        ],
        outputs: { spec: { ref: "spec.string" } },
      });
      const plan = compileWorkflow(wf, steps);
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;

      const res = await runWorkflow(plan.value, { model: doc });
      expect(res.ok).toBe(true);
      const spec = res.outputs["spec"] as string;
      expect(spec).toContain(`# ${label} model — Specification`);
      expect(spec).toContain(anchor);
      expect(spec).toContain(relName);
      expect(spec).toContain("Open issues");
      expect(spec).toContain("_None. The model passes validation._");
      // deterministic: same input, same output
      const res2 = await runWorkflow(plan.value, { model: doc });
      expect(res2.outputs["spec"]).toBe(spec);
    });

    test("a broken model is stopped by the gate and reported as open issues", async () => {
      const s = new ModelSession({ metamodel: compiled });
      // an element of a type with a required property, added without it: conformance violation
      const withRequired = compiled.elementTypes.find(
        (t) => !t.abstract && [...t.properties.values()].some((p) => p.required)
      );
      expect(withRequired).toBeDefined();
      if (!withRequired) return;
      s.apply({ type: "addElement", id: "e1", typeId: withRequired.id, name: "Bad" }, "diagnose");
      const doc = s.toDocument();

      const env = {
        metamodelOf: () => toSnapshot(compiled),
        validate: (m: Parameters<typeof validateDoc>[0]) => validateDoc(m, compiled),
      };
      const steps = chainResolvers(resolverFromDefs([...createBuiltinSteps(env), markdownSpecStep("x")]));
      const wf = WorkflowDocSchema.parse({
        id: "handoff",
        name: "Hand-off pack",
        inputs: { model: { type: "model" } },
        steps: [
          { id: "mm", use: "core/steps/metamodel-of", in: { model: { input: "model" } } },
          {
            id: "v",
            use: "core/steps/validate",
            in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" } },
          },
          {
            id: "gate",
            use: "core/steps/assert-no-errors",
            in: { model: { input: "model" }, diagnostics: { ref: "v.diagnostics" } },
          },
        ],
        outputs: {},
      });
      const plan = compileWorkflow(wf, steps);
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      const res = await runWorkflow(plan.value, { model: doc });
      expect(res.ok).toBe(false);
      expect(res.steps["gate"]!.status).toBe("failed");
      expect(res.diagnostics.some((d) => d.message.includes("validation error"))).toBe(true);
    });
  });
}

// sanity: both bundled plugins were actually loaded
test("bundled plugins are discoverable", () => {
  const mms = loadInstalledMetamodels();
  expect(mms.size).toBeGreaterThanOrEqual(2);
  expect([...mms.keys()]).toContain("sysml-lite");
  expect([...mms.keys()]).toContain("essential-lite");
});
