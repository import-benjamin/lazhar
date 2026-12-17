import * as z from "zod";
import { PortType } from "@repo/plugin-api";

const StepId = z.string().regex(/^[a-z][a-z0-9-]*$/);
const Name = z.string().min(1);

const PortDecl = z.strictObject({
  type: PortType,
  optional: z.boolean().default(false),
  description: z.string().default(""),
  /** JSON Schema for validating "json" typed ports. */
  jsonSchema: z.record(z.string(), z.unknown()).optional(),
});

export const ValueExprSchema = z.union([
  z.strictObject({ ref: z.string().regex(/^[a-z][a-z0-9-]*\.[A-Za-z][\w-]*$/, 'expected "stepId.port"') }),
  z.strictObject({ input: Name }),
  z.strictObject({ value: z.unknown() }).refine((o) => "value" in o, "missing value"),
]);
export type ValueExpr = z.infer<typeof ValueExprSchema>;

export const WorkflowDocSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  name: Name,
  description: z.string().default(""),
  inputs: z.record(Name, PortDecl).default({}),
  steps: z.array(z.strictObject({
    id: StepId,
    use: Name,                                  // qualified id: "<plugin>/steps/<id>", "core/steps/validate", ...
    in: z.record(Name, ValueExprSchema).default({}),
  })).min(1),
  outputs: z.record(Name, ValueExprSchema).default({}),
});
export type WorkflowDoc = z.infer<typeof WorkflowDocSchema>;

export const workflowJsonSchema = () => z.toJSONSchema(WorkflowDocSchema);

