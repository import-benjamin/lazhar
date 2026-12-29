# Live-bridge protocol v1

One JSON message per WebSocket frame between the editor (browser) and the MCP
bridge (`apps/mcp --ws`, bound to `127.0.0.1`). Zod-validated at the boundary
(`packages/sync/src/index.ts`). **Sync model: last-writer-wins on whole-model
snapshots** — element ids are caller-supplied, so snapshot replace is
idempotent and needs no operational transform. Prefer small batches over
stale full-document replaces when both sides edit.

## Messages

### `hello` — handshake (each side, once after connect)

| Field      | Type                      |
| ---------- | ------------------------- |
| `type`     | `"hello"`                 |
| `protocol` | `1`                       |
| `clientId` | string — stable sender id |
| `role`     | `"editor" \| "mcp"`       |
| `label`    | string?                   |

### `model-sync` — full or partial model state

| Field                   | Type                                                          |
| ----------------------- | ------------------------------------------------------------- |
| `type`                  | `"model-sync"`                                                |
| `origin`                | string — sender `clientId`; receivers ignore their own echoes |
| `projectId` / `modelId` | string \| null — null = none active                           |
| `metamodelKey`          | string — manifest-contribution key, e.g. `"network-lite"`     |
| `doc`                   | ModelDoc \| null                                              |
| `view`                  | `{ positions: Record<id,{x,y}>, viewport: {x,y,scale} }`?     |
| `revision`              | int ≥ 0 — sender-local monotonic counter                      |

### `catalog` — bridge → editor: what the MCP side can open

| Field      | Type                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `type`     | `"catalog"`                                                                                                                     |
| `origin`   | string                                                                                                                          |
| `projects` | array of `{ id, name, updatedAt, models: [{ id, name, metamodelId, metamodelLabel, elements, relationships, metamodelUrl? }] }` |

### `project-sync` — bridge → editor: one full project

| Field     | Type                                                 |
| --------- | ---------------------------------------------------- |
| `type`    | `"project-sync"`                                     |
| `origin`  | string                                               |
| `project` | ProjectDoc (see [project format](project-format.md)) |

### `project-push` — editor → bridge: hand off the current project

| Field     | Type             |
| --------- | ---------------- |
| `type`    | `"project-push"` |
| `origin`  | string           |
| `project` | ProjectDoc       |

The bridge validates the project and its metamodels, preserves the previously
open project, saves the imported project in its workspace, and makes it current.

### `project-push-result` — bridge → editor: handoff acknowledgment

| Field       | Type                    |
| ----------- | ----------------------- |
| `type`      | `"project-push-result"` |
| `origin`    | string                  |
| `projectId` | string                  |
| `ok`        | boolean                 |
| `errors`    | string[]                |

The editor enables MCP output and live model sync only after `ok: true`.

### `request` — editor → bridge

| Field       | Type                                     |
| ----------- | ---------------------------------------- |
| `type`      | `"request"`                              |
| `origin`    | string                                   |
| `kind`      | `"catalog" \| "project"`                 |
| `projectId` | string? — required for `kind: "project"` |

### Liveness

| `type` | Fields                     |
| ------ | -------------------------- |
| `ping` | `{ type: "ping", origin }` |
| `pong` | `{ type: "pong", origin }` |
| `bye`  | `{ type: "bye", origin }`  |

## Flow

1. Both sides send `hello` on socket open.
2. The server pushes a `model-sync` snapshot to each editor on connect.
3. With MCP selected as **Project output**, editor edits → `model-sync` to the
   bridge (server persists the project file); MCP `model_apply`/`model_replace`
   → `model-sync` to the editors.
4. To use a filesystem/S3/browser-storage project with MCP, choose MCP output:
   `project-push` → `project-push-result`; on success the bridge saves the project
   and broadcasts its current `model-sync` and `catalog`.
5. Editor welcome screen **MCP bridge…**: `request { kind: "catalog" }` →
   `catalog`; pick a model → `request { kind: "project", projectId }` →
   `project-sync`. Unknown-project auto-pull is limited to editors with no project
   open or with MCP output already selected.
