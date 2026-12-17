import { describe, expect, test } from "bun:test";
import { compileMetamodel, ModelSession, testMetamodelDoc, type ModelDoc } from "@repo/core";
import {
  compileWorkflow, runWorkflow, createBuiltinSteps, resolverFromDefs, MemoryCache,
  WorkflowDocSchema, chainResolvers, type StepDef,
} from "./index";
import type { MetamodelSnapshot } from "@repo/core";

function compiledMeta() {
  const r = compileMetamodel(testMetamodelDoc());
  if (!r.ok) throw new Error("fixture metamodel failed to compile");
  return r.value;
}

/** Build a clean model doc through the store, so it is conformant. */
function goodModel(): ModelDoc {
  const s = new ModelSession({ metamodel: compiledMeta() });
  s.apply({ type: "addElement", id: "b1", typeId: "Block", name: "Vehicle" });
  // Requirement needs `text` to be conformant; load first, then set it.
  s.apply({ type: "addElement", id: "req1", typeId: "Requirement", name: "Carries load" }, "diagnose");
  s.apply({ type: "setProperty", elementId: "req1", propertyId: "text", value: "The vehicle shall carry 500 kg." });
  s.apply({ type: "connect", id: "s1", typeId: "satisfies", source: "req1", target: "b1" });
  return s.toDocument();
}

function brokenModel(): ModelDoc {
  const s = new ModelSession({ metamodel: compiledMeta() });
  s.apply({ type: "addElement", id: "req1", typeId: "Requirement", name: "R" }, "diagnose"); // missing `text`
  return s.toDocument();
}

const builtinEnv = {
  metamodelOf: (id: string): MetamodelSnapshot | undefined =>
    id === "test.mm"
      ? {
          id: "test.mm", version: "1.0.0",
          elementTypes: [{ id: "Block", name: "Block", categoryId: "structure", description: "", abstract: false }],
          relationshipTypes: [],
          triples: [],
        }
      : undefined,
  validate: (model: ModelDoc, _mm: MetamodelSnapshot) =>
    model.elements.some((e) => e.id === "req1" && !e.properties["text"])
      ? [{ code: "model.missing-required-property", severity: "error" as const, message: "missing text", subject: { kind: "element" as const, id: "req1" }, source: "core" }]
      : [],
};

const countStep: StepDef = {
  qid: "test/steps/count-elements", version: "1", pure: true,
  inputs: { model: { type: "model" } },
  outputs: { number: { type: "number" } },
  async run(inputs) { return { number: (inputs.model as ModelDoc).elements.length }; },
};

const steps = () => chainResolvers(resolverFromDefs([...createBuiltinSteps(builtinEnv), countStep]));

function workflowDoc(model: ModelDoc, withGate = true) {
  return WorkflowDocSchema.parse({
    id: "handoff",
    name: "Hand-off",
    inputs: { model: { type: "model" } },
    steps: [
      { id: "mm", use: "core/steps/metamodel-of", in: { model: { input: "model" } } },
      { id: "v", use: "core/steps/validate", in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" } } },
      ...(withGate ? [{ id: "gate", use: "core/steps/assert-no-errors", in: { model: { input: "model" }, diagnostics: { ref: "v.diagnostics" } } }] : []),
      { id: "count", use: "test/steps/count-elements", in: { model: { input: "model" } } },
    ],
    outputs: { count: { ref: "count.number" } },
  });
}

describe("workflow", () => {
  test("compile resolves steps, ports, and topologically orders the DAG", () => {
    const r = compileWorkflow(workflowDoc(goodModel()), steps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // validate depends on metamodel-of; count is independent
    const ids = r.value.steps.map((s) => s.id);
    expect(ids.indexOf("v")).toBeGreaterThan(ids.indexOf("mm"));
    expect(r.value.steps.find((s) => s.id === "count")!.deps).toEqual([]);
  });

  test("run executes the DAG and produces outputs; clean model passes the gate", async () => {
    const doc = workflowDoc(goodModel());
    const plan = compileWorkflow(doc, steps());
    if (!plan.ok) throw new Error(plan.diagnostics.map((d) => d.message).join("; "));
    const res = await runWorkflow(plan.value, { model: goodModel() });
    expect(res.ok).toBe(true);
    expect(res.outputs["count"]).toBe(2);
    expect(res.steps["gate"]!.status).toBe("succeeded");
  });

  test("a broken model fails the gate step, which surfaces as ok=false with diagnostics", async () => {
    const plan = compileWorkflow(workflowDoc(brokenModel()), steps());
    if (!plan.ok) throw new Error("compile failed");
    const res = await runWorkflow(plan.value, { model: brokenModel() });
    expect(res.ok).toBe(false);
    expect(res.steps["gate"]!.status).toBe("failed");
    expect(res.steps["count"]!.status).toBe("succeeded"); // independent branch keeps running
    expect(res.diagnostics.some((d) => d.message.includes("validation error"))).toBe(true);
  });

  test("without the gate, the same broken model still runs and reports diagnostics", async () => {
    const plan = compileWorkflow(workflowDoc(brokenModel(), false), steps());
    if (!plan.ok) throw new Error("compile failed");
    const res = await runWorkflow(plan.value, { model: brokenModel() });
    expect(res.ok).toBe(true); // engine completed; diagnostics are data, not failure
    expect(res.diagnostics.some((d) => d.code === "model.missing-required-property")).toBe(true);
    expect(res.outputs["count"]).toBe(1);
  });

  test("pure steps are content-cached: a second identical run hits the cache", async () => {
    const plan = compileWorkflow(workflowDoc(goodModel()), steps());
    if (!plan.ok) throw new Error("compile failed");
    const cache = new MemoryCache();
    const model = goodModel();
    const first = await runWorkflow(plan.value, { model }, { cache });
    expect(first.ok).toBe(true);
    expect(first.steps["count"]!.status).toBe("succeeded");
    const second = await runWorkflow(plan.value, { model }, { cache });
    expect(second.ok).toBe(true);
    expect(second.steps["count"]!.status).toBe("cached");
    // metamodel-of is pure:false -> never cached
    expect(second.steps["mm"]!.status).toBe("succeeded");
  });

  test("compile rejects unknown steps, bad ports, and cycles", () => {
    const base = workflowDoc(goodModel());
    const unknown = { ...base, steps: [{ id: "x", use: "nope/steps/none", in: {} }] };
    expect(compileWorkflow(unknown, steps()).ok).toBe(false);

    const badPort = { ...base, steps: [...base.steps, { id: "x", use: "core/steps/validate", in: { model: { input: "model" }, metamodel: { ref: "mm.no-such-port" } } }] };
    expect(compileWorkflow(badPort, steps()).ok).toBe(false);

    const cycle = {
      ...base,
      steps: [
        { id: "a", use: "test/steps/count-elements", in: { model: { ref: "b.number" } } },
        { id: "b", use: "test/steps/count-elements", in: { model: { ref: "a.number" } } },
      ],
    };
    const rc = compileWorkflow(cycle, steps());
    expect(rc.ok).toBe(false);
    expect(rc.diagnostics.some((d) => d.code === "workflow.cycle")).toBe(true);
  });
});
