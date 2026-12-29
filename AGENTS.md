# AGENTS.md — Lazhar

Lazhar is an **agnostic modeling editor** (SolidJS + Vite PWA in `apps/editor`) plus an
**MCP server** (`apps/mcp`) so an LLM and a human can co-design the same model.
Projects are plain `.lazhar.json` files; metamodels, storage backends, canvases, sync
and exporters are **plugins** (`plugins/*/manifest.json`) — nothing domain-specific is
hardcoded in the host. See `README.md` (architecture), `docs/CO-DESIGN.md` (MCP deep
dive), `SPEC.md` (hand-off format).

```
apps/editor   PWA: breadcrumb (input → output · project ▸ model ▸ view), PixiJS canvas, workflows, OPFS autosave
apps/mcp      stdio MCP server + optional WebSocket live bridge (localhost)
packages/     core (metamodel compile, model store, validation) · plugin-api · runtime ·
              workflow (typed DAG) · store (.lazhar.json, OPFS/local/HTTP) · sync (bridge protocol) · spec · ui
plugins/      first-party plugin manifests (essential-lite, sysml-lite, network-lite, layout, …)
projects/     sample .lazhar.json workspace (default --dir of the MCP server)
```

## Working on this repo

```sh
bun run dev          # editor on http://localhost:5173 (predev re-copies plugins/* into public/plugins)
bun run mcp          # MCP server over stdio
bun run mcp:ws       # stdio + live bridge on ws://127.0.0.1:9977
bun run check        # typecheck + oxlint + tests + knip
bun run build        # PWA build (prebuild re-copies plugins — restart `bun run dev` afterwards,
                     # the running dev server does not pick up a re-created public/plugins)
```

Conventions: TypeScript strict, `bun test` for tests, prettier formatting, knip-clean
(no unused exports). Element/relationship ids are caller-supplied strings.

## MCP integration

`apps/mcp` exposes the kernel (`@repo/core`) as MCP tools over **stdio**. Start it with:

```sh
bun run mcp -- --ws 9977 --dir "$PWD/projects" --project "$PWD/projects/lazhar-itself.lazhar.json"
```

| Flag                 | Default                 | Meaning                                                   |
| -------------------- | ----------------------- | --------------------------------------------------------- |
| `--dir`              | `<repo>/projects`       | workspace folder for `.lazhar.json` files                 |
| `--plugins`          | `<repo>/plugins`        | plugin folder to load metamodels from                     |
| `--ws <port>`        | off                     | also host the live WebSocket bridge on `127.0.0.1:<port>` |
| `--project <file>`   | —                       | open this project at startup                              |
| `--app-url <origin>` | `http://localhost:5173` | editor origin returned by `bridge_connect`                |

Wire any MCP client to it, e.g.:

```json
{
  "mcpServers": {
    "lazhar": {
      "command": "bun",
      "args": [
        "run",
        "--cwd",
        "/abs/path/to/lazhar/apps/mcp",
        "start",
        "--",
        "--ws",
        "9977",
        "--dir",
        "/abs/path/to/lazhar/projects"
      ]
    }
  }
}
```

In Vibe: `vibe mcp add lazhar --transport stdio --command bun --arg run --arg --cwd --arg /abs/path/to/lazhar/apps/mcp --arg start --arg -- --arg --ws --arg 9977` (or the equivalent `[[mcp_servers]]` entry in `~/.vibe/config.toml`).

### Tools (see `apps/mcp/src/tools.ts`)

`projects_list` / `project_open` / `project_create` / `project_status` ·
`metamodels_list` / `metamodel_describe` (full type/relation/property reference — call this **before** modeling) ·
`models_list` / `model_create` / `model_delete` / `model_get` (doc + diagnostics + rendered spec) ·
`model_apply` (transactional op batch: `addElement`, `connect`, `setProperty`, `renameElement`, `removeElement`, `disconnect`, `batch`) ·
`model_replace` (whole-model swap — best for generated designs) ·
`model_validate` / `model_query` / `model_neighbors` / `spec_render` ·
`bridge_status` / `bridge_connect` (returns the editor `appUrl` with `?bridge=ws://…` to open in a browser).

### Two sync channels (same kernel, same validation on both sides)

1. **Files** — `.lazhar.json` is the interchange format (works on static hosting too): export/import in the editor's Export/Open menus; `project_open` on the MCP side.
2. **Live bridge** — local dev: `bun run mcp:ws` + `bun run dev`; the editor connects when the user picks the MCP source in the Input breadcrumb (`?bridge=…` to force-connect on load, `?bridge=off` to disable), shows a **ws chip in the breadcrumb** (visible only while a websocket is open), and clicking it opens the live feed. The server pushes a snapshot to each editor on connect; edits while MCP is selected as **Project output** are pushed to the bridge and persisted to the project file, and every MCP `model_apply`/`model_replace` appears on the canvas in real time. Projects with any other output keep their Input breadcrumb unchanged and are not broadcast. Sync is **last-writer-wins on whole-model snapshots** (`packages/sync`, protocol v1) — element ids are caller-supplied, so snapshot replace is idempotent.

## Co-working with an LLM (recommended flow)

Typical agent loop against the open project:

```
metamodel_describe("<key>")   # learn the language first (types, categories, layer rules)
→ model_create / model_get    # or open an existing model
→ model_replace(whole doc)    # initial generated design, or
→ model_apply([ops…])         # targeted refinements (batch ops, transactional)
→ model_validate              # must be error-free
→ spec_render                 # hand-off Markdown
```

Then let the human (or the agent) tidy the diagram: the editor's **Settings ▸ layout**
(Ctrl+Shift+L) offers **Layered** and **Force-directed** algorithms from the
`lazhar.layout` plugin; the same step exists as workflow `auto-layout` for MCP/automation.

Rules of engagement when a human is editing the same canvas live:

- Pull before you push: `model_get` (or watch the live feed) — last-writer-wins means a
  stale full-document `model_replace` can clobber the human's last edit. Prefer small
  `model_apply` batches for refinements.
- Respect the metamodel's relationship layer rules (`metamodel_describe`): disallowed
  `connect` ops are rejected by validation (`model.disallowed-relationship`) and silently
  dropped on replay — always check `model_validate` after edits.
- Give every element a stable, meaningful id and a `name`; set `doc`/`text` properties —
  they feed the inspector and the SPEC.md hand-off.
- The human manages projects/models/views from the breadcrumb dropdowns; the agent from
  MCP tools. Both converge on the same `.lazhar.json`.
- After structural changes, re-run `model_validate`; after layout, the human can hit
  Ctrl+Shift+L (force-directed) in the editor.

## Verifying changes

`bun run check` must pass (typecheck, oxlint, 116+ tests, knip). For editor UI changes,
`bun run dev` and exercise the flow in the browser; for MCP changes, `bun test apps/mcp`
covers the server/bridge, and `docs/CO-DESIGN.md` documents the protocol.
