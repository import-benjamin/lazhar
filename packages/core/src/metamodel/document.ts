import * as z from "zod";

const Id = z.string().min(1);

export type PropertyType =
  | { kind: "string"; pattern?: string; minLength?: number; maxLength?: number }
  | { kind: "number"; min?: number; max?: number; integer?: boolean }
  | { kind: "boolean" }
  | { kind: "enum"; values: string[] }
  | { kind: "ref"; targetTypeId: string }
  | { kind: "list"; item: PropertyType };

export const PropertyTypeSchema: z.ZodType<PropertyType> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("string"),
      pattern: z.string().optional(),
      minLength: z.number().int().optional(),
      maxLength: z.number().int().optional(),
    }),
    z.object({
      kind: z.literal("number"),
      min: z.number().optional(),
      max: z.number().optional(),
      integer: z.boolean().optional(),
    }),
    z.object({ kind: z.literal("boolean") }),
    z.object({ kind: z.literal("enum"), values: z.array(z.string()).min(1) }),
    z.object({ kind: z.literal("ref"), targetTypeId: Id }),
    z.object({ kind: z.literal("list"), item: PropertyTypeSchema }),
  ]),
);

export const PropertyDefSchema = z.strictObject({
  id: Id,
  name: Id,
  description: z.string().default(""),
  type: PropertyTypeSchema,
  required: z.boolean().default(false),
  default: z.unknown().optional(),
});
export type PropertyDef = z.infer<typeof PropertyDefSchema>;

const CardinalityEnd = z.strictObject({
  min: z.number().int().min(0).default(0),
  max: z.number().int().min(1).optional(), // undefined = unbounded
});
export type CardinalityEnd = z.infer<typeof CardinalityEnd>;

export const TripleCardinalitySchema = z.strictObject({
  source: CardinalityEnd.optional(),
  target: CardinalityEnd.optional(),
});
export type TripleCardinality = z.infer<typeof TripleCardinalitySchema>;

export const MetamodelDocSchema = z.strictObject({
  id: Id,
  name: Id,
  version: Id,
  source: z.string().optional(),
  sourceUrl: z.string().optional(),
  /** Composition; resolved and merged by the runtime BEFORE lint/compile. */
  extends: z.array(z.strictObject({ id: Id, version: Id })).default([]),
  categories: z.array(
    z.strictObject({ id: Id, name: Id, description: z.string().default("") }),
  ),
  elementTypes: z.array(
    z.strictObject({
      id: Id,
      name: Id,
      categoryId: Id,
      description: z.string().default(""),
      abstract: z.boolean().default(false),
      /** lucide.dev icon name (kebab-case) shown on the canvas node; falls back to the category icon. */
      icon: z.string().optional(),
      properties: z.array(PropertyDefSchema).default([]),
    }),
  ),
  relationshipTypes: z.array(
    z.strictObject({
      id: Id,
      name: Id,
      description: z.string().default(""),
      category: z.enum(["structural", "dependency", "dynamic", "other"]),
      symmetric: z.boolean().default(false),
      /** lucide.dev icon name for the relation label chip. */
      icon: z.string().optional(),
      properties: z.array(PropertyDefSchema).default([]),
    }),
  ),
  specializations: z.array(z.strictObject({ childTypeId: Id, parentTypeId: Id })),
  tripleRules: z.array(
    z.strictObject({
      sourceTypeId: Id,
      relationshipTypeId: Id,
      targetTypeId: Id,
      description: z.string().default(""),
      cardinality: TripleCardinalitySchema.optional(),
    }),
  ),
});
export type MetamodelDoc = z.infer<typeof MetamodelDocSchema>;

/** JSON Schema for plugin authors / editor tooling, generated, never hand-written. */
export const metamodelJsonSchema = () => z.toJSONSchema(MetamodelDocSchema);

