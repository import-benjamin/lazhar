import type {
  CodeConstraintHandler, ExporterHandler, ImporterHandler, LayoutHandler, Manifest, StepHandler,
} from "@repo/plugin-api";
import type { CompiledMetamodel, ConstraintDoc, MetamodelDoc, MetamodelSnapshot } from "@repo/core";
import type { Registry } from "./registry";
import type { CallOptions } from "./types";

type C = Manifest["contributes"];
type Item<K extends "importers" | "exporters" | "layouts" | "steps" | "notations" | "viewpoints" | "workflows"> = C[K][number];

/** (input, ctx) => R   becomes   (input, opts?) => Promise<Awaited<R>> */
type Async<F> = F extends (...a: [infer A, infer B, any]) => infer R
  ? (a: A, b: B, opts?: CallOptions) => Promise<Awaited<R>>
  : F extends (a: infer A, ctx: any) => infer R
  ? (a: A, opts?: CallOptions) => Promise<Awaited<R>>
  : never;

interface Base { qid: string; pluginId: string }

export interface MetamodelEntry extends Base { doc: MetamodelDoc; compiled: CompiledMetamodel; snapshot: MetamodelSnapshot }
export interface ImporterEntry extends Base { decl: Item<"importers">; import: Async<ImporterHandler["import"]> }
export interface ExporterEntry extends Base { decl: Item<"exporters">; export: Async<ExporterHandler["export"]> }
export interface LayoutEntry extends Base { decl: Item<"layouts">; layout: Async<LayoutHandler["layout"]> }
export interface StepEntry extends Base { decl: Item<"steps">; run: Async<StepHandler["run"]> }
export interface AssetEntry<D> extends Base { decl: D; read(path: string): Promise<string> }

export type ConstraintEntry =
  | (Base & { kind: "declarative"; doc: ConstraintDoc })
  | (Base & { kind: "code"; appliesTo: string[]; handler: CodeConstraintHandler });

export interface HostRegistries {
  metamodels: Registry<MetamodelEntry>;
  constraints: Registry<ConstraintEntry>;
  importers: Registry<ImporterEntry>;
  exporters: Registry<ExporterEntry>;
  layouts: Registry<LayoutEntry>;
  steps: Registry<StepEntry>;
  notations: Registry<AssetEntry<Item<"notations">>>;
  viewpoints: Registry<AssetEntry<Item<"viewpoints">>>;
  workflows: Registry<AssetEntry<Item<"workflows">>>;
}

