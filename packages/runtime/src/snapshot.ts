import type { CompiledMetamodel, MetamodelSnapshot } from "@repo/core";

/** Move this into core/compile.ts later so the compiler emits the snapshot directly. */
export function toSnapshot(c: CompiledMetamodel): MetamodelSnapshot {
  const triples: [number, number, number][] = [];
  for (const rel of c.relationshipTypes)
    for (const s of c.elementTypes) {
      if (!s.outgoing.has(rel.idx)) continue;
      for (const t of c.elementTypes)
        if (t.incoming.has(rel.idx) && c.allows(s.idx, rel.idx, t.idx)) triples.push([s.idx, rel.idx, t.idx]);
    }
  return {
    id: c.id,
    version: c.version,
    elementTypes: c.elementTypes.map(({ id, name, categoryId, description, abstract }) => ({ id, name, categoryId, description, abstract })),
    relationshipTypes: c.relationshipTypes.map(({ id, name, description, symmetric }) => ({ id, name, description, symmetric })),
    triples,
  };
}

