import type { PropertyDef, TripleCardinality } from "./document";

export type TypeIdx = number & { readonly __brand: "TypeIdx" };
export type RelIdx = number & { readonly __brand: "RelIdx" };

export interface CompiledElementType {
  readonly idx: TypeIdx;
  readonly id: string;
  readonly name: string;
  readonly categoryId: string;
  readonly description: string;
  readonly abstract: boolean;
  /** lucide icon name from the metamodel, if declared. */
  readonly icon?: string;
  /** Effective properties: inherited first, own last (own wins on id clash). */
  readonly properties: ReadonlyMap<string, PropertyDef>;
  /** Relationship types this type may originate / receive (inheritance applied). */
  readonly outgoing: ReadonlySet<RelIdx>;
  readonly incoming: ReadonlySet<RelIdx>;
}

export interface CompiledRelationshipType {
  readonly idx: RelIdx;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: "structural" | "dependency" | "dynamic" | "other";
  readonly symmetric: boolean;
  readonly icon?: string;
  readonly properties: ReadonlyMap<string, PropertyDef>;
}

export interface CompiledMetamodel {
  readonly id: string;
  readonly version: string;
  readonly elementTypes: readonly CompiledElementType[];
  readonly relationshipTypes: readonly CompiledRelationshipType[];

  typeOf(id: string): CompiledElementType | undefined;
  relOf(id: string): CompiledRelationshipType | undefined;
  /** Reflexive: isA(t, t) === true. */
  isA(child: TypeIdx, ancestor: TypeIdx): boolean;
  allows(src: TypeIdx, rel: RelIdx, tgt: TypeIdx): boolean;
  /** Concrete (non-abstract) target types reachable from `src` via `rel`. */
  targetsFor(src: TypeIdx, rel: RelIdx): readonly TypeIdx[];
  /** Concrete source types that can reach `tgt` via `rel`. */
  sourcesFor(tgt: TypeIdx, rel: RelIdx): readonly TypeIdx[];
  cardinalityFor(src: TypeIdx, rel: RelIdx, tgt: TypeIdx): TripleCardinality | undefined;
}

