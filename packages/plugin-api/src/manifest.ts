import * as z from "zod";
import { ConstraintDocSchema } from "@repo/core";
import { CapabilitiesSchema } from "./capabilities";

export const PluginId = z.string().regex(/^[a-z0-9]+(\.[a-z0-9-]+)+$/, "reverse-DNS style, e.g. acme.markdown-spec");
export const LocalId = z.string().regex(/^[a-z][a-z0-9-]*$/);
const Path = z.string().min(1).regex(/^\.\//, "must be relative to the plugin root");
const MediaType = z.string().min(1); // "text/markdown", or ".xml"

export const PortType = z.enum([
  "model",
  "metamodel",
  "views",
  "file",
  "files",
  "diagnostics",
  "json",
  "string",
  "number",
  "boolean",
]);
export type PortType = z.infer<typeof PortType>;

const PortDecl = z.strictObject({
  type: PortType,
  optional: z.boolean().default(false),
  description: z.string().default(""),
  /** JSON Schema for validating "json" typed ports. */
  jsonSchema: z.record(z.string(), z.unknown()).optional(),
});

const Described = { name: z.string().min(1), description: z.string().default("") };

export const ContributesSchema = z.looseObject({
  // unknown keys are tolerated (warning in analyze.ts) so newer plugins degrade on older hosts
  metamodels: z.array(z.strictObject({ id: LocalId, file: Path })).default([]),

  constraints: z
    .array(
      z.union([
        z.strictObject({ id: LocalId, ...Described, doc: z.lazy(() => ConstraintDocSchema) }), // declarative
        z.strictObject({
          id: LocalId,
          ...Described,
          code: z.literal(true), // trusted only
          appliesTo: z.array(z.string()).default([]),
        }),
      ])
    )
    .default([]),

  notations: z
    .array(
      z.strictObject({
        id: LocalId,
        metamodel: z.string(),
        icons: Path.optional(),
        styles: Path.optional(),
      })
    )
    .default([]),

  viewpoints: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        metamodel: z.string(),
        elementTypes: z.array(z.string()).optional(), // undefined = all
        relationshipTypes: z.array(z.string()).optional(),
        layout: z.string().optional(), // qualified layout id
      })
    )
    .default([]),

  layouts: z.array(z.strictObject({ id: LocalId, ...Described })).default([]),

  importers: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        accepts: z.array(MediaType).min(1),
        metamodels: z.array(z.string()).optional(), // restrict to these metamodels
      })
    )
    .default([]),

  exporters: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        produces: z.array(MediaType).min(1),
        metamodels: z.array(z.string()).optional(),
        /** Other contributions this exporter needs, e.g. ["canvas:pixi"]. */
        requires: z.array(z.string()).default([]),
        /** "canvas-image" is host-native (drives the active canvas); custom kinds load `file`. */
        kind: z.enum(["canvas-image", "custom"]).default("custom"),
        file: Path.optional(),
      })
    )
    .default([]),

  steps: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        inputs: z.record(z.string(), PortDecl).default({}),
        outputs: z.record(z.string(), PortDecl).default({}),
        pure: z.boolean().default(true), // false = never cached
        version: z.string().default("1"), // bump to invalidate cache entries
      })
    )
    .default([]),

  workflows: z.array(z.strictObject({ id: LocalId, ...Described, file: Path })).default([]),

  /** Storage plugins: native kinds are host-implemented; custom kinds load `file` (exports `createBackend()`). */
  storage: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        file: Path.optional(),
        kind: z.enum(["opfs", "local", "http", "custom"]).default("custom"),
        baseUrl: z.string().optional(), // for kind "http"
      })
    )
    .default([]),

  /** Canvas (visual editor) plugins: "pixi" is host-native; custom kinds load `file` (exports `createCanvas`). */
  canvases: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        kind: z.enum(["pixi", "custom"]).default("custom"),
        file: Path.optional(),
      })
    )
    .default([]),

  /** Editor plugins: non-canvas editing views of a model (e.g. a JSON editor).
   *  "json" is host-native; custom kinds load `file` (exports `createEditor`). */
  editors: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        kind: z.enum(["json", "custom"]).default("json"),
        file: Path.optional(),
      })
    )
    .default([]),

  /** Sync plugins connect the app to external model sources (e.g. the MCP bridge). */
  sync: z
    .array(
      z.strictObject({
        id: LocalId,
        ...Described,
        kind: z.enum(["mcp-ws", "custom"]).default("mcp-ws"),
        /** Default endpoint, e.g. ws://127.0.0.1:9977 */
        url: z.string().optional(),
        file: Path.optional(),
      })
    )
    .default([]),
});

export const ManifestSchema = z.strictObject({
  id: PluginId,
  name: z.string().min(1),
  version: z.string().min(1), // semver, checked by the runtime
  apiVersion: z.number().int().min(1), // host API major
  description: z.string().default(""),
  main: Path.optional(), // module exporting handlers; absent = declarative
  dependencies: z.record(PluginId, z.string()).default({}), // plugin id -> semver range
  capabilities: CapabilitiesSchema.default({}), // REQUESTED
  contributes: ContributesSchema.prefault({}), // input default; schema fills the rest
});
export type Manifest = z.infer<typeof ManifestSchema>;
