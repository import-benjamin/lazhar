import type { Diagnostic, MetamodelSnapshot, ModelDoc } from "@repo/core";
import { hasErrors } from "@repo/core";
import { StepError, type StepDef } from "./types";

export interface BuiltinEnv {
  metamodelOf(metamodelId: string): MetamodelSnapshot | undefined;
  /** Kernel validation (load in "diagnose" mode, then validateAll). */
  validate(model: ModelDoc, metamodel: MetamodelSnapshot): Diagnostic[];
}

export function createBuiltinSteps(env: BuiltinEnv): StepDef[] {
  return [
    {
      qid: "core/steps/metamodel-of", version: "1", pure: false,   // reads host state; its OUTPUT is content-hashed downstream
      inputs: { model: { type: "model" } }, outputs: { metamodel: { type: "metamodel" } },
      async run({ model }) {
        const id = (model as ModelDoc).metamodelId;
        const mm = env.metamodelOf(id);
        if (!mm) throw new StepError("workflow.unknown-metamodel", `Metamodel "${id}" is not installed`);
        return { metamodel: mm };
      },
    },
    {
      qid: "core/steps/validate", version: "1", pure: true,
      inputs: { model: { type: "model" }, metamodel: { type: "metamodel" } },
      outputs: { diagnostics: { type: "diagnostics" } },
      async run({ model, metamodel }) {
        return { diagnostics: env.validate(model as ModelDoc, metamodel as MetamodelSnapshot) };
      },
    },
    {
      qid: "core/steps/assert-no-errors", version: "1", pure: true,
      inputs: { model: { type: "model" }, diagnostics: { type: "diagnostics" } },
      outputs: { model: { type: "model" } },
      async run({ model, diagnostics }) {
        const errs = (diagnostics as Diagnostic[]).filter((d) => d.severity === "error");
        if (hasErrors(errs)) throw new StepError("workflow.gate-failed", `${errs.length} validation error(s); first: ${errs[0]!.message}`);
        return { model };
      },
    },
  ];
}

