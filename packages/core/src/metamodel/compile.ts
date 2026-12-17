import { hasErrors, type Result } from "../diagnostics";
import type { MetamodelDoc, PropertyDef } from "./document";
import { lintMetamodel } from "./lint";
import { buildAncestry, buildTypeIndex, expandTripleRules } from "./expand";
import type {
  CompiledElementType,
  CompiledMetamodel,
  CompiledRelationshipType,
  RelIdx,
  TypeIdx,
} from "./compiled";

export function compileMetamodel(doc: MetamodelDoc): Result<CompiledMetamodel> {
  const diagnostics = [...lintMetamodel(doc)];
  if (hasErrors(diagnostics)) return { ok: false, diagnostics };

  const { tIdx, rIdx, E } = buildTypeIndex(doc);
  const ancestry = buildAncestry(doc, tIdx);
  const { allowed } = expandTripleRules(doc, { tIdx, rIdx, E }, ancestry);

  // --- effective properties ----------------------------------------------
  const effProps: (Map<string, PropertyDef> | undefined)[] = Array.from({ length: E });
  const propsOf = (i: number): Map<string, PropertyDef> => {
    const memo = effProps[i];
    if (memo) return memo;
    const m = new Map<string, PropertyDef>();
    for (const p of ancestry.parents[i]!) for (const [k, v] of propsOf(p)) m.set(k, v);
    for (const p of doc.elementTypes[i]!.properties) m.set(p.id, p);
    effProps[i] = m;
    return m;
  };
  for (let i = 0; i < E; i++) propsOf(i);

  // --- derived adjacency ---------------------------------------------------
  const outgoing: (Set<RelIdx> | undefined)[] = Array.from({ length: E }, () => undefined);
  const incoming: (Set<RelIdx> | undefined)[] = Array.from({ length: E }, () => undefined);
  const targets = new Map<number, TypeIdx[]>(); // rel * E + src
  const sources = new Map<number, TypeIdx[]>(); // rel * E + tgt
  const push = (m: Map<number, TypeIdx[]>, k: number, v: number) => {
    const l = m.get(k);
    if (l) l.push(v as TypeIdx);
    else m.set(k, [v as TypeIdx]);
  };
  const sets = (arr: (Set<RelIdx> | undefined)[], i: number): Set<RelIdx> => {
    const s = arr[i];
    if (s) return s;
    const s2 = new Set<RelIdx>();
    arr[i] = s2;
    return s2;
  };

  for (const [rel, pairs] of allowed) {
    const sym = doc.relationshipTypes[rel]?.symmetric ?? false;
    // Symmetric rules are stored on the canonical (min, max) pair; expand both
    // orientations so adjacency (and therefore targets/sources) covers both.
    const keys = sym
      ? [...pairs.keys()].flatMap((k) => {
          const s = Math.floor(k / E);
          const t = k % E;
          return s === t ? [k] : [k, t * E + s];
        })
      : [...pairs.keys()];
    for (const key of keys) {
      const s = Math.floor(key / E);
      const t = key % E;
      sets(outgoing, s).add(rel as RelIdx);
      sets(incoming, t).add(rel as RelIdx);
      if (!doc.elementTypes[t]!.abstract) push(targets, rel * E + s, t);
      if (!doc.elementTypes[s]!.abstract) push(sources, rel * E + t, s);
    }
  }

  // --- assemble -------------------------------------------------------------
  const elementTypes: CompiledElementType[] = doc.elementTypes.map((t, i) => ({
    idx: i as TypeIdx,
    id: t.id,
    name: t.name,
    categoryId: t.categoryId,
    description: t.description ?? "",
    abstract: t.abstract,
    icon: t.icon,
    properties: effProps[i]!,
    outgoing: outgoing[i] ?? new Set<RelIdx>(),
    incoming: incoming[i] ?? new Set<RelIdx>(),
  }));
  const relationshipTypes: CompiledRelationshipType[] = doc.relationshipTypes.map((r, i) => ({
    idx: i as RelIdx,
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    category: r.category,
    symmetric: r.symmetric,
    icon: r.icon,
    properties: new Map(r.properties.map((p) => [p.id, p] as const)),
  }));
  const EMPTY: readonly TypeIdx[] = [];

  const compiled: CompiledMetamodel = {
    id: doc.id,
    version: doc.version,
    elementTypes,
    relationshipTypes,
    typeOf: (id) => {
      const i = tIdx.get(id);
      return i === undefined ? undefined : elementTypes[i];
    },
    relOf: (id) => {
      const i = rIdx.get(id);
      return i === undefined ? undefined : relationshipTypes[i];
    },
    isA: (child, ancestor) => ancestry.anc[child]!.has(ancestor),
    allows: (s, r, t) => {
      const m = allowed.get(r);
      if (!m) return false;
      if (m.has(s * E + t)) return true;
      return (doc.relationshipTypes[r]?.symmetric ?? false) && m.has(t * E + s);
    },
    targetsFor: (s, r) => targets.get(r * E + s) ?? EMPTY,
    sourcesFor: (t, r) => sources.get(r * E + t) ?? EMPTY,
    cardinalityFor: (s, r, t) => {
      const m = allowed.get(r);
      if (!m) return undefined;
      const direct = m.get(s * E + t);
      if (direct !== undefined || m.has(s * E + t)) return direct;
      return (doc.relationshipTypes[r]?.symmetric ?? false) ? m.get(t * E + s) : undefined;
    },
  };
  return { ok: true, value: compiled, diagnostics };
}
