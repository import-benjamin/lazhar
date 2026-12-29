# Co-designing with an LLM (MCP)

Lazhar is built for human + LLM co-design: you sketch in the editor, an agent
produces or refines the design through MCP tools, and both see each other's
changes. There are **two sync channels**; both use the same kernel
(`@repo/core`), so validation and the generated Markdown spec are identical
whoever made the edit.

```
┌──────────────┐   stdio (MCP)    ┌──────────────────┐   WebSocket (local)   ┌──────────────┐
│  LLM client  │ ◄──────────────► │  apps/mcp server │ ◄────────────────────►│ apps/editor  │
│ (Vibe, etc.) │  tools/call      │  + Workspace     │   model-sync frames   │  (PWA)       │
└──────────────┘                  │  + Bridge (opt.) │                        └──────────────┘
                                  └────────┬─────────┘
                                           │ writes
                                  projects/*.lazhar.json  ◄── file channel (also: export/import in the UI)
```

## Sync, canvas, exporter plugins

Same pattern for the rest of the app's surface: `plugins/mcp-sync` declares
`contributes.sync` (`kind: "mcp-ws"`, default `url`) and the host runs the
bridge client against it; `plugins/pixi-canvas` declares
`contributes.canvases` (`kind: "pixi"`, host-native factory);
`plugins/canvas-image-export` declares `contributes.exporters` with
`requires: ["canvas:pixi"]` and `kind: "canvas-image"` (the export dialog).
Custom kinds load a module file from the plugin (`createCanvas`,
`createBackend`, …). All are known to plugin-api (`KNOWN_CONTRIBUTIONS`).

## Storage plugins

Storage is a plugin contribution (`contributes.storage` in plugin-api, listed
in `KNOWN_CONTRIBUTIONS`). First-party backends ship as plugin manifests in
`plugins/storage-opfs`, `plugins/storage-local`, `plugins/storage-http`:
native kinds (`opfs`, `local`, `http`) are implemented host-side in
`@repo/store` (`backends.ts`); a `custom` kind loads the plugin's module file
(`createBackend()`). HTTP/S3 endpoints speak `GET/PUT/DELETE {baseUrl}/projects/{id}`;
override the URL with `?storage-base=https://…`. The welcome screen's storage
selector lists whatever the loaded plugins declare.

## Channel 1 — files (works everywhere, including GitHub Pages)

`.lazhar.json` project files are the interchange format.

1. In the editor: **Export project** (or work in a local dev checkout).
2. Point the MCP server at the file: `project_open` with its path — or run the
   server with `--dir <folder>` and use `projects_list` / `project_open`.
3. The LLM edits via `model_apply` / `model_replace`; every mutation is
   validated and the file is saved.
4. In the editor: **Open project** to reload, or — during local dev — the live
   bridge (below) keeps both sides in sync automatically.

## Channel 2 — live bridge (local development)

Start the MCP server with a WebSocket listener (localhost only):

```sh
bun run mcp:ws                 # stdio MCP + ws://127.0.0.1:9977
# or: bun run mcp -- --ws 9977 --dir ./projects --project ./projects/demo.lazhar.json
```

Then run the editor (`bun run dev`) and open the bridge from the **first
breadcrumb segment** (Browse source ▸ MCP WebSocket bridge) — it connects to
`ws://127.0.0.1:9977` and a **ws status chip appears in the breadcrumb** (next
to the project segment; it is only visible once a websocket is open).
Force-connect on load with `?bridge=ws://host:port`, disable with `?bridge=off`.

To have the MCP side hand you the exact link, call the **`bridge_connect`**
tool: it returns `appUrl` (the editor origin plus `?bridge=ws://127.0.0.1:<port>`)
and `bridgeUrl`. Open `appUrl` in a browser, then open the same
`.lazhar.json` in the app — the breadcrumb chip turns **live** and clicking it opens the
**live feed** (every frame sent ↑ / received ↓ / applied, with a re-sync
button). The server also pushes a snapshot to every editor the moment it
connects.

From then on: every edit while **MCP is selected as Project output** is pushed
to the bridge (and persisted to the project file by the server), and every
`model_apply` / `model_replace` tool call is pushed into the editor canvas in
real time. Sync is last-writer-wins on whole-model snapshots (`packages/sync`,
protocol v1).

**Inputs and outputs are independent.** Open a project from the local
filesystem, S3, browser storage, or the MCP catalog, then choose **Project
output** in the first breadcrumb segment. A storage output saves the current
project immediately and autosaves later edits there. An MCP output sends the
full project with `project-push`, waits for `project-push-result`, and only then
enables live `model-sync` edits; the input badge continues to show the original
source. To pull instead, request the bridge `catalog` and pick a model
(`request` → `project-sync`). Unknown-project auto-pull is limited to editors
with no project open or with MCP output already selected.

On static hosting (GitHub Pages) there is no bridge — use channel 1.

## MCP tools

| Tool                                                                   | Purpose                                                                                        |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `projects_list` / `project_open` / `project_create` / `project_status` | Workspace and project management                                                               |
| `metamodels_list` / `metamodel_describe`                               | Discover languages; full type/relation/property reference before modeling                      |
| `models_list` / `model_create` / `model_delete`                        | Models inside the open project                                                                 |
| `model_get`                                                            | Document + diagnostics + rendered Markdown spec                                                |
| `model_apply`                                                          | Transactional batch of ops (`addElement`, `connect`, `setProperty`, …)                         |
| `model_replace`                                                        | Replace a whole model document in one call (best for generated designs)                        |
| `model_validate` / `model_query` / `model_neighbors` / `spec_render`   | Inspect                                                                                        |
| `bridge_status`                                                        | Live-bridge clients connected                                                                  |
| `bridge_connect`                                                       | The `appUrl` to open in a browser so the editor connects to the bridge and shows the live feed |

Typical agent flow: `metamodel_describe("network-lite")` → `model_create` →
`model_replace` (whole design) or `model_apply` (refinements) →
`model_validate` → `spec_render`.

## Wiring an MCP client

Any MCP-capable client works; point it at the server over stdio:

```json
{
  "mcpServers": {
    "lazhar": {
      "command": "bun",
      "args": [
        "run",
        "--cwd",
        "/absolute/path/to/lazhar/apps/mcp",
        "start",
        "--",
        "--ws",
        "9977",
        "--dir",
        "/absolute/path/to/lazhar/projects"
      ]
    }
  }
}
```

## Server flags

| Flag                 | Default                 | Meaning                                                   |
| -------------------- | ----------------------- | --------------------------------------------------------- |
| `--dir`              | `<repo>/projects`       | Workspace directory for `.lazhar.json` files              |
| `--plugins`          | `<repo>/plugins`        | Plugin folder to load metamodels from                     |
| `--ws <port>`        | off                     | Also host the live WebSocket bridge on `127.0.0.1:<port>` |
| `--project <file>`   | —                       | Open this project at startup                              |
| `--app-url <origin>` | `http://localhost:5173` | Editor origin used in the `bridge_connect` appUrl         |
