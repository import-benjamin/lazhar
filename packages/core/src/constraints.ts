import * as z from "zod";
import type { Diagnostic, Path, Ref } from "./diagnostics";

/**
 * Declarative constraints. Safe to evaluate anywhere (no code, no IO), so they
 * are the only constraint kind third-party plugins may contribute.
 *
 * `affected` is modeled statically: every check declares which kinds of edits
 * can change its results, which lets the store compute a conservative superset
 * of subjects to recheck. (Code constraints use the handler-based `affected`
 * from @repo/plugin-api and are trusted-tier only.)
 */

export const AnyValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string()),
  z.array(z.number()),
  z.array(z.boolean()),
]);

export const RequiredPropertySchema = z.strictObject({
  kind: z.literal("requiredProperty"),
  typeId: z.string().min(1),
  propertyId: z.string().min(1),
});
export const CardinalitySchema = z.strictObject({
  kind: z.literal("cardinality"),
  relationshipTypeId: z.string().min(1),
  /** The element type whose instances are counted on `end`. */
  subjectTypeId: z.string().min(1),
  /** Which end of the relationship the count is taken on. */
  end: z.enum(["source", "target"]),
  min: z.number().int().min(0),
  max: z.number().int().min(1).optional(), // undefined = unbounded
});
export const UniquePropertySchema = z.strictObject({
  kind: z.literal("uniqueProperty"),
  typeId: z.string().min(1),
  propertyId: z.string().min(1),
});

export const ConstraintDocSchema = z.discriminatedUnion("kind", [
  RequiredPropertySchema,
  CardinalitySchema,
  UniquePropertySchema,
]);
export type ConstraintDoc = z.infer<typeof ConstraintDocSchema>;

/** Structural fact the constraint evaluator needs; a thin, cloneable view. */
export interface ConstraintContext {
  /** Element id -> element type id. */
  elementTypeOf: ReadonlyMap<string, string>;
  /** Relationship endpoints: relationship id -> { source, target } element ids. */
  endpoints: ReadonlyMap<string, { source: string; target: string }>;
  /** Relationship id -> relationship type id (lets cardinality filter by type). */
  relTypeOf?: ReadonlyMap<string, string>;
  /** Element id -> resolved property values, keyed by property id. */
  propertyOf: (elementId: string, propertyId: string) => unknown;
}

/** Kinds of edits that can influence each constraint family. */
export type EditKind = "addElement" | "removeElement" | "renameElement" | "setProperty" | "connect" | "disconnect";

export function editKindsFor(c: ConstraintDoc): readonly EditKind[] {
  switch (c.kind) {
    case "requiredProperty": return ["addElement", "removeElement", "setProperty"];
    case "uniqueProperty": return ["addElement", "removeElement", "setProperty"];
    case "cardinality": return ["connect", "disconnect", "addElement", "removeElement"];
  }
}

/** Element/relationship ids whose check results may change for this edit. Superset allowed. */
export function affectedSubjects(
  c: ConstraintDoc,
  edit: { kind: EditKind; elementId?: string; relationshipId?: string },
  ctx: ConstraintContext,
): (Ref | "new")[] {
  const ids: (Ref | "new")[] = ["new"]; // recheck pending subjects conservatively
  switch (c.kind) {
    case "requiredProperty":
    case "uniqueProperty": {
      if ((edit.kind === "addElement" || edit.kind === "setProperty" || edit.kind === "removeElement") && edit.elementId) {
        const t = ctx.elementTypeOf.get(edit.elementId);
        if (t === c.typeId) ids.push({ kind: "element", id: edit.elementId });
      }
      if (edit.kind === "removeElement") {
        // Removing an element can invalidate uniqueness witnesses elsewhere.
        for (const id of ctx.elementTypeOf.keys()) {
          if (ctx.elementTypeOf.get(id) === c.typeId) ids.push({ kind: "element", id });
        }
      }
      return ids;
    }
    case "cardinality": {
      if (edit.relationshipId) ids.push({ kind: "relationship", id: edit.relationshipId });
      const ep = edit.relationshipId ? ctx.endpoints.get(edit.relationshipId) : undefined;
      if (ep) {
        ids.push({ kind: "element", id: edit.kind === "connect" || edit.kind === "disconnect" ? (c.end === "source" ? ep.source : ep.target) : ep.source });
        ids.push({ kind: "element", id: ep.target });
      }
      if (edit.elementId) ids.push({ kind: "element", id: edit.elementId });
      return ids;
    }
  }
}

/** Evaluate one constraint over the whole model; returns per-subject diagnostics. */
export function evaluateConstraint(
  c: ConstraintDoc,
  meta: { source: string },
  ctx: ConstraintContext,
): { subjects: Map<string, Diagnostic[]>; errors: Diagnostic[] } {
  const subjects = new Map<string, Diagnostic[]>();
  const errors: Diagnostic[] = [];
  const push = (key: string, d: Diagnostic) => {
    const list = subjects.get(key);
    if (list) list.push(d);
    else subjects.set(key, [d]);
  };

  switch (c.kind) {
    case "requiredProperty": {
      for (const [id, t] of ctx.elementTypeOf) {
        if (t !== c.typeId) continue;
        const v = ctx.propertyOf(id, c.propertyId);
        if (v === undefined) {
          push(`element:${id}`, {
            code: "constraint.required-property",
            severity: "error",
            message: `Element "${id}" of type "${c.typeId}" is missing required property "${c.propertyId}"`,
            subject: { kind: "element", id },
            source: meta.source,
          });
        }
      }
      return { subjects, errors };
    }
    case "uniqueProperty": {
      const seen = new Map<unknown, string>();
      for (const [id, t] of ctx.elementTypeOf) {
        if (t !== c.typeId) continue;
        const v = ctx.propertyOf(id, c.propertyId);
        if (v === undefined) continue;
        const key = JSON.stringify(v);
        const first = seen.get(key);
        if (first === undefined) seen.set(key, id);
        else {
          const msg = `Duplicate ${c.propertyId} "${String(v)}" on type "${c.typeId}" (elements "${first}", "${id}")`;
          push(`element:${first}`, { code: "constraint.unique-property", severity: "error", message: msg, subject: { kind: "element", id: first }, source: meta.source });
          push(`element:${id}`, { code: "constraint.unique-property", severity: "error", message: msg, subject: { kind: "element", id }, source: meta.source });
        }
      }
      return { subjects, errors };
    }
    case "cardinality": {
      for (const [id, t] of ctx.elementTypeOf) {
        if (t !== c.subjectTypeId) continue;
        let n = 0;
        for (const [relId, ep] of ctx.endpoints) {
          if (ctx.relTypeOf && ctx.relTypeOf.get(relId) !== c.relationshipTypeId) continue;
          const el = c.end === "source" ? ep.source : ep.target;
          if (el === id) n++;
        }
        if (n < c.min) {
          push(`element:${id}`, {
            code: "constraint.cardinality-min",
            severity: "error",
            message: `Element "${id}" has ${n} "${c.relationshipTypeId}" connection(s); minimum is ${c.min}`,
            subject: { kind: "element", id },
            source: meta.source,
          });
        }
        if (c.max !== undefined && n > c.max) {
          push(`element:${id}`, {
            code: "constraint.cardinality-max",
            severity: "error",
            message: `Element "${id}" has ${n} "${c.relationshipTypeId}" connection(s); maximum is ${c.max}`,
            subject: { kind: "element", id },
            source: meta.source,
          });
        }
      }
      return { subjects, errors };
    }
  }
}

/** Convenience: evaluate and flatten to one diagnostic list. */
export function checkConstraints(
  docs: readonly { doc: ConstraintDoc; source: string }[],
  ctx: ConstraintContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const { doc, source } of docs) out.push(...[...evaluateConstraint(doc, { source }, ctx).subjects.values()].flat());
  return out;
}

export type { Path };
