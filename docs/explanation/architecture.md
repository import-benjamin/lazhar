# Architecture overview

Lazhar is a small **kernel** plus **plugins**. Nothing domain-specific — no
SysML, no cuisine, no exporter — is hardcoded in the host. The host knows how
to load plugins, run them safely, and move data between them; plugins know
everything else.

## The big picture

```
┌─────────────────────────────────────────────────────────────────┐
│  apps/editor (PWA, static hosting)   apps/mcp (stdio MCP server,   │
│                                     runs on the client device)   │
│        ▲  live bridge (ws, local) ──►  + optional ws bridge     │
├─────────────────────────────────────────────────────────────────┤
│  runtime — plugin host: manifests, trust tiers, registries,        │
│            invokers (in-process / worker)                         │
├──────────────┬──────────────────┬───────────────────────────────┤
│  workflow    │  store           │  sync (bridge protocol v1)    │
│  typed DAG   │  .lazhar.json,   │  editor ↔ MCP, zod-validated │
│  of plugin   │  OPFS/local/HTTP │                               │
│  steps       │  backends        │                               │
├──────────────┴──────────────────┴───────────────────────────────┤
│  core — pure kernel: metamodel compile, model store, validation. │
│  No DOM, no I/O.                                                    │
└─────────────────────────────────────────────────────────────────┘
```

Dependency rule: `runtime → plugin-api → core` (types only). `workflow`
depends on `core` and `plugin-api`. The app is the composition root.

## Plugins are bricks

Every capability of the app is a **brick** contributed by a plugin, in one of
three roles:

- **Input** — bring data in: `importers` (files → model), `storage`
  backends (open/save projects from OPFS, local filesystem, HTTP/S3), and
  `sync` endpoints (the WebSocket MCP bridge).
- **Processing** — transform data: `steps` and `workflows` (a workflow is a
  typed DAG of steps with compile-time checks, parallelism and caching),
  `layouts`, `constraints`, metamodel compilation.
- **Output** — take data out: `exporters` (JSON, SPEC.md, canvas image),
  `canvases` and `editors` (views of the model), and the MCP tools
  themselves (push model changes to an LLM).

Brick dependencies are explicit: an exporter declares `requires: ["canvas:pixi"]`;
a workflow declares typed input/output ports per step; a plugin declares
`dependencies` on other plugin ids. The workflow engine schedules the DAG.

## Projects, metamodels, models

- A **project** (`.lazhar.json`) holds one or more **models** plus view
  state. It is the unit of open/save/export.
- A **model** is an instance of a **metamodel**: elements and relationships
  whose types and allowed connections come from the metamodel document.
- **Metamodels** are themselves plugin contributions (`contributes.metamodels`,
  a JSON file fetched lazily from the plugin's URL) — served from the same
  static hosting, from HTTP/S3/local storage, or supplied by the MCP server.

## Where sources are picked

The **Input** and **Output** breadcrumb segments edit the project route
independently. Input lists every registered **storage backend** (OPFS,
localStorage, HTTP/S3) and every **sync endpoint** (the MCP WebSocket bridge) as
plugin contributions. The adjacent **Project** segment lists projects from the
active source. Output independently chooses where the open project saves or
syncs, shown as **input → output · project**. Picking the MCP input opens the
websocket — its status chip then appears in the breadcrumb (never in the status
bar) and is visible only while the socket is open.

## Where models are edited and exported

A model can be displayed and edited by any **view plugin**: `canvases`
(diagram editors — the bundled PixiJS canvas) and `editors` (non-canvas
editors — the bundled syntax-highlighted JSON editor; future tree/form/table
editors plug into the same point). Results leave the app through **exporters**
as a picture (canvas image), JSON (model or metamodel), a whole project
export, or through the MCP bridge to the LLM.

## Two entry points, one kernel

The same kernel serves two front doors: the **editor** (human, in the
browser) and the **MCP server** (LLM, over stdio on the client's device).
Both validate identically; on static hosting they converge on the
`.lazhar.json` file, locally they can also sync live over a WebSocket bridge.
See [Deployment and sync model](deployment-model.md).
