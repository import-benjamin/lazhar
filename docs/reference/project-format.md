# Project file format — `.lazhar.json` v1

A Lazhar project is a single plain JSON document. It is the unit of
load/save/export, the interchange format between the editor and the MCP
server, and the sync channel on static hosting. Schema:
`packages/store/src/project.ts` (`ProjectDocSchema`, Zod).

## Top level

| Field                     | Type           | Notes                            |
| ------------------------- | -------------- | -------------------------------- |
| `formatVersion`           | `1` (literal)  | format version                   |
| `id`                      | string         | e.g. `p-<base36 time>-<counter>` |
| `name`                    | string         |                                  |
| `createdAt` / `updatedAt` | string         | ISO 8601 timestamps              |
| `activeModelId`           | string \| null | last selected model              |
| `models`                  | ModelEntry[]   | one or more models               |

## Model entry

| Field            | Type                                                      | Notes                                                                           |
| ---------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `id`             | string                                                    | caller-supplied, unique in the project                                          |
| `name`           | string                                                    |                                                                                 |
| `metamodelId`    | string                                                    | metamodel **doc id** the model conforms to, e.g. `lazhar.sysml-lite/sysml-lite` |
| `metamodelLabel` | string                                                    | display fallback when that metamodel plugin is not installed                    |
| `model`          | ModelDoc                                                  | semantic model (below)                                                          |
| `view`           | `{ positions: Record<id, {x,y}>, viewport: {x,y,scale} }` | canvas geometry — separate from the semantic model                              |

## ModelDoc

| Field           | Type           | Notes                                        |
| --------------- | -------------- | -------------------------------------------- |
| `metamodelId`   | string         | duplicated from the entry for standalone use |
| `elements`      | Element[]      |                                              |
| `relationships` | Relationship[] |                                              |

### Element

| Field        | Type                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------- |
| `id`         | string, min 1                                                                                |
| `typeId`     | string — an element type of the metamodel                                                    |
| `name`       | string                                                                                       |
| `properties` | record<string, unknown> — typed by the metamodel's property definitions (e.g. `doc`, `text`) |

### Relationship

| Field               | Type                                          |
| ------------------- | --------------------------------------------- |
| `id`                | string, min 1                                 |
| `typeId`            | string — a relationship type of the metamodel |
| `source` / `target` | string — element ids                          |
| `properties`        | record<string, unknown>                       |

## Notes

- Canonical form: stable, sorted key ordering — the files are meant to be
  diffed in git.
- `__proto__` keys are rejected by the kernel; ids are caller-supplied (no
  global counters).
- Validation (allowed relationship types, cardinality, required properties)
  happens against the metamodel in `@repo/core`, not in the file format —
  a file can be loaded in `diagnose` mode even if imperfect.
- Example: [`projects/playable.lazhar.json`](../../projects/playable.lazhar.json).
