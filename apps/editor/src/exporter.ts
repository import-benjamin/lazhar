import type { Diagnostic, MetamodelSnapshot, ModelDoc } from "@repo/core";
import { renderSpec } from "@repo/spec";
import type { StepDef } from "@repo/workflow";

/**
 * First-party workflow step: turns a model + metamodel into a deterministic
 * Markdown specification. The renderer lives in @repo/spec so the MCP server
 * produces byte-identical output. Pure: output depends only on its inputs.
 */
export const markdownSpecStep = (modelName: string): StepDef => ({
  qid: "lazhar/steps/markdown-spec",
  version: "1",
  pure: true,
  inputs: { model: { type: "model" }, metamodel: { type: "metamodel" }, diagnostics: { type: "diagnostics" } },
  outputs: { string: { type: "string" } },
  async run(inputs) {
    const model = inputs.model as ModelDoc;
    const mm = inputs.metamodel as MetamodelSnapshot;
    const diags = (inputs.diagnostics ?? []) as Diagnostic[];
    return { string: renderSpec(modelName, model, mm, diags) };
  },
});
