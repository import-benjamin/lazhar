import { hasErrors, type Diagnostic, type Result } from "@repo/core";
import type { PortType } from "@repo/plugin-api";
import type { ValueExpr, WorkflowDoc } from "./document";
import { checkValue, portAccepts, validateJsonSchema } from "./ports";
import type { StepDef, StepResolver } from "./types";

export type Source =
  | { kind: "ref"; step: string; port: string }
  | { kind: "input"; name: string }
  | { kind: "value"; value: unknown };

export interface PlanStep { id: string; def: StepDef; inputs: Record<string, Source>; deps: string[] }
export interface Plan {
  doc: WorkflowDoc;
  /** Topologically ordered. */
  steps: PlanStep[];
  outputs: Record<string, Source>;
}

const toSource = (e: ValueExpr): Source => {
  if ("ref" in e) { const dot = e.ref.indexOf("."); return { kind: "ref", step: e.ref.slice(0, dot), port: e.ref.slice(dot + 1) }; }
  if ("input" in e) return { kind: "input", name: e.input };
  return { kind: "value", value: e.value };
};

export function compileWorkflow(doc: WorkflowDoc, resolver: StepResolver): Result<Plan> {
  const diags: Diagnostic[] = [];
  const push = (severity: Diagnostic["severity"], code: string, message: string, path: (string | number)[]) =>
    diags.push({ code, severity, message, path });

  // 1. ids and step resolution
  const ids = new Set<string>();
  doc.steps.forEach((s, i) => {
    if (ids.has(s.id)) push("error", "workflow.duplicate-step", `Duplicate step id "${s.id}"`, ["steps", i, "id"]);
    ids.add(s.id);
  });
  const defs = new Map<string, StepDef>();
  doc.steps.forEach((s, i) => {
    const d = resolver.get(s.use);
    if (!d) push("error", "workflow.unknown-step", `Unknown step "${s.use}"`, ["steps", i, "use"]);
    else defs.set(s.id, d);
  });

  // 2. type of a source (undefined = literal or already-reported error)
  const typeOf = (s: Source, path: (string | number)[]): { type?: PortType; optional?: boolean } => {
    if (s.kind === "input") {
      const decl = doc.inputs[s.name];
      if (!decl) { push("error", "workflow.unknown-input", `Workflow has no input "${s.name}"`, path); return {}; }
      return { type: decl.type, optional: decl.optional };
    }
    if (s.kind === "ref") {
      if (!ids.has(s.step)) { push("error", "workflow.unknown-step-ref", `No step "${s.step}"`, path); return {}; }
      const def = defs.get(s.step);
      if (!def) return {};                                   // unknown `use` already reported
      const out = def.outputs[s.port];
      if (!out) { push("error", "workflow.unknown-port", `Step "${s.step}" has no output "${s.port}"`, path); return {}; }
      return { type: out.type, optional: out.optional };
    }
    return {};
  };

  // 3. wiring
  const steps: PlanStep[] = [];
  const consumed = new Set<string>();
  doc.steps.forEach((s, i) => {
    const def = defs.get(s.id);
    if (!def) return;
    const inputs: Record<string, Source> = {};
    const deps = new Set<string>();

    for (const [port, expr] of Object.entries(s.in)) {
      const path = ["steps", i, "in", port];
      const spec = def.inputs[port];
      if (!spec) { push("error", "workflow.unknown-port", `"${s.use}" has no input "${port}"`, path); continue; }
      const src = toSource(expr);
      inputs[port] = src;
      if (src.kind === "ref") { deps.add(src.step); consumed.add(src.step); }

      if (src.kind === "value") {
        let bad = checkValue(spec.type, src.value);
        if (!bad && spec.type === "json" && spec.jsonSchema) {
          bad = validateJsonSchema(src.value, spec.jsonSchema);
        }
        if (bad) push("error", "workflow.bad-literal", `Input "${port}": ${bad}`, path);
        continue;
      }
      const t = typeOf(src, path);
      if (t.type && !portAccepts(spec.type, t.type))
        push("error", "workflow.type-mismatch", `Input "${port}" expects ${spec.type}, but is wired to ${t.type}`, path);
      else if (t.optional && !spec.optional)
        push("warning", "workflow.optional-to-required", `Input "${port}" is required but its source may be absent`, path);
    }
    for (const [port, spec] of Object.entries(def.inputs))
      if (!spec.optional && !(port in s.in))
        push("error", "workflow.missing-input", `Step "${s.id}" is missing required input "${port}"`, ["steps", i, "in"]);

    steps.push({ id: s.id, def, inputs, deps: [...deps] });
  });

  // 4. workflow outputs
  const outputs: Record<string, Source> = {};
  for (const [name, expr] of Object.entries(doc.outputs)) {
    const src = toSource(expr);
    outputs[name] = src;
    if (src.kind === "ref") consumed.add(src.step);
    if (src.kind !== "value") typeOf(src, ["outputs", name]);
  }

  // 5. cycle detection + topological order (Kahn)
  const byId = new Map(steps.map((s) => [s.id, s]));
  const indeg = new Map(steps.map((s) => [s.id, s.deps.filter((d) => byId.has(d)).length]));
  const queue = steps.filter((s) => indeg.get(s.id) === 0).map((s) => s.id);
  const order: PlanStep[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(byId.get(id)!);
    for (const s of steps)
      if (s.deps.includes(id)) {
        const n = indeg.get(s.id)! - 1;
        indeg.set(s.id, n);
        if (n === 0) queue.push(s.id);
      }
  }
  if (order.length < steps.length) {
    const inOrder = new Set(order.map((s) => s.id));
    doc.steps.forEach((s, i) => {
      if (byId.has(s.id) && !inOrder.has(s.id))
        push("error", "workflow.cycle", `Step "${s.id}" is part of (or depends on) a cycle`, ["steps", i]);
    });
  }

  // 6. hygiene
  doc.steps.forEach((s, i) => {
    const d = defs.get(s.id);
    if (d?.pure && !consumed.has(s.id))
      push("warning", "workflow.unused-step", `Pure step "${s.id}" output is never used`, ["steps", i]);
  });

  return hasErrors(diags)
    ? { ok: false, diagnostics: diags }
    : { ok: true, value: { doc, steps: order, outputs }, diagnostics: diags };
}

