# How to export a model

Results leave the app through **exporter plugins** and the MCP tools. Four
destinations are bundled.

## As a picture (canvas image)

Requires an active canvas plugin — the `canvas-image-export` plugin declares
`requires: ["canvas:pixi"]`, `kind: "canvas-image"`.

1. Open the model in the **Canvas** view.
2. Click the **img** button in the canvas toolbar (bottom-right), or use the
   canvas context menu → export.
3. Choose format (WebP/PNG), scale, crop-to-content, transparency; the image
   downloads.

## As JSON

The `json-io` plugin provides:

- **Export ▸ JSON model** — the active model document (`metamodelId`,
  `elements`, `relationships`) as a `.json` file.
- **Export ▸ JSON metamodel** — the active metamodel snapshot as `.json`.
- Workflow steps `json-io/model-to-json`, `json-io/json-to-model`,
  `json-io/json-parse`, `json-io/json-stringify` for automation pipelines.

## As a project (`.lazhar.json`)

**Export project** downloads the whole project — all models, view state, ids,
timestamps. This is the interchange format for static hosting and for the MCP
server (`project_open <file>`). Re-open it later with **Open local file…**.

## Through the MCP bridge

With the MCP server running (`bun run mcp`), an LLM reads and writes the same
model with tools — no file export needed:

- `model_get` — document + diagnostics + rendered spec
- `model_replace` / `model_apply` — write (validated, persisted to the
  project file by the server; live-pushed to the editor if the bridge is up)
- `spec_render` — Markdown hand-off

See the [MCP tools reference](../reference/mcp-tools.md) and
[CO-DESIGN.md](../../CO-DESIGN.md).
