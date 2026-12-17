import type { MetamodelDoc, TripleCardinality } from "./document";

/**
 * Shared hierarchy and triple-rule expansion used by both lint and compile,
 * so the two can never disagree about which rule wins.
 *
 * Specificity rule: for a type pair (s, t), the applicable triple rule with the
 * smallest total distance (level(s, S) + level(t, T)) wins, where S/T are the
 * rule's declared source/target types and level is the BFS distance up the
 * specialization graph. Equal totals between two distinct rules are reported
 * as `metamodel.ambiguous-triple`. Document order is irrelevant.
 *
 * Symmetric relationships: pairs are canonicalized to (min, max) and each rule
 * is considered in both orientations; the winning cardinality object is shared
 * by both directions (hence the `metamodel.symmetric-cardinality` lint, which
 * rejects rules whose two ends differ).
 */

export interface TypeIndex {
  readonly tIdx: ReadonlyMap<string, number>;
  readonly rIdx: ReadonlyMap<string, number>;
  readonly E: number;
}

export function buildTypeIndex(doc: MetamodelDoc): TypeIndex {
  return {
    tIdx: new Map(doc.elementTypes.map((t, i) => [t.id, i] as const)),
    rIdx: new Map(doc.relationshipTypes.map((r, i) => [r.id, i] as const)),
    E: doc.elementTypes.length,
  };
}

export interface Ancestry {
  readonly parents: readonly (readonly number[])[];
  readonly anc: readonly ReadonlySet<number>[];
  readonly desc: readonly ReadonlySet<number>[];
  /** BFS level child -> ancestor; 0 for self; undefined when unrelated. */
  level(child: number, ancestor: number): number | undefined;
}

export function buildAncestry(doc: MetamodelDoc, tIdx: ReadonlyMap<string, number>): Ancestry {
  const E = doc.elementTypes.length;
  const parents: number[][] = Array.from({ length: E }, () => []);
  for (const s of doc.specializations) {
    const c = tIdx.get(s.childTypeId);
    const p = tIdx.get(s.parentTypeId);
    if (c === undefined || p === undefined) continue; // already reported by lint
    parents[c]!.push(p);
  }

  const anc: (Set<number> | undefined)[] = Array.from({ length: E });
  const ancOf = (i: number): Set<number> => {
    const memo = anc[i];
    if (memo) return memo;
    const s = new Set<number>([i]);
    for (const p of parents[i]!) for (const a of ancOf(p)) s.add(a);
    anc[i] = s;
    return s;
  };
  for (let i = 0; i < E; i++) ancOf(i);

  const desc: Set<number>[] = Array.from({ length: E }, () => new Set<number>());
  for (let c = 0; c < E; c++) for (const a of anc[c]!) desc[a]!.add(c);

  const level = (child: number, ancestor: number): number | undefined => {
    const up = anc[child];
    if (!up || !up.has(ancestor)) return undefined;
    let frontier = [child];
    const seen = new Set<number>(frontier);
    for (let d = 0; ; d++) {
      const next: number[] = [];
      for (const n of frontier) {
        if (n === ancestor) return d;
        for (const p of parents[n]!) if (!seen.has(p)) { seen.add(p); next.push(p); }
      }
      if (next.length === 0) return undefined; // unreachable with a valid DAG
      frontier = next;
    }
  };

  return { parents, anc: anc as ReadonlySet<number>[], desc, level };
}

export interface TripleExpansion {
  readonly allowed: ReadonlyMap<number, ReadonlyMap<number, TripleCardinality | undefined>>;
  readonly ambiguities: readonly { a: number; b: number; relId: string }[];
}

interface Cand { rule: number; sum: number; card: TripleCardinality | undefined }

export function expandTripleRules(
  doc: MetamodelDoc,
  idx: TypeIndex,
  ancestry: Ancestry,
): TripleExpansion {
  const { tIdx, rIdx, E } = idx;
  const byRel = new Map<number, Map<number, Cand>>();
  const ambiguities: { a: number; b: number; relId: string }[] = [];
  const seenAmb = new Set<string>();

  const put = (rel: number, key: number, cand: Cand) => {
    let m = byRel.get(rel);
    if (!m) { m = new Map<number, Cand>(); byRel.set(rel, m); }
    const prev = m.get(key);
    if (!prev || cand.sum < prev.sum) { m.set(key, cand); return; }
    if (cand.sum === prev.sum && cand.rule !== prev.rule) {
      const a = Math.min(cand.rule, prev.rule);
      const b = Math.max(cand.rule, prev.rule);
      const rk = `${rel}:${a}:${b}`;
      if (!seenAmb.has(rk)) {
        seenAmb.add(rk);
        ambiguities.push({ a, b, relId: doc.relationshipTypes[rel]?.id ?? "" });
      }
    }
  };

  doc.tripleRules.forEach((rule, ri) => {
    const rel = rIdx.get(rule.relationshipTypeId);
    const S = tIdx.get(rule.sourceTypeId);
    const T = tIdx.get(rule.targetTypeId);
    if (rel === undefined || S === undefined || T === undefined) return; // reported by lint
    const symmetric = doc.relationshipTypes[rel]?.symmetric ?? false;
    const pairKey = (s: number, t: number) => (Math.min(s, t) * E + Math.max(s, t));

    for (const a of ancestry.desc[S]!) {
      for (const b of ancestry.desc[T]!) {
        const dAS = ancestry.level(a, S);
        const dBT = ancestry.level(b, T);
        if (dAS === undefined || dBT === undefined) continue;

        if (!symmetric) {
          put(rel, a * E + b, { rule: ri, sum: dAS + dBT, card: rule.cardinality });
          continue;
        }
        // Symmetric: canonicalize the unordered pair; the declared cardinality
        // object is shared by both orientations (no mirroring).
        const k = pairKey(a, b);
        const o1 = { rule: ri, sum: dAS + dBT, card: rule.cardinality };
        const dBS = ancestry.level(b, S);
        const dAT = ancestry.level(a, T);
        if (dBS === undefined || dAT === undefined) {
          put(rel, k, o1);
        } else {
          const o2 = { rule: ri, sum: dBS + dAT, card: rule.cardinality };
          put(rel, k, o1.sum <= o2.sum ? o1 : o2);
        }
      }
    }
  });

  const allowed = new Map<number, Map<number, TripleCardinality | undefined>>();
  for (const [rel, m] of byRel) {
    const cards = new Map<number, TripleCardinality | undefined>();
    for (const [k, cand] of m) cards.set(k, cand.card);
    allowed.set(rel, cards);
  }
  return { allowed, ambiguities };
}
