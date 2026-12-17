import { describe, expect, test } from "bun:test";
import { WorkflowDocSchema, type StepDef } from "@repo/workflow";
import { inspectWorkflow } from "./workflow-graph";

function step(qid: string, inputs: StepDef["inputs"], outputs: StepDef["outputs"]): StepDef {
  return { qid, version: "1", pure: true, inputs, outputs, run: async () => ({}) };
}

const doc = WorkflowDocSchema.parse({
  id: "network-export",
  name: "Network export",
  inputs: { model: { type: "model" } },
  steps: [
    { id: "mm", use: "core/steps/metamodel-of", in: { model: { input: "model" } } },
    {
      id: "extract",
      use: "acme.network/steps/extract",
      in: { model: { input: "model" }, metamodel: { ref: "mm.metamodel" } },
    },
  ],
  outputs: {
    script: { ref: "extract.script" },
    diagnostics: { ref: "extract.diagnostics" },
  },
});

const resolver = {
  get(qid: string): StepDef | undefined {
    const defs = [
      step("core/steps/metamodel-of", { model: { type: "model" } }, { metamodel: { type: "metamodel" } }),
      step(
        "acme.network/steps/extract",
        { model: { type: "model" }, metamodel: { type: "metamodel" } },
        { script: { type: "string" }, diagnostics: { type: "diagnostics" } }
      ),
    ];
    return defs.find((candidate) => candidate.qid === qid);
  },
};

describe("workflow graph inspection", () => {
  test("builds input -> processing -> output edges and infers output types", () => {
    const result = inspectWorkflow(doc, resolver, new Set(["acme.network", "acme.network-lite"]));

    expect(result.nodes.map((node) => node.kind)).toEqual(["input", "step", "step", "output", "output"]);
    expect(result.edges).toContainEqual(expect.objectContaining({ source: "input:model", target: "step:mm" }));
    expect(result.edges).toContainEqual(expect.objectContaining({ source: "step:mm", target: "step:extract" }));
    expect(result.edges).toContainEqual(expect.objectContaining({ source: "step:extract", target: "output:script" }));
    expect(result.expectedOutputs).toEqual([
      { name: "script", type: "string", source: "extract.script" },
      { name: "diagnostics", type: "diagnostics", source: "extract.diagnostics" },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  test("includes transitive dependencies and reports unloaded plugins", () => {
    const result = inspectWorkflow(doc, resolver, new Set(), { "acme.network": ["acme.network-lite"] });

    expect(result.requiredPlugins).toEqual(["acme.network", "acme.network-lite"]);
    expect(result.missingPlugins).toEqual(["acme.network", "acme.network-lite"]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "workflow.plugin-not-loaded" }));
  });

  test("keeps raw graph nodes visible when a step cannot be resolved", () => {
    const broken = WorkflowDocSchema.parse({
      ...doc,
      steps: [{ id: "unknown", use: "acme.missing/steps/nope", in: {} }],
      outputs: { result: { ref: "unknown.result" } },
    });
    const result = inspectWorkflow(broken, resolver, new Set());

    expect(result.nodes.some((node) => node.id === "step:unknown")).toBe(true);
    expect(result.requiredPlugins).toEqual(["acme.missing"]);
    expect(result.expectedOutputs[0]?.type).toBe("unknown");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "workflow.unknown-step")).toBe(true);
  });
});
