# Design notes (kernel deep dive)

These are the design-level notes behind the kernel — the "why" behind
`packages/core`, `packages/workflow`, `packages/store`. For the user-facing
architecture see [Architecture overview](architecture.md); for the plugin
contracts see [The plugin system](plugin-system.md) and the
[manifest reference](../reference/plugin-manifest.md).

## Kernel pipeline (`core`)

`parse (Zod) → lint → compile → use`. Zod is used only at trust boundaries;
internal logic uses plain functions returning `Diagnostic[]`.

### Metamodel document (v2)

- Categories, element types (abstract allowed), relationship types (symmetric,
  category), specializations (multiple parents, acyclic), triple rules with
  optional cardinality.
- Typed properties: `string | number | boolean | enum | ref | list`, with
  constraints, `required` and `default`.
- Triple rules are the **single source of truth** for allowed relationships.
  The old `allowedOutgoing/Incoming` arrays are derived.
- Notation (icons) lives outside the metamodel, in notation plugins.

### Compilation

- Specializations resolved once; rules expanded over descendants; the closest
  ancestor's rule wins, independent of document order.
- Symmetric relationships allowed in both directions, one shared cardinality.
- O(1) `isA` and `allows`; `targetsFor`/`sourcesFor` exclude abstract types for
  palettes.
- A plain-data `MetamodelSnapshot` crosses worker boundaries;
  `buildQueries` rebuilds the query layer on the UI side (differential test
  guards drift).

### Model store

- Normalized maps with in/out edge indexes; mutable inside, plain data at the
  edges.
- All edits are serializable **ops** (`addElement`, `removeElement`,
  `renameElement`, `setProperty`, `connect`, `disconnect`, `batch`). Each
  successful apply returns an exact **inverse** op and a `ChangeSet`.
- Batches are transactional with rollback on any failure; one notification per
  apply.
- Vetting order: integrity (always), then conformance (`reject` mode), then
  plugin interceptors. `diagnose` mode loads imperfect models and leaves
  conformance to the validator.
- Canonical sorted `toDocument()` for git-friendly output; `fromDocument()`
  reports all integrity failures.
- Caller-supplied ids (no global counters); `__proto__` keys rejected.

### Constraints and validation

- Declarative constraints: `requiredProperty`, `cardinality`, `uniqueProperty`.
  Code constraints are trusted-tier only.
- Each constraint declares `affected(changes, store)`, a **superset** of the
  subjects whose results may have changed; a throwing `affected` degrades to a
  full recheck.
- Diagnostics stored per `(constraint, subject)` slot; `ModelSession` applies
  an op, updates diagnostics, then notifies — in that order.
- A test helper verifies incremental validation equals full validation.

### Views

Layout and style live in **views**, separate from the semantic model. One
element can appear in several diagrams; moving a box doesn't touch the model
file. `pruneView` and `lintView` handle references.

## Workflow engine (`workflow`)

- A workflow is a typed DAG: inputs, steps (`use` a qualified id such as
  `plugin/steps/id`), outputs. References are tagged: `{ref}`, `{input}`,
  `{value}`.
- **Compile-time checks:** unknown steps/ports, type mismatches, missing required
  inputs, cycles, unused pure steps.
- **Execution:** dependency-driven parallelism with a concurrency cap,
  cancellation, optional fail-fast, per-step timeouts and progress events.
- **Caching:** pure steps keyed by `hash(qid, version, input content hashes)`;
  identical in-flight calls deduplicated. A pure step must depend only on its
  declared inputs.
- **Built-ins:** `core/steps/metamodel-of`, `validate`, `assert-no-errors`.
  `ok` means the engine completed, not that the model is clean — use the gate
  step to make errors fatal.

## Hand-off pack (planned SysML use case)

A `sysml-lite` plugin (SysML-inspired, no compliance claim) covers
requirements, structure (block, part, port, interface, connection), allocation,
then behavior. The hand-off pack is generated deterministically from the model
graph:

```
SPEC.md · requirements.md · components/*.md · interfaces/* · behavior/*
traceability.csv · tasks.md · diagrams/*.svg (+ alt text) · model.json · AGENTS.md
```

Gaps stay visible as "open issues" taken from diagnostics.

### Known kernel gaps for SysML

| Gap                                   | Planned fix                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| No ownership tree                     | `containment` relationship flag with single owner, no cycles, cascading delete |
| No definition/usage split             | Containment plus a `typedBy` relationship with effective-property lookup       |
| No relationship-to-relationship links | Reify connections as elements for now                                          |
| No quantity/unit type                 | Add `quantity` to `PropertyType`                                               |
| No ordering of children               | `order` on containment relationships                                           |

## Project format

A project is a single `.lazhar.json` document — see the
[project format reference](../reference/project-format.md) for the exact
schema. Historically planned as a folder (`project.json`, `models/`, `views/`,
`workflows/`, `inputs/`, `outputs/`); the single-file v1 format won.

## Quality strategy

- Property tests (fast-check) for: apply-then-inverse restores the document;
  rollback leaves no trace; document round trip; incremental validation equals
  full validation.
- Differential test of kernel versus snapshot queries.
- Cloneability tests for everything crossing a boundary.
- Test runner is `bun test`; Bun is also the package manager and script
  runner, Vite bundles the PWA.
- Planned: tests for `runtime` and `workflow` using fakes, mutation testing on
  constraints/validation, benchmark on a generated 20k-element model.

## Performance stance

No WASM up front. In order: compiled metamodel + indexed store → incremental
validation → kernel in a worker → Zod only at boundaries. Consider WASM later
for measured hot spots; keeping kernel inputs/outputs structured-cloneable
keeps that option open.

## Known open items

- [ ] Handler output validation in the runtime.
- [ ] `metamodel.symmetric-cardinality` lint rule (the `ambiguous-triple` rule
      exists in `expand.ts`).
- [ ] Cross-document history (model and view edits in one undo entry) — the
      main design constraint on `store`.
