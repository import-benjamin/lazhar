import { hasErrors, type Diagnostic } from "@repo/core";
import type { CacheEntry, WorkflowCache } from "./cache";
import type { Plan, PlanStep, Source } from "./compile";
import { hashText, hashValue } from "./hash";
import { checkValue, validateJsonSchema } from "./ports";
import { StepError, type StepDef } from "./types";

export type StepStatus = "succeeded" | "cached" | "failed" | "skipped" | "cancelled";
export interface StepReport { status: StepStatus; durationMs: number; diagnostics: Diagnostic[] }

export type WorkflowEvent =
  | { type: "step-start"; id: string }
  | { type: "step-progress"; id: string; fraction: number; message?: string }
  | { type: "step-end"; id: string; report: StepReport };

export interface RunOptions {
  signal?: AbortSignal;
  cache?: WorkflowCache;
  concurrency?: number;          // default 4
  failFast?: boolean;            // default false: independent branches keep running
  stepTimeoutMs?: number;
  onEvent?: (e: WorkflowEvent) => void;
  now?: () => number;            // injectable for tests
}

export interface RunResult {
  /** true = every step executed (or was cached) and every declared output resolved. Says nothing about model diagnostics. */
  ok: boolean;
  outputs: Record<string, unknown>;
  steps: Record<string, StepReport>;
  /** Engine failures + every value from `diagnostics`-typed step outputs. */
  diagnostics: Diagnostic[];
}

interface Boxed { value: unknown; hash(): Promise<string> }
const box = (value: unknown, known?: string): Boxed => {
  let h: Promise<string> | undefined = known ? Promise.resolve(known) : undefined;
  return { value, hash: () => (h ??= hashValue(value)) };
};

function semaphore(n: number) {
  let active = 0;
  const q: (() => void)[] = [];
  return {
    acquire: () => (active < n ? (active++, Promise.resolve()) : new Promise<void>((r) => q.push(r))),
    release: () => { const next = q.shift(); if (next) next(); else active--; },   // hand the slot over
  };
}

function validateOutputs(def: StepDef, raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== "object") throw new StepError("workflow.bad-output", "step returned a non-object");
  const out: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [port, spec] of Object.entries(def.outputs)) {
    const v = (raw as Record<string, unknown>)[port];
    if (v === undefined) { if (!spec.optional) problems.push(`missing output "${port}"`); continue; }
    let bad = checkValue(spec.type, v);
    if (!bad && spec.type === "json" && spec.jsonSchema) {
      bad = validateJsonSchema(v, spec.jsonSchema);
    }
    if (bad) problems.push(`output "${port}": ${bad}`); else out[port] = v;     // undeclared keys are dropped
  }
  if (problems.length) throw new StepError("workflow.bad-output", problems.join("; "));
  return out;
}

async function cacheKey(def: StepDef, inputs: Record<string, Boxed>): Promise<string> {
  const ports = Object.keys(inputs).sort();
  const hashes = await Promise.all(ports.map((p) => inputs[p]!.hash()));
  return hashText([def.qid, def.version, ...ports.map((p, i) => `${p}=${hashes[i]}`)].join("\0"));
}

export async function runWorkflow(
  plan: Plan,
  input: Record<string, unknown>,
  opts: RunOptions = {},
): Promise<RunResult> {
  const diagnostics: Diagnostic[] = [];
  const diag = (code: string, message: string, severity: Diagnostic["severity"] = "error") =>
    diagnostics.push({ code, severity, message });

  // --- workflow inputs -------------------------------------------------------
  const inputBoxes = new Map<string, Boxed>();
  for (const [name, decl] of Object.entries(plan.doc.inputs)) {
    const v = input[name];
    if (v === undefined) { if (!decl.optional) diag("workflow.missing-input", `Missing workflow input "${name}"`); continue; }
    let bad = checkValue(decl.type, v);
    if (!bad && decl.type === "json" && decl.jsonSchema) {
      bad = validateJsonSchema(v, decl.jsonSchema);
    }
    if (bad) diag("workflow.bad-input", `Input "${name}": ${bad}`); else inputBoxes.set(name, box(v));
  }
  for (const k of Object.keys(input)) if (!(k in plan.doc.inputs)) diag("workflow.unknown-input", `Unknown input "${k}" ignored`, "warning");
  if (hasErrors(diagnostics)) return { ok: false, outputs: {}, steps: {}, diagnostics };

  // --- run state -------------------------------------------------------------
  const now = opts.now ?? (() => performance.now());
  const cache = opts.cache;
  const reports: Record<string, StepReport> = {};
  const produced = new Map<string, Boxed>();              // "step.port" -> value
  const inflight = new Map<string, Promise<CacheEntry>>(); // identical pure calls within a run share one execution
  const sem = semaphore(Math.max(1, opts.concurrency ?? 4));

  const ctl = new AbortController();
  if (opts.signal?.aborted) ctl.abort(opts.signal.reason);
  else opts.signal?.addEventListener("abort", () => ctl.abort(opts.signal!.reason), { once: true });

  const emit: NonNullable<RunOptions["onEvent"]> = (e) => { try { opts.onEvent?.(e); } catch { /* observers must not break the run */ } };
  const resolve = (s: Source): Boxed | undefined =>
    s.kind === "ref" ? produced.get(`${s.step}.${s.port}`) : s.kind === "input" ? inputBoxes.get(s.name) : box(s.value);

  const finish = (id: string, status: StepStatus, t0: number, d: Diagnostic[] = []) => {
    const report: StepReport = { status, durationMs: now() - t0, diagnostics: d };
    reports[id] = report;
    diagnostics.push(...d);
    emit({ type: "step-end", id, report });
  };

  async function produce(ps: PlanStep, inputs: Record<string, Boxed>): Promise<{ entry: CacheEntry; cached: boolean }> {
    const run = async (): Promise<Record<string, unknown>> => {
      const args = Object.fromEntries(Object.entries(inputs).map(([k, b]) => [k, b.value]));
      const raw = await ps.def.run(args, {
        signal: ctl.signal,
        timeoutMs: opts.stepTimeoutMs,
        onProgress: (fraction, message) => emit({ type: "step-progress", id: ps.id, fraction, message }),
      });
      return validateOutputs(ps.def, raw);
    };

    if (!ps.def.pure || !cache) return { entry: { outputs: await run(), hashes: {} }, cached: false };

    const key = await cacheKey(ps.def, inputs);
    const hit = await cache.get(key);
    if (hit) return { entry: hit, cached: true };

    let p = inflight.get(key);
    const owner = !p;
    if (!p) {
      p = (async () => {
        const outputs = await run();
        const hashes = Object.fromEntries(await Promise.all(Object.entries(outputs).map(async ([k, v]) => [k, await hashValue(v)])));
        const entry = { outputs, hashes };
        await cache.set(key, entry);
        return entry;
      })();
      inflight.set(key, p);
      p.finally(() => inflight.delete(key)).catch(() => {});
    }
    return { entry: await p, cached: !owner };
  }

  async function runStep(ps: PlanStep) {
    const t0 = now();
    emit({ type: "step-start", id: ps.id });
    try {
      if (ctl.signal.aborted) return finish(ps.id, "cancelled", t0);

      const inputs: Record<string, Boxed> = {};
      for (const [port, src] of Object.entries(ps.inputs)) { const b = resolve(src); if (b) inputs[port] = b; }
      for (const [port, spec] of Object.entries(ps.def.inputs))
        if (!spec.optional && !inputs[port]) throw new StepError("workflow.missing-value", `required input "${port}" has no value`);

      const { entry, cached } = await produce(ps, inputs);
      for (const [port, value] of Object.entries(entry.outputs)) produced.set(`${ps.id}.${port}`, box(value, entry.hashes[port]));
      finish(ps.id, cached ? "cached" : "succeeded", t0);
    } catch (e) {
      if (ctl.signal.aborted) return finish(ps.id, "cancelled", t0);
      const code = (e as { code?: unknown }).code;
      finish(ps.id, "failed", t0, [{
        code: typeof code === "string" ? code : "workflow.step-failed",
        severity: "error",
        message: `${ps.def.qid}: ${e instanceof Error ? e.message : String(e)}`,
      }]);
      if (opts.failFast) ctl.abort(new Error("fail-fast"));
    }
  }

  // --- schedule: each step starts as soon as its dependencies finish ----------
  const finished = new Map<string, Promise<void>>();
  for (const ps of plan.steps) {                           // topological order: deps are already in the map
    finished.set(ps.id, Promise.all(ps.deps.map((d) => finished.get(d)!)).then(async () => {
      const t0 = now();
      if (ctl.signal.aborted) return finish(ps.id, "cancelled", t0);
      const bad = ps.deps.find((d) => reports[d]!.status !== "succeeded" && reports[d]!.status !== "cached");
      if (bad) return finish(ps.id, "skipped", t0);        // upstream failed; no slot needed
      await sem.acquire();
      try { await runStep(ps); } finally { sem.release(); }
    }));
  }
  await Promise.all(finished.values());

  // --- results ---------------------------------------------------------------
  const outputs: Record<string, unknown> = {};
  let complete = true;
  for (const [name, src] of Object.entries(plan.outputs)) {
    const b = resolve(src);
    if (b) outputs[name] = b.value; else complete = false;
  }
  for (const ps of plan.steps) {
    const st = reports[ps.id]!.status;
    if (st !== "succeeded" && st !== "cached") continue;
    for (const [port, spec] of Object.entries(ps.def.outputs))
      if (spec.type === "diagnostics") {
        const v = produced.get(`${ps.id}.${port}`)?.value as Diagnostic[] | undefined;
        if (v) diagnostics.push(...v);
      }
  }
  const ok = complete && plan.steps.every((s) => reports[s.id]!.status === "succeeded" || reports[s.id]!.status === "cached");
  return { ok, outputs, steps: reports, diagnostics };
}

