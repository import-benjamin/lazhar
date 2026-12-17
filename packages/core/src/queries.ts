import type {
  ModelElement,
  ModelRelationship,
  ReadonlyModelStore,
} from "./store";

/**
 * Query layer rebuilt over a plain-data snapshot or a store. O(n) scans here
 * are fine for the sizes the editor targets; the store's own maps handle the
 * hot paths.
 */
export interface ModelQueries {
  /** Elements grouped by type id. */
  byType(typeId: string): ModelElement[];
  /** Relationships of a given type. */
  relsOfType(typeId: string): ModelRelationship[];
  /** All relationships touching an element in any direction. */
  touching(elementId: string): ModelRelationship[];
  /** Resolve a `ref`-typed property to the target element, if present. */
  resolveRef(elementId: string, propertyId: string): ModelElement | undefined;
}

export function buildQueries(store: ReadonlyModelStore): ModelQueries {
  const allElements = (): ModelElement[] => {
    const out: ModelElement[] = [];
    // Iterating a Map-backed store through its public surface keeps this usable
    // over snapshots as well; see fromSnapshot below for the plain-data variant.
    const doc = store.toDocument();
    for (const e of doc.elements) {
      const el = store.element(e.id);
      if (el) out.push(el);
    }
    return out;
  };

  return {
    byType(typeId: string) {
      return allElements().filter((e) => store.typeIdOf(e.id) === typeId);
    },
    relsOfType(typeId: string) {
      const out: ModelRelationship[] = [];
      for (const e of allElements()) {
        for (const r of store.outgoingOf(e.id)) if (r.typeId === typeId) out.push(r);
      }
      return out;
    },
    touching(elementId: string) {
      return [...store.outgoingOf(elementId), ...store.incomingOf(elementId)];
    },
    resolveRef(elementId: string, propertyId: string) {
      const v = store.propertyOf(elementId, propertyId);
      return typeof v === "string" ? store.element(v) : undefined;
    },
  };
}
