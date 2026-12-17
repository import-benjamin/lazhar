import type { Diagnostic } from "./diagnostics";
import type { CompiledMetamodel } from "./metamodel/compiled";
import { buildQueries, type ModelQueries } from "./queries";
import type { ConstraintDoc } from "./constraints";
import { evaluateConstraint } from "./constraints";
import { checkValue, canonicalize } from "./serialize";

/**
 * Normalized model store with in/out edge indexes. Mutable inside, plain data
 * at the edges (`toDocument`). All edits are serializable ops returning an
 * exact inverse op and a ChangeSet.
 */

export interface ModelElement {
  readonly id: string;
  readonly typeId: string;
  readonly name: string;
  readonly properties: ReadonlyMap<string, unknown>;
}

export interface ModelRelationship {
  readonly id: string;
  readonly typeId: string;
  readonly source: string;
  readonly target: string;
  readonly properties: ReadonlyMap<string, unknown>;
}

export interface ModelDoc {
  metamodelId: string;
  elements: { id: string; typeId: string; name: string; properties: Record<string, unknown> }[];
  relationships: { id: string; typeId: string; source: string; target: string; properties: Record<string, unknown> }[];
}

export interface ViewDoc {
  id: string;
  name: string;
  elements: Record<string, { x: number; y: number }>;
  relationships: string[];
}

export type NonBatchOp =
  | { type: "addElement"; id: string; typeId: string; name: string }
  | { type: "removeElement"; id: string }
  | { type: "renameElement"; id: string; name: string }
  | { type: "setProperty"; elementId: string; propertyId: string; value: unknown }
  | { type: "connect"; id: string; typeId: string; source: string; target: string; properties?: Record<string, unknown> }
  | { type: "disconnect"; id: string };

export type ModelOp = NonBatchOp | { type: "batch"; ops: ModelOp[] };

export interface ChangeSet {
  addedElements: string[];
  removedElements: string[];
  renamedElements: string[];
  propertyChanged: { elementId: string; propertyId: string }[];
  addedRelationships: string[];
  removedRelationships: string[];
}

export interface ApplyResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  inverse?: ModelOp;
  changes?: ChangeSet;
}

export interface ReadonlyModelStore {
  readonly elementCount: number;
  readonly relationshipCount: number;
  element(id: string): ModelElement | undefined;
  relationship(id: string): ModelRelationship | undefined;
  typeIdOf(id: string): string | undefined;
  endpointsOf(relationshipId: string): { source: string; target: string } | undefined;
  outgoingOf(elementId: string): readonly ModelRelationship[];
  incomingOf(elementId: string): readonly ModelRelationship[];
  propertyOf(elementId: string, propertyId: string): unknown;
  /** Canonical, sorted plain-data form for git-friendly serialization. */
  toDocument(): ModelDoc;
  readonly queries: ModelQueries;
}

export interface ModelStore extends ReadonlyModelStore {
  apply(op: ModelOp, mode?: "conform" | "diagnose"): ApplyResult;
  validate(): Diagnostic[];
}

export type Listener = (changes: ChangeSet | undefined, diagnostics: Diagnostic[]) => void;

export function emptyChangeSet(): ChangeSet {
  return {
    addedElements: [], removedElements: [], renamedElements: [],
    propertyChanged: [], addedRelationships: [], removedRelationships: [],
  };
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

interface MutElement { id: string; typeId: string; name: string; properties: Map<string, unknown> }
interface MutRel { id: string; typeId: string; source: string; target: string; properties: Map<string, unknown> }

export interface ModelStoreOptions {
  metamodel: CompiledMetamodel;
  constraints?: readonly { doc: ConstraintDoc; source: string }[];
}

export class ModelSession implements ModelStore {
  private meta: CompiledMetamodel;
  private constraints: readonly { doc: ConstraintDoc; source: string }[];
  private elements = new Map<string, MutElement>();
  private rels = new Map<string, MutRel>();
  private outEdges = new Map<string, MutRel[]>();
  private inEdges = new Map<string, MutRel[]>();
  private listeners = new Set<Listener>();
  private cachedDiags: Diagnostic[] | undefined;
  readonly queries: ModelQueries;

  constructor(opts: ModelStoreOptions) {
    this.meta = opts.metamodel;
    this.constraints = opts.constraints ?? [];
    this.queries = buildQueries(this as ReadonlyModelStore);
  }

  // --- reads --------------------------------------------------------------

  get elementCount() { return this.elements.size; }
  get relationshipCount() { return this.rels.size; }

  element(id: string) { return this.elements.get(id); }
  relationship(id: string) { return this.rels.get(id); }
  typeIdOf(id: string) { return this.elements.get(id)?.typeId; }
  endpointsOf(relationshipId: string) {
    const r = this.rels.get(relationshipId);
    return r ? { source: r.source, target: r.target } : undefined;
  }
  outgoingOf(elementId: string) { return this.outEdges.get(elementId) ?? []; }
  incomingOf(elementId: string) { return this.inEdges.get(elementId) ?? []; }
  propertyOf(elementId: string, propertyId: string) { return this.elements.get(elementId)?.properties.get(propertyId); }

  toDocument(): ModelDoc {
    const el = [...this.elements.values()]
      .sort(byId)
      .map((e) => ({ id: e.id, typeId: e.typeId, name: e.name, properties: canonicalize(e.properties) }));
    const rl = [...this.rels.values()]
      .sort(byId)
      .map((r) => ({ id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: canonicalize(r.properties) }));
    return { metamodelId: this.meta.id, elements: el, relationships: rl };
  }

  // --- subscribe ----------------------------------------------------------

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private notify(changes: ChangeSet | undefined) {
    const diags = this.diagnose();
    for (const l of this.listeners) l(changes, diags);
  }

  // --- validation ---------------------------------------------------------

  /** Integrity + conformance + declarative constraints over the whole model. */
  diagnose(): Diagnostic[] {
    if (this.cachedDiags) return this.cachedDiags;
    this.cachedDiags = this.computeDiagnose();
    return this.cachedDiags;
  }

  validate(): Diagnostic[] { return this.diagnose(); }

  private computeDiagnose(): Diagnostic[] {
    const out: Diagnostic[] = [];

    for (const e of this.elements.values()) {
      const t = this.meta.typeOf(e.typeId);
      if (!t) {
        out.push({ code: "model.unknown-type", severity: "error", message: `Element "${e.id}" has unknown type "${e.typeId}"`, subject: { kind: "element", id: e.id }, source: "core" });
        continue;
      }
      if (!e.name) {
        out.push({ code: "model.missing-name", severity: "error", message: `Element "${e.id}" has an empty name`, subject: { kind: "element", id: e.id }, source: "core" });
      }
      for (const [pid, def] of t.properties) {
        const v = e.properties.get(pid);
        if (def.required && v === undefined) {
          out.push({ code: "model.missing-required-property", severity: "error", message: `Missing required property "${pid}" on "${e.id}"`, subject: { kind: "element", id: e.id }, source: "core" });
          continue;
        }
        if (v === undefined) continue;
        const bad = checkValue(def.type, v);
        if (bad) out.push({ code: "model.bad-property-value", severity: "error", message: `Property "${pid}" on "${e.id}": ${bad}`, subject: { kind: "element", id: e.id }, source: "core" });
      }
    }

    for (const r of this.rels.values()) {
      const rt = this.meta.relOf(r.typeId);
      if (!rt) {
        out.push({ code: "model.unknown-rel-type", severity: "error", message: `Relationship "${r.id}" has unknown type "${r.typeId}"`, subject: { kind: "relationship", id: r.id }, source: "core" });
        continue;
      }
      const s = this.elements.get(r.source);
      const t = this.elements.get(r.target);
      if (!s || !t) {
        out.push({ code: "model.dangling-endpoint", severity: "error", message: `Relationship "${r.id}" references a missing element`, subject: { kind: "relationship", id: r.id }, source: "core" });
        continue;
      }
      const si = this.meta.typeOf(s.typeId);
      const ti = this.meta.typeOf(t.typeId);
      if (!si || !ti || !this.meta.allows(si.idx, rt.idx, ti.idx)) {
        out.push({ code: "model.disallowed-relationship", severity: "error", message: `"${r.typeId}" from "${s.typeId}" to "${t.typeId}" is not allowed by the metamodel`, subject: { kind: "relationship", id: r.id }, source: "core" });
      }
    }

    const ctx = {
      elementTypeOf: new Map([...this.elements].map(([id, e]) => [id, e.typeId] as const)),
      endpoints: new Map([...this.rels].map(([id, r]) => [id, { source: r.source, target: r.target }] as const)),
      relTypeOf: new Map([...this.rels].map(([id, r]) => [id, r.typeId] as const)),
      propertyOf: (eid: string, pid: string) => this.elements.get(eid)?.properties.get(pid),
    };
    for (const { doc, source } of this.constraints) {
      const { subjects } = evaluateConstraint(doc, { source }, ctx);
      for (const ds of subjects.values()) out.push(...ds);
    }
    return out;
  }

  // --- apply --------------------------------------------------------------

  apply(op: ModelOp, mode: "conform" | "diagnose" = "conform"): ApplyResult {
    const before = this.snapshotOfState();
    const res = this.applyInner(op);
    if (!res.ok) {
      this.rollback(before);
      return res;
    }
    const inverse = this.buildInverse(op, before);
    const changes = this.diff(before);

    if (mode === "conform") {
      const diags = this.computeDiagnose();
      if (diags.some((d) => d.severity === "error")) {
        this.rollback(before);
        return { ok: false, diagnostics: diags, changes: emptyChangeSet() };
      }
    }
    this.cachedDiags = undefined;
    this.notify(changes);
    return { ok: true, diagnostics: [], inverse, changes };
  }

  private snapshotOfState() {
    return {
      elements: new Map([...this.elements].map(([id, e]) => [id, { ...e, properties: new Map(e.properties) }] as const)),
      rels: new Map([...this.rels].map(([id, r]) => [id, { ...r, properties: new Map(r.properties) }] as const)),
    };
  }

  private rollback(s: { elements: Map<string, MutElement>; rels: Map<string, MutRel> }) {
    this.elements = new Map([...s.elements].map(([id, e]) => [id, { ...e, properties: new Map(e.properties) }] as const));
    this.rels = new Map([...s.rels].map(([id, r]) => [id, { ...r, properties: new Map(r.properties) }] as const));
    this.reindex();
  }

  private reindex() {
    this.outEdges.clear();
    this.inEdges.clear();
    for (const r of this.rels.values()) {
      const o = this.outEdges.get(r.source);
      if (o) o.push(r);
      else this.outEdges.set(r.source, [r]);
      const i = this.inEdges.get(r.target);
      if (i) i.push(r);
      else this.inEdges.set(r.target, [r]);
    }
  }

  private static protoGuard(id: string) {
    return id === "__proto__" || id === "constructor" || id === "prototype";
  }

  private applyInner(op: ModelOp): ApplyResult {
    if (op.type === "batch") {
      for (const child of op.ops) {
        const r = this.applyInner(child);
        if (!r.ok) return r; // caller rolls back
      }
      return { ok: true, diagnostics: [] };
    }
    switch (op.type) {
      case "addElement": {
        if (!/^[A-Za-z0-9_-]+$/.test(op.id) || ModelSession.protoGuard(op.id)) {
          return { ok: false, diagnostics: [{ code: "model.bad-id", severity: "error", message: `Invalid element id "${op.id}"`, source: "core" }] };
        }
        if (this.elements.has(op.id) || this.rels.has(op.id)) {
          return { ok: false, diagnostics: [{ code: "model.duplicate-id", severity: "error", message: `Id "${op.id}" already in use`, source: "core" }] };
        }
        const t = this.meta.typeOf(op.typeId);
        if (!t) return { ok: false, diagnostics: [{ code: "model.unknown-type", severity: "error", message: `Unknown element type "${op.typeId}"`, source: "core" }] };
        if (t.abstract) return { ok: false, diagnostics: [{ code: "model.abstract-type", severity: "error", message: `Type "${op.typeId}" is abstract`, source: "core" }] };
        this.elements.set(op.id, { id: op.id, typeId: op.typeId, name: op.name, properties: new Map() });
        return { ok: true, diagnostics: [] };
      }
      case "removeElement": {
        if (!this.elements.has(op.id)) return { ok: false, diagnostics: [{ code: "model.unknown-element", severity: "error", message: `Unknown element "${op.id}"`, source: "core" }] };
        // Cascading removal of attached relationships keeps integrity trivially intact.
        const attached = [...(this.outEdges.get(op.id) ?? []), ...(this.inEdges.get(op.id) ?? [])];
        for (const r of attached) this.rels.delete(r.id);
        this.elements.delete(op.id);
        this.reindex();
        return { ok: true, diagnostics: [] };
      }
      case "renameElement": {
        const e = this.elements.get(op.id);
        if (!e) return { ok: false, diagnostics: [{ code: "model.unknown-element", severity: "error", message: `Unknown element "${op.id}"`, source: "core" }] };
        e.name = op.name;
        return { ok: true, diagnostics: [] };
      }
      case "setProperty": {
        const e = this.elements.get(op.elementId);
        if (!e) return { ok: false, diagnostics: [{ code: "model.unknown-element", severity: "error", message: `Unknown element "${op.elementId}"`, source: "core" }] };
        if (op.value === undefined) e.properties.delete(op.propertyId);
        else e.properties.set(op.propertyId, op.value);
        return { ok: true, diagnostics: [] };
      }
      case "connect": {
        if (this.rels.has(op.id) || this.elements.has(op.id) || ModelSession.protoGuard(op.id)) {
          return { ok: false, diagnostics: [{ code: "model.duplicate-id", severity: "error", message: `Id "${op.id}" already in use`, source: "core" }] };
        }
        const rt = this.meta.relOf(op.typeId);
        const s = this.elements.get(op.source);
        const t = this.elements.get(op.target);
        if (!rt) return { ok: false, diagnostics: [{ code: "model.unknown-rel-type", severity: "error", message: `Unknown relationship type "${op.typeId}"`, source: "core" }] };
        if (!s || !t) return { ok: false, diagnostics: [{ code: "model.unknown-element", severity: "error", message: "connect references a missing element", source: "core" }] };
        const si = this.meta.typeOf(s.typeId);
        const ti = this.meta.typeOf(t.typeId);
        if (!si || !ti || !this.meta.allows(si.idx, rt.idx, ti.idx)) {
          return { ok: false, diagnostics: [{ code: "model.disallowed-relationship", severity: "error", message: `"${op.typeId}" from "${s.typeId}" to "${t.typeId}" is not allowed`, source: "core" }] };
        }
        const rel: MutRel = { id: op.id, typeId: op.typeId, source: op.source, target: op.target, properties: new Map(Object.entries(op.properties ?? {})) };
        this.rels.set(op.id, rel);
        const o = this.outEdges.get(op.source);
        if (o) o.push(rel);
        else this.outEdges.set(op.source, [rel]);
        const i = this.inEdges.get(op.target);
        if (i) i.push(rel);
        else this.inEdges.set(op.target, [rel]);
        return { ok: true, diagnostics: [] };
      }
      case "disconnect": {
        if (!this.rels.has(op.id)) return { ok: false, diagnostics: [{ code: "model.unknown-relationship", severity: "error", message: `Unknown relationship "${op.id}"`, source: "core" }] };
        this.rels.delete(op.id);
        this.reindex();
        return { ok: true, diagnostics: [] };
      }
    }
  }

  private buildInverse(op: ModelOp, before: { elements: Map<string, MutElement>; rels: Map<string, MutRel> }): ModelOp {
    switch (op.type) {
      case "addElement": return { type: "removeElement", id: op.id };
      case "removeElement": {
        const e = before.elements.get(op.id)!;
        const ops: ModelOp[] = [{ type: "addElement", id: e.id, typeId: e.typeId, name: e.name }];
        for (const [pid, v] of e.properties) ops.push({ type: "setProperty", elementId: e.id, propertyId: pid, value: v });
        for (const r of before.rels.values())
          if (r.source === op.id || r.target === op.id)
            ops.push({ type: "connect", id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: Object.fromEntries(r.properties) });
        return ops.length === 1 ? ops[0]! : { type: "batch", ops };
      }
      case "renameElement": return { type: "renameElement", id: op.id, name: before.elements.get(op.id)!.name };
      case "setProperty": {
        const had = before.elements.get(op.elementId)!.properties.get(op.propertyId);
        // value === undefined in a setProperty deletes the entry; the inverse restores or removes accordingly.
        return { type: "setProperty", elementId: op.elementId, propertyId: op.propertyId, value: had };
      }
      case "connect": return { type: "disconnect", id: op.id };
      case "disconnect": {
        const r = before.rels.get(op.id)!;
        return { type: "connect", id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: Object.fromEntries(r.properties) };
      }
      case "batch": {
        // Walk children forward against a simulated copy of the pre-state,
        // collecting each child's inverse; the batch inverse is that list reversed.
        const state = {
          elements: new Map([...before.elements].map(([id, e]) => [id, { ...e, properties: new Map(e.properties) }] as const)),
          rels: new Map([...before.rels].map(([id, r]) => [id, { ...r, properties: new Map(r.properties) }] as const)),
        };
        const invs: ModelOp[] = [];
        for (const child of op.ops) {
          const inv = inverseOfChild(child, state);
          if (inv) invs.unshift(inv);
          simulateApply(child, state);
        }
        return invs.length === 1 ? invs[0]! : { type: "batch", ops: invs };
      }
    }
  }

  private diff(before: { elements: Map<string, MutElement>; rels: Map<string, MutRel> }): ChangeSet {
    const cs = emptyChangeSet();
    for (const id of before.elements.keys()) if (!this.elements.has(id)) cs.removedElements.push(id);
    for (const id of this.elements.keys()) if (!before.elements.has(id)) cs.addedElements.push(id);
    for (const [id, e] of this.elements) {
      const prev = before.elements.get(id);
      if (!prev) continue;
      if (prev.name !== e.name) cs.renamedElements.push(id);
      for (const [pid, v] of e.properties) if (prev.properties.get(pid) !== v) cs.propertyChanged.push({ elementId: id, propertyId: pid });
    }
    for (const id of before.rels.keys()) if (!this.rels.has(id)) cs.removedRelationships.push(id);
    for (const id of this.rels.keys()) if (!before.rels.has(id)) cs.addedRelationships.push(id);
    return cs;
  }
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Inverse of one op against a simulated pre-state. */
function inverseOfChild(op: ModelOp, state: { elements: Map<string, MutElement>; rels: Map<string, MutRel> }): ModelOp | undefined {
  if (op.type === "batch") {
    // Undo children in reverse against a simulated copy of the pre-batch state.
    const sim = {
      elements: new Map([...state.elements].map(([id, e]) => [id, { ...e, properties: new Map(e.properties) }] as const)),
      rels: new Map([...state.rels].map(([id, r]) => [id, { ...r, properties: new Map(r.properties) }] as const)),
    };
    const invs: ModelOp[] = [];
    for (const child of op.ops) {
      const inv = inverseOfChild(child, sim);
      if (inv) invs.unshift(inv);
      simulateApply(child, sim);
    }
    return invs.length === 1 ? invs[0]! : { type: "batch", ops: invs };
  }
  switch (op.type) {
    case "addElement": return { type: "removeElement", id: op.id };
    case "removeElement": {
      const e = state.elements.get(op.id);
      if (!e) return undefined;
      const ops: ModelOp[] = [{ type: "addElement", id: e.id, typeId: e.typeId, name: e.name }];
      for (const [pid, v] of e.properties) ops.push({ type: "setProperty", elementId: e.id, propertyId: pid, value: v });
      for (const r of state.rels.values())
        if (r.source === op.id || r.target === op.id)
          ops.push({ type: "connect", id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: Object.fromEntries(r.properties) });
      return ops.length === 1 ? ops[0]! : { type: "batch", ops };
    }
    case "renameElement": {
      const e = state.elements.get(op.id);
      return e ? { type: "renameElement", id: op.id, name: e.name } : undefined;
    }
    case "setProperty": {
      const e = state.elements.get(op.elementId);
      if (!e) return undefined;
      return { type: "setProperty", elementId: op.elementId, propertyId: op.propertyId, value: e.properties.get(op.propertyId) };
    }
    case "connect": return { type: "disconnect", id: op.id };
    case "disconnect": {
      const r = state.rels.get(op.id);
      if (!r) return undefined;
      return { type: "connect", id: r.id, typeId: r.typeId, source: r.source, target: r.target, properties: Object.fromEntries(r.properties) };
    }
  }
}

/** Apply an op to a simulated state (for building batch inverses). */
function simulateApply(op: ModelOp, state: { elements: Map<string, MutElement>; rels: Map<string, MutRel> }): void {
  if (op.type === "batch") {
    for (const c of op.ops) simulateApply(c, state);
    return;
  }
  switch (op.type) {
    case "addElement": state.elements.set(op.id, { id: op.id, typeId: op.typeId, name: op.name, properties: new Map() }); break;
    case "removeElement": {
      state.elements.delete(op.id);
      for (const [rid, r] of state.rels) if (r.source === op.id || r.target === op.id) state.rels.delete(rid);
      break;
    }
    case "renameElement": { const e = state.elements.get(op.id); if (e) e.name = op.name; break; }
    case "setProperty": {
      const e = state.elements.get(op.elementId);
      if (e) { if (op.value === undefined) e.properties.delete(op.propertyId); else e.properties.set(op.propertyId, op.value); }
      break;
    }
    case "connect": state.rels.set(op.id, { id: op.id, typeId: op.typeId, source: op.source, target: op.target, properties: new Map(Object.entries(op.properties ?? {})) }); break;
    case "disconnect": state.rels.delete(op.id); break;
  }
}
