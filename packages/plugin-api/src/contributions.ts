import type {
  ChangeSet, Diagnostic, ModelDoc, MetamodelSnapshot, ReadonlyModelStore, Ref, ViewDoc, NonBatchOp,
} from "@repo/core";
import type { HandlerContext } from "./context";

type MaybePromise<T> = T | Promise<T>;

export interface FileData {
  name: string;
  mediaType: string;
  data: string | Uint8Array;
}

/** Runtime value for each manifest PortType. All structured-cloneable. */
export interface PortValues {
  model: ModelDoc;
  metamodel: MetamodelSnapshot;
  views: ViewDoc[];
  file: FileData;
  files: FileData[];
  diagnostics: Diagnostic[];
  json: unknown;
  string: string;
  number: number;
  boolean: boolean;
}

// --- importers / exporters ---------------------------------------------------

export interface ImporterHandler {
  import(
    input: { file: FileData; metamodel: MetamodelSnapshot; options?: Record<string, unknown> },
    ctx: HandlerContext,
  ): MaybePromise<{ model: ModelDoc; views?: ViewDoc[]; diagnostics: Diagnostic[] }>;
}

export interface ExporterHandler {
  export(
    input: { model: ModelDoc; views: ViewDoc[]; metamodel: MetamodelSnapshot; options?: Record<string, unknown> },
    ctx: HandlerContext,
  ): MaybePromise<{ files: FileData[]; diagnostics?: Diagnostic[] }>;
}

// --- layout --------------------------------------------------------------------

export interface LayoutGraph {
  nodes: { id: string; width: number; height: number; x?: number; y?: number; pinned?: boolean }[];
  edges: { id: string; source: string; target: string }[];
}
export interface LayoutResult {
  positions: Record<string, { x: number; y: number }>;
  routes?: Record<string, { x: number; y: number }[]>;
}
export interface LayoutHandler {
  layout(graph: LayoutGraph, options: Record<string, unknown>, ctx: HandlerContext): MaybePromise<LayoutResult>;
}

// --- workflow steps ------------------------------------------------------------

export interface StepHandler {
  /** Keys must match the manifest's declared input/output ports; the host validates both sides. */
  run(inputs: Record<string, unknown>, ctx: HandlerContext): MaybePromise<Record<string, unknown>>;
}

// --- code constraints (TRUSTED TIER ONLY) --------------------------------------

export interface CodeConstraintHandler {
  /** Superset rule: must include every subject whose result may have changed. */
  affected(changes: ChangeSet, store: ReadonlyModelStore): Iterable<Ref>;
  check(subject: Ref, store: ReadonlyModelStore): Diagnostic[];
  /** Optional hard invariant. Sync, pure; any "error" vetoes the op. */
  before?(op: Exclude<NonBatchOp, { type: "batch" }>, store: ReadonlyModelStore): Diagnostic[];
}

// --- module shape ---------------------------------------------------------------

/** Keys are the manifest's *local* ids. */
export interface PluginModule {
  importers?: Record<string, ImporterHandler>;
  exporters?: Record<string, ExporterHandler>;
  layouts?: Record<string, LayoutHandler>;
  steps?: Record<string, StepHandler>;
  constraints?: Record<string, CodeConstraintHandler>;
}

