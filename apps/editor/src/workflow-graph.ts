import type { Diagnostic } from "@repo/core";
import { compileWorkflow, type StepResolver, type ValueExpr, type WorkflowDoc } from "@repo/workflow";

export interface WorkflowGraphNode {
  id: string;
  kind: "input" | "step" | "output";
  label: string;
  detail: string;
  pluginId?: string;
}

export interface WorkflowGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

export interface ExpectedWorkflowOutput {
  name: string;
  type: string;
  source: string;
}

export interface WorkflowInspection {
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
  requiredPlugins: string[];
  missingPlugins: string[];
  expectedOutputs: ExpectedWorkflowOutput[];
  diagnostics: Diagnostic[];
}

function pluginForStep(use: string): string | undefined {
  const match = /^([^/]+)\/steps\//.exec(use);
  if (!match || match[1] === "core" || match[1] === "lazhar") return undefined;
  return match[1];
}

function refParts(expr: ValueExpr): { step: string; port: string } | undefined {
  if (!("ref" in expr)) return undefined;
  const dot = expr.ref.indexOf(".");
  if (dot < 1) return undefined;
  return { step: expr.ref.slice(0, dot), port: expr.ref.slice(dot + 1) };
}

function sourceName(expr: ValueExpr): string {
  if ("ref" in expr) return expr.ref;
  if ("input" in expr) return expr.input;
  return "literal";
}

function outputType(expr: ValueExpr, doc: WorkflowDoc, resolver: StepResolver): string {
  if ("input" in expr) return doc.inputs[expr.input]?.type ?? "unknown";
  const ref = refParts(expr);
  if (!ref) {
    if (!("value" in expr)) return "unknown";
    if (typeof expr.value === "string") return "string";
    if (typeof expr.value === "number") return "number";
    if (typeof expr.value === "boolean") return "boolean";
    return "json";
  }
  const step = doc.steps.find((candidate) => candidate.id === ref.step);
  if (!step) return "unknown";
  return resolver.get(step.use)?.outputs[ref.port]?.type ?? "unknown";
}

/**
 * Inspect a workflow without executing it. The resolver contains step
 * declarations from loaded plugins; required/missing plugin information is
 * derived independently so the UI can explain what must be loaded.
 */
export function inspectWorkflow(
  doc: WorkflowDoc,
  resolver: StepResolver,
  loadedPlugins: ReadonlySet<string>,
  dependencies: Readonly<Record<string, readonly string[]>> = {}
): WorkflowInspection {
  const nodes: WorkflowGraphNode[] = [];
  const edges: WorkflowGraphEdge[] = [];
  const required = new Set<string>();
  const stepIds = new Set(doc.steps.map((step) => step.id));

  for (const [name, decl] of Object.entries(doc.inputs)) {
    nodes.push({ id: `input:${name}`, kind: "input", label: name, detail: decl.type });
  }
  for (const step of doc.steps) {
    const pluginId = pluginForStep(step.use);
    if (pluginId) required.add(pluginId);
    nodes.push({
      id: `step:${step.id}`,
      kind: "step",
      label: step.id,
      detail: step.use,
      pluginId,
    });
  }
  for (const [name, expr] of Object.entries(doc.outputs)) {
    nodes.push({
      id: `output:${name}`,
      kind: "output",
      label: name,
      detail: outputType(expr, doc, resolver),
    });
  }

  const addEdge = (source: string, target: string, label: string) => {
    if (!nodes.some((node) => node.id === source) || !nodes.some((node) => node.id === target)) return;
    edges.push({ id: `${source}->${target}:${label}`, source, target, label });
  };

  for (const step of doc.steps) {
    for (const [port, expr] of Object.entries(step.in)) {
      if ("input" in expr) addEdge(`input:${expr.input}`, `step:${step.id}`, port);
      const ref = refParts(expr);
      if (ref && stepIds.has(ref.step)) {
        addEdge(`step:${ref.step}`, `step:${step.id}`, `${ref.step}.${ref.port}`);
      }
    }
  }

  const expectedOutputs: ExpectedWorkflowOutput[] = [];
  for (const [name, expr] of Object.entries(doc.outputs)) {
    expectedOutputs.push({ name, type: outputType(expr, doc, resolver), source: sourceName(expr) });
    if ("input" in expr) addEdge(`input:${expr.input}`, `output:${name}`, name);
    const ref = refParts(expr);
    if (ref && stepIds.has(ref.step)) addEdge(`step:${ref.step}`, `output:${name}`, `${ref.step}.${ref.port}`);
  }

  // Include transitive plugin dependencies: a step provider may itself need
  // another plugin for its metamodel or handlers.
  const pending = [...required];
  for (let index = 0; index < pending.length; index++) {
    for (const dependency of dependencies[pending[index]!] ?? []) {
      if (!required.has(dependency)) {
        required.add(dependency);
        pending.push(dependency);
      }
    }
  }

  const compiled = compileWorkflow(doc, resolver);
  const diagnostics: Diagnostic[] = [...compiled.diagnostics];
  const missingPlugins = [...required].filter((pluginId) => !loadedPlugins.has(pluginId)).sort();
  for (const pluginId of missingPlugins) {
    diagnostics.push({
      code: "workflow.plugin-not-loaded",
      severity: "error",
      message: `Workflow requires plugin "${pluginId}", but it is not loaded.`,
    });
  }

  return {
    nodes,
    edges,
    requiredPlugins: [...required].sort(),
    missingPlugins,
    expectedOutputs,
    diagnostics,
  };
}
