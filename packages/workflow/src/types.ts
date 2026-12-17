import type { PortType } from "@repo/plugin-api";

export interface PortSpec {
  type: PortType;
  optional?: boolean;
  /** JSON Schema for validating "json" typed ports. */
  jsonSchema?: Record<string, unknown>;
}

export interface StepCallOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number, message?: string) => void;
  timeoutMs?: number;
}

/** What the engine needs to know about a step. Built-ins and plugin steps both reduce to this. */
export interface StepDef {
  readonly qid: string;
  /** Cache-busting revision. Adapters should fold in the plugin version: `${plugin.version}+${decl.version}`. */
  readonly version: string;
  /** Promise: output depends only on declared inputs and has no side effects. */
  readonly pure: boolean;
  readonly inputs: Readonly<Record<string, PortSpec>>;
  readonly outputs: Readonly<Record<string, PortSpec>>;
  run(inputs: Record<string, unknown>, opts: StepCallOptions): Promise<Record<string, unknown>>;
}

export interface StepResolver { get(qid: string): StepDef | undefined }

export const chainResolvers = (...rs: StepResolver[]): StepResolver => ({
  get: (qid) => { for (const r of rs) { const d = r.get(qid); if (d) return d; } return undefined; },
});

export const resolverFromDefs = (defs: StepDef[]): StepResolver => {
  const m = new Map(defs.map((d) => [d.qid, d]));
  return { get: (q) => m.get(q) };
};

export class StepError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

