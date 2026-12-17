import type { Diagnostic, Path } from "../diagnostics";
import type { MetamodelDoc, PropertyDef, PropertyType } from "./document";
import { buildAncestry, buildTypeIndex, expandTripleRules } from "./expand";

export function lintMetamodel(doc: MetamodelDoc): Diagnostic[] {
  const out: Diagnostic[] = [];
  const err = (code: string, message: string, path: Path) =>
    out.push({ code, severity: "error", message, path });

  const unique = (items: readonly { id: string }[], coll: string, base?: Path) => {
    const seen = new Set<string>();
    items.forEach((it, i) => {
      if (seen.has(it.id)) {
        err("metamodel.duplicate-id", `Duplicate id "${it.id}" in ${coll}`,
          base ? [...base, i, "id"] : [coll, i, "id"]);
      }
      seen.add(it.id);
    });
  };
  unique(doc.categories, "categories");
  unique(doc.elementTypes, "elementTypes");
  unique(doc.relationshipTypes, "relationshipTypes");

  const cats = new Set(doc.categories.map((c) => c.id));
  const ets = new Set(doc.elementTypes.map((e) => e.id));
  const rts = new Set(doc.relationshipTypes.map((r) => r.id));
  const ref = (set: Set<string>, id: string, label: string, path: Path) => {
    if (!set.has(id)) err("metamodel.unknown-ref", `Unknown ${label} "${id}"`, path);
  };

  const lintPropType = (t: PropertyType, path: Path) => {
    if (t.kind === "ref") ref(ets, t.targetTypeId, "targetTypeId", [...path, "targetTypeId"]);
    else if (t.kind === "list") lintPropType(t.item, [...path, "item"]);
    else if (t.kind === "string" && t.pattern !== undefined) {
      try { new RegExp(t.pattern); } catch {
        err("metamodel.bad-pattern", `Invalid regular expression "${t.pattern}"`, [...path, "pattern"]);
      }
    }
  };
  const lintProps = (props: readonly PropertyDef[], base: Path) => {
    unique(props, "properties", [...base, "properties"]);
    props.forEach((p, i) => lintPropType(p.type, [...base, "properties", i, "type"]));
  };

  doc.elementTypes.forEach((e, i) => {
    ref(cats, e.categoryId, "categoryId", ["elementTypes", i, "categoryId"]);
    lintProps(e.properties, ["elementTypes", i]);
  });
  doc.relationshipTypes.forEach((r, i) => lintProps(r.properties, ["relationshipTypes", i]));

  doc.specializations.forEach((s, i) => {
    ref(ets, s.childTypeId, "childTypeId", ["specializations", i, "childTypeId"]);
    ref(ets, s.parentTypeId, "parentTypeId", ["specializations", i, "parentTypeId"]);
  });
  doc.tripleRules.forEach((t, i) => {
    ref(ets, t.sourceTypeId, "sourceTypeId", ["tripleRules", i, "sourceTypeId"]);
    ref(rts, t.relationshipTypeId, "relationshipTypeId", ["tripleRules", i, "relationshipTypeId"]);
    ref(ets, t.targetTypeId, "targetTypeId", ["tripleRules", i, "targetTypeId"]);
  });

  out.push(...findSpecializationCycles(doc));

  // Cardinality sanity: max >= min, and a symmetric rule's two ends must agree
  // (both directions share one cardinality object, so differing ends are unsound).
  doc.tripleRules.forEach((t, i) => {
    const c = t.cardinality;
    if (!c) return;
    for (const end of ["source", "target"] as const) {
      const e = c[end];
      if (e && e.max !== undefined && e.max < e.min) {
        err("metamodel.bad-cardinality", `max < min on ${end} end`, ["tripleRules", i, "cardinality", end]);
      }
    }
    const rt = doc.relationshipTypes.find((r) => r.id === t.relationshipTypeId);
    if (rt?.symmetric) {
      const s = c.source ?? { min: 0 };
      const tg = c.target ?? { min: 0 };
      const sameMin = s.min === tg.min;
      const sameMax = (s.max ?? undefined) === (tg.max ?? undefined);
      if (!sameMin || !sameMax) {
        err(
          "metamodel.symmetric-cardinality",
          `Symmetric relationship "${rt.id}" must declare identical cardinality on both ends`,
          ["tripleRules", i, "cardinality"],
        );
      }
    }
  });

  // Ambiguous triples: two distinct rules tie on specificity for some type pair.
  out.push(...findAmbiguousTriples(doc));

  return out;
}

/**
 * Runs the exact same expansion the compiler uses; anything it flags as a tie
 * is reported here as an error, since the winner would depend on rule numbering.
 */
function findAmbiguousTriples(doc: MetamodelDoc): Diagnostic[] {
  if (hasStructuralProblems(doc)) return []; // avoid cascading noise; fix refs/cycles first
  const idx = buildTypeIndex(doc);
  const ancestry = buildAncestry(doc, idx.tIdx);
  const { ambiguities } = expandTripleRules(doc, idx, ancestry);
  return ambiguities.map(({ a, b, relId }) => ({
    code: "metamodel.ambiguous-triple" as const,
    severity: "error" as const,
    message: `Rules #${a} and #${b} are equally specific for some type pair on "${relId}"; the winner would depend on rule numbering, not intent`,
    path: ["tripleRules"],
  }));
}

function hasStructuralProblems(doc: MetamodelDoc): boolean {
  // Cheap re-entry guard: run the structural checks only, not this one.
  const ids = new Set<string>();
  for (const t of [...doc.elementTypes, ...doc.relationshipTypes, ...doc.categories]) {
    if (ids.has(t.id)) return true;
    ids.add(t.id);
  }
  const etIds = new Set(doc.elementTypes.map((e) => e.id));
  const rtIds = new Set(doc.relationshipTypes.map((r) => r.id));
  for (const s of doc.specializations)
    if (!etIds.has(s.childTypeId) || !etIds.has(s.parentTypeId)) return true;
  for (const t of doc.tripleRules)
    if (!etIds.has(t.sourceTypeId) || !etIds.has(t.targetTypeId) || !rtIds.has(t.relationshipTypeId))
      return true;
  return findSpecializationCycles(doc).length > 0;
}

/** Three-colour DFS over child -> parents (multiple parents allowed). */
function findSpecializationCycles(doc: MetamodelDoc): Diagnostic[] {
  const parents = new Map<string, string[]>();
  for (const s of doc.specializations) {
    const list = parents.get(s.childTypeId);
    if (list) list.push(s.parentTypeId);
    else parents.set(s.childTypeId, [s.parentTypeId]);
  }

  const color = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  const stack: string[] = [];
  const cyclic = new Set<string>();

  const dfs = (node: string) => {
    color.set(node, 1);
    stack.push(node);
    for (const p of parents.get(node) ?? []) {
      const c = color.get(p);
      if (c === 1) for (const id of stack.slice(stack.indexOf(p))) cyclic.add(id);
      else if (c === undefined) dfs(p);
    }
    stack.pop();
    color.set(node, 2);
  };
  for (const start of parents.keys()) if (!color.has(start)) dfs(start);

  const out: Diagnostic[] = [];
  doc.specializations.forEach((s, i) => {
    if (cyclic.has(s.childTypeId) && cyclic.has(s.parentTypeId)) {
      out.push({
        code: "metamodel.specialization-cycle",
        severity: "error",
        message: `Specialization cycle involving "${s.childTypeId}" -> "${s.parentTypeId}"`,
        path: ["specializations", i],
      });
    }
  });
  return out;
}
