# Plugin manifest reference

Every plugin is a folder with a `manifest.json`. Schema:
`packages/plugin-api/src/manifest.ts` (`ManifestSchema`, Zod, validated at
load). Unknown `contributes` keys are tolerated with a
`plugin.unknown-contribution` warning so newer plugins degrade on older hosts.

## Top-level fields

| Field          | Type                          | Required | Notes                                                                        |
| -------------- | ----------------------------- | -------- | ---------------------------------------------------------------------------- |
| `id`           | string                        | yes      | reverse-DNS, `^[a-z0-9]+(\.[a-z0-9-]+)+$` (e.g. `acme.markdown-spec`)        |
| `name`         | string                        | yes      | human-readable                                                               |
| `version`      | string                        | yes      | semver, checked by the runtime                                               |
| `apiVersion`   | int ≥ 1                       | yes      | host API major; supported: `1`                                               |
| `description`  | string                        | no       | default `""`                                                                 |
| `main`         | path                          | no       | module exporting handlers; absent = declarative plugin. Must start with `./` |
| `dependencies` | record<pluginId, semverRange> | no       | default `{}`                                                                 |
| `capabilities` | object                        | no       | **requested** capabilities, brokered by the host (see below)                 |
| `contributes`  | object                        | no       | contribution points (below)                                                  |

## Capabilities

| Capability  | Meaning                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `net.fetch` | `{ allow: string[] }` — host-brokered fetch restricted to these hosts. Only meaningful with `main` (code); requesting it on a declarative plugin is an error |
| `storage`   | host-brokered storage access                                                                                                                                 |

## Contribution points

All arrays default to `[]`. Local `id`s match `^[a-z][a-z0-9-]*$` and must be
unique per point. Paths must start with `./` (relative to the plugin root).

### `metamodels` — input: language definitions

| Field  | Type    | Notes                                                      |
| ------ | ------- | ---------------------------------------------------------- |
| `id`   | LocalId |                                                            |
| `file` | Path    | metamodel JSON document; parsed + compiled at install time |

### `constraints` — processing: validation rules

Union of:

- declarative: `{ id, name, description, doc: ConstraintDoc }`
- code (trusted tier only): `{ id, name, description, code: true, appliesTo: string[] }`

### `notations`

`{ id, metamodel, icons?: Path, styles?: Path }` — `metamodel` is a metamodel doc id.

### `viewpoints`

`{ id, name, description, metamodel, elementTypes?, relationshipTypes?, layout? }` —
`undefined` element/relationship lists mean "all"; `layout` is a qualified layout id.

### `layouts` — processing: layout algorithms

`{ id, name, description }` + handler `layout(graph, options, ctx)` in `main`.

### `importers` — input: file → model

`{ id, name, description, accepts: MediaType[], metamodels?: string[] }` +
handler `import({ file, metamodel, options? }, ctx)` → `{ model, views?, diagnostics }`.

### `exporters` — output: model → files

| Field                       | Type                         | Notes                                                                        |
| --------------------------- | ---------------------------- | ---------------------------------------------------------------------------- |
| `id`, `name`, `description` |                              |                                                                              |
| `produces`                  | MediaType[]                  | min 1                                                                        |
| `metamodels`                | string[]?                    | restrict to these metamodels                                                 |
| `requires`                  | string[]                     | other contributions needed, e.g. `["canvas:pixi"]`                           |
| `kind`                      | `"canvas-image" \| "custom"` | default `custom`; `"canvas-image"` is host-native (drives the active canvas) |
| `file`                      | Path?                        | module for custom kinds                                                      |

Handler: `export({ model, views, metamodel, options? }, ctx)` → `{ files, diagnostics? }`.

### `steps` — processing: workflow bricks

| Field                       | Type                   | Notes                                                                 |
| --------------------------- | ---------------------- | --------------------------------------------------------------------- |
| `id`, `name`, `description` |                        |                                                                       |
| `inputs` / `outputs`        | record<port, PortDecl> | `PortDecl = { type: PortType, optional?, description?, jsonSchema? }` |
| `pure`                      | boolean                | default `true`; `false` = never cached                                |
| `version`                   | string                 | default `"1"`; bump to invalidate cache                               |

`PortType` = `model | metamodel | views | file | files | diagnostics | json | string | number | boolean`.
Handler: `run(inputs, ctx)` → outputs record.

### `workflows`

`{ id, name, description, file: Path }` — a workflow DAG document.

### `storage` — input/output: project persistence

| Field                       | Type                                      | Notes                                                    |
| --------------------------- | ----------------------------------------- | -------------------------------------------------------- |
| `id`, `name`, `description` |                                           |                                                          |
| `kind`                      | `"opfs" \| "local" \| "http" \| "custom"` | default `custom`; native kinds are host-implemented      |
| `baseUrl`                   | string?                                   | for `kind: "http"`; REST base, `{baseUrl}/projects/{id}` |
| `file`                      | Path?                                     | custom kinds: module exporting `createBackend(ctx)`      |

### `canvases` — output: diagram editor views

| Field                       | Type                 | Notes                                                           |
| --------------------------- | -------------------- | --------------------------------------------------------------- |
| `id`, `name`, `description` |                      |                                                                 |
| `kind`                      | `"pixi" \| "custom"` | default `custom`; `"pixi"` is host-native                       |
| `file`                      | Path?                | custom kinds: module exporting `createCanvas(container, state)` |

### `editors` — output: non-canvas model editor views

| Field                       | Type                 | Notes                                                                  |
| --------------------------- | -------------------- | ---------------------------------------------------------------------- |
| `id`, `name`, `description` |                      |                                                                        |
| `kind`                      | `"json" \| "custom"` | default `json`; `"json"` is host-native (syntax-highlighted JSON view) |
| `file`                      | Path?                | reserved for custom editor modules (`createEditor`)                    |

### `sync` — input/output: live external model sources

| Field                       | Type                   | Notes                                           |
| --------------------------- | ---------------------- | ----------------------------------------------- |
| `id`, `name`, `description` |                        |                                                 |
| `kind`                      | `"mcp-ws" \| "custom"` | default `"mcp-ws"`; host runs the bridge client |
| `url`                       | string?                | default endpoint, e.g. `ws://127.0.0.1:9977`    |
| `file`                      | Path?                  | custom kinds                                    |

## Handler modules

`main` (and per-contribution `file`) modules export plain objects keyed by the
manifest's local ids:

| Export        | Shape                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------ |
| `importers`   | `Record<id, { import(input, ctx) }>`                                                       |
| `exporters`   | `Record<id, { export(input, ctx) }>`                                                       |
| `layouts`     | `Record<id, { layout(graph, options, ctx) }>`                                              |
| `steps`       | `Record<id, { run(inputs, ctx) }>`                                                         |
| `constraints` | `Record<id, CodeConstraintHandler>` (trusted only: `affected`, `check`, optional `before`) |

All port values are structured-cloneable. The host validates both sides of
each handler (manifest declaration ↔ module export).

## Analysis diagnostics

`analyzeManifest` (`packages/plugin-api/src/analyze.ts`) emits:
`plugin.unsupported-api`, `plugin.unknown-contribution`,
`plugin.duplicate-id`, `plugin.missing-main`, `plugin.unused-main`,
`plugin.capability-without-code`, `plugin.unknown-metamodel`. The required
tier is `trusted` if code constraints exist, else `sandboxed` if `main` is
present, else `declarative`.
