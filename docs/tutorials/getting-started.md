# Tutorial: getting started with the editor

In this tutorial you will run Lazhar locally, open a project, and build your
first model on the canvas. By the end you will know the breadcrumb (project ▸
model ▸ view), the canvas tools, and the two editor views.

## 1. Run the editor

```sh
bun install
bun run dev
```

Open http://localhost:5173. The dev server first copies `plugins/*` into
`apps/editor/public/plugins/`, so the plugin catalog is served as static
files — the same mechanism the production build uses on GitHub Pages.

## 2. Open a project

On the welcome screen, choose **Open local file…** and pick
`projects/playable.lazhar.json` from the repo. The breadcrumb at the top left
now reads `source · project ▸ model ▸ view` — the **first segment identifies the
open project's origin** (Local file, S3 endpoint, MCP live, or a browser storage
backend). Its dropdown lists Sources (OPFS, localStorage, HTTP/S3, MCP bridge,
_Add HTTP/S3 endpoint…_) above the projects of the active source. Use the
dropdowns to switch source, project, model, or center view.

## 3. Pick a metamodel and a model

A model is an instance of a metamodel. The breadcrumb's model dropdown lists
the models in the project; each remembers its metamodel (e.g. SysML-lite).
Metamodels are plugin contributions, fetched and compiled lazily the first
time a model needs them.

## 4. Edit on the canvas

With a non-empty model the PixiJS canvas (the `pixi-canvas` plugin) is the
center view:

- **V** move, **C** connect, **E** erase — or use the left rail's palette to
  drag new elements in.
- Drag boxes to move them, drag from a port to connect; scroll to zoom, drag
  empty space to pan. **Ctrl+Shift+L** auto-layouts (the `layout` plugin).
- Select an element to edit its properties in the inspector (right pane);
  problems appear in the diagnostics pane and as canvas highlights.
- **Ctrl+Z / Ctrl+Shift+Z** undo/redo.

## 5. Switch to the JSON editor view

Use the view dropdown in the toolbar (top of the canvas area) and pick
**JSON editor** — the `json-editor` plugin, a syntax-highlighted editable
JSON view of the current model. Change a name, press **Apply**: the parsed
document is committed as a transactional batch of ops. **Revert** restores
the current model.

## 6. Export

From the canvas toolbar: **img** exports the canvas as a WebP/PNG image (the
`canvas-image-export` plugin); the **Export** menu produces JSON (model or
metamodel, `json-io`) or the whole project (`.lazhar.json`).

## What you learned

- The app is a host; metamodels, storage, canvases, editors, exporters and
  sync are all plugins declared in `plugins/*/manifest.json`.
- A project holds models; a model is an instance of a metamodel.
- The same model can be edited as a diagram (canvas plugin) or as JSON
  (editor plugin), and exported as image, JSON, project file, or via MCP.

Next: [Co-designing with an LLM over MCP](co-design-with-mcp.md).
