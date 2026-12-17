import type { CompiledMetamodel } from "./metamodel/compiled";

/**
 * Plain-data metamodel snapshot: the only metamodel representation that crosses
 * worker boundaries or reaches plugins. `buildQueries` can rebuild a query
 * layer from it on the UI side; a differential test guards against drift
 * between compiled queries and snapshot-derived queries.
 */
export interface MetamodelSnapshot {
  id: string;
  version: string;
  elementTypes: { id: string; name: string; categoryId: string; description: string; abstract: boolean }[];
  relationshipTypes: { id: string; name: string; description: string; symmetric: boolean }[];
  /** Allowed (source, rel, target) triples as indices into the arrays above. */
  triples: [number, number, number][];
}

/** Compiler output -> cloneable plain data. */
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
