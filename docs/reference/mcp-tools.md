# MCP tools reference

`apps/mcp` exposes the kernel (`@repo/core`) as MCP tools over **stdio**.
Start: `bun run mcp -- [flags]` (see
[Commands, flags and URL parameters](cli-and-url.md)). With `--ws <port>`
the server also hosts the live bridge (see
[sync protocol reference](sync-protocol.md)).

Conventions: element/relationship ids are **caller-supplied strings**; give
every element a stable, meaningful id and a `name`; `model_apply` is
transactional (all ops apply or none); after structural changes run
`model_validate`.

## Project and workspace tools

| Tool             | Arguments               | Returns                                                |
| ---------------- | ----------------------- | ------------------------------------------------------ |
| `projects_list`  | —                       | projects in `--dir` (id, name, updatedAt, model count) |
| `project_open`   | `path` (`.lazhar.json`) | opened project summary                                 |
| `project_create` | `name`, `dir`?          | new empty project file                                 |
| `project_status` | —                       | currently open project: models, active model, counts   |

## Metamodel tools

| Tool                 | Arguments | Returns                                                                                                                             |
| -------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `metamodels_list`    | —         | available metamodels (from `--plugins`)                                                                                             |
| `metamodel_describe` | `key`     | **full reference** of one metamodel: element types, relationship types, properties, category/layer rules. Call this before modeling |

## Model tools

| Tool              | Arguments                   | Returns                                                           |
| ----------------- | --------------------------- | ----------------------------------------------------------------- |
| `models_list`     | `project?`, `metamodel?`    | models in the open project                                        |
| `model_create`    | `name`, `metamodelId`       | new empty model                                                   |
| `model_delete`    | `id`                        | confirmation                                                      |
| `model_get`       | `id`                        | model document + diagnostics + rendered Markdown spec             |
| `model_apply`     | `id`, `ops[]`               | result of the transactional batch                                 |
| `model_replace`   | `id`, `doc`                 | whole-model swap (best for generated designs)                     |
| `model_validate`  | `id`                        | diagnostics; error-free means clean                               |
| `model_query`     | `id`, query                 | matching elements/relationships                                   |
| `model_neighbors` | `id`, `elementId`, `depth?` | local graph neighborhood                                          |
| `spec_render`     | `id`                        | deterministic Markdown hand-off ([SPEC.md](../../SPEC.md) format) |

## Bridge tools

| Tool             | Arguments | Returns                                                                           |
| ---------------- | --------- | --------------------------------------------------------------------------------- |
| `bridge_status`  | —         | connected editor clients                                                          |
| `bridge_connect` | —         | `appUrl` (editor origin + `?bridge=ws://…`) to open in a browser, and `bridgeUrl` |

## `model_apply` operations

| Op              | Fields                                            |
| --------------- | ------------------------------------------------- |
| `addElement`    | `id`, `typeId`, `name`, `properties?`             |
| `renameElement` | `id`, `name`                                      |
| `removeElement` | `id`                                              |
| `setProperty`   | `elementId`, `propertyId`, `value`                |
| `connect`       | `id`, `typeId`, `source`, `target`, `properties?` |
| `disconnect`    | `id`                                              |
| `batch`         | `ops[]` — transactional, rollback on any failure  |

Disallowed relationships (per the metamodel's layer rules) are rejected with
`model.disallowed-relationship` diagnostics — always check `model_validate`
after edits.

## Typical agent flow

```
metamodel_describe("<key>")   → learn the language
model_get / model_create      → read or create
model_replace(doc)            → initial generated design, or
model_apply([ops…])           → targeted refinements
model_validate                → must be error-free
spec_render                   → hand-off Markdown
```
