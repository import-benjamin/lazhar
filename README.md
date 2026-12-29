# Lazhar

**An agnostic, plugin-driven modeling editor for the browser — co-design models
with an LLM over MCP, and export specification-grade output.**

TypeScript · SolidJS + Vite PWA · Bun · PixiJS canvas · stdio MCP server

Lazhar is a small **kernel plus plugins**: nothing domain-specific (SysML,
enterprise architecture, network topologies, exporters, layouts…) is hardcoded
in the host. Projects are plain `.lazhar.json` files; metamodels, storage
backends (OPFS / local / HTTP-S3), canvases, editors, sync endpoints and
exporters are **plugins** (`plugins/*/manifest.json`). The target deployment
is **static web hosting** (e.g. GitHub Pages) — the MCP server runs on the
client's own device, and the browser editor talks to it over a local WebSocket.

## Features

- **Modeling** — metamodel-driven models (elements, relationships, typed
  properties) with transactional ops, incremental validation and diagnostics.
- **Diagram editing** — PixiJS WebGL canvas plugin (drag, connect,
  multi-select, error highlights, auto-layout) plus a syntax-highlighted **JSON
  editor** plugin; more editor plugins plug into the same `editors` point.
- **Independent input/output** — open projects from OPFS, localStorage, an
  HTTP/S3 endpoint (bearer / API-key / presigned-URL auth), a local file, or the
  **MCP bridge**, then choose a different storage or MCP output. The breadcrumb
  shows the route as **input → output**.
- **LLM co-design** — `apps/mcp` exposes the kernel as MCP tools over stdio;
  with `--ws` it hosts a localhost WebSocket bridge. Push the current project to
  the bridge for live, last-writer-wins sync between the canvas and the agent.
- **Export** — canvas image (WebP/PNG), model/metamodel JSON, whole-project
  `.lazhar.json`, Markdown hand-off (`SPEC.md`), or straight through MCP.
- **Workflows** — typed DAGs of plugin steps with compile-time checks,
  parallelism and content-addressed caching.

## Quickstart

```sh
bun install
bun run dev        # editor on http://localhost:5173
bun run mcp:ws     # MCP server (stdio) + live bridge on ws://127.0.0.1:9977
bun run build      # PWA → apps/editor/dist, ready for GitHub Pages
```

Open the editor, pick a metamodel and create a model — or open
`projects/playable.lazhar.json`. To co-design with an LLM, wire the MCP
server into any MCP client (see
[Tutorial: co-designing with an LLM](docs/tutorials/co-design-with-mcp.md)).

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│ apps/editor (PWA) · apps/mcp (LLM co-design)           │
│        ▲                                    │ stdio MCP   │
│        │ live bridge (ws, local dev) ───► apps/mcp      │
├──────────────────────────────────────────────────────────┤
│ runtime: plugin host, registries, invokers, tier policy  │
├───────────────┬──────────────────┬───────────────────────┤
│ workflow      │ store            │ sync (bridge protocol)│
│ typed DAG     │ project, OPFS,   │                       │
│ engine, cache │ .lazhar.json     │                       │
├───────────────┴──────────────────┼───────────────────────┤
│ core: metamodel compile, model store, validation, views │
│ (pure — no DOM, no I/O)                                   │
└──────────────────────────────────────────────────────────┘
```

Dependency rule: `runtime → plugin-api → core` (types only); `workflow` depends
on `core` + `plugin-api`; the app is the composition root. Deep dive:
[Architecture overview](docs/explanation/architecture.md),
[Design notes](docs/explanation/design-notes.md).

## Repository layout

| Path                              | What                                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/editor`                     | PWA editor (breadcrumb: input → output · project ▸ model ▸ view, canvas, panels, OPFS autosave) |
| `apps/mcp`                        | stdio MCP server + optional WebSocket live bridge                                               |
| `packages/core`                   | kernel: metamodel compile, model store, validation, views (pure)                                |
| `packages/plugin-api` / `runtime` | manifest schema, contribution points · plugin host, trust tiers, registries                     |
| `packages/workflow`               | typed DAG engine, cache, built-in steps                                                         |
| `packages/store`                  | `.lazhar.json` project format, OPFS/local/HTTP(S3) backends                                     |
| `packages/sync`                   | live-bridge protocol v1 (editor ↔ MCP WebSocket)                                                |
| `packages/spec` / `ui`            | deterministic Markdown spec renderer · shared SolidJS components                                |
| `plugins/`                        | first-party plugin manifests (metamodels, storage, canvas, editors, exporters, sync)            |
| `projects/`                       | sample `.lazhar.json` workspace (default `--dir` of the MCP server)                             |
| `docs/`                           | Diátaxis documentation (tutorials, how-to, explanation, reference)                              |

## Documentation

Documentation follows the [Diátaxis](https://diataxis.fr/) framework — start
at [docs/README.md](docs/README.md):

| Need                  | Go to                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| Learn by doing        | [Tutorials](docs/tutorials/) — getting started, co-design with MCP                                |
| Solve a goal          | [How-to guides](docs/how-to/) — deploy to GitHub Pages, configure S3 auth, write a plugin…        |
| Understand the system | [Explanation](docs/explanation/) — architecture, plugin system, deployment model                  |
| Look something up     | [Reference](docs/reference/) — plugin manifest, MCP tools, `.lazhar.json`, sync protocol, CLI/URL |

Also: [docs/CO-DESIGN.md](docs/CO-DESIGN.md) (MCP co-design walkthrough) and
[SPEC.md](SPEC.md) (the hand-off format, rendered from a model).

## Development

```sh
bun run check      # typecheck + oxlint + tests + knip (must pass)
bun run test       # bun test
bun run dev        # editor dev server (plugins copied to public/plugins)
bun run mcp        # MCP server over stdio
bun run build      # PWA production build
```

Conventions: TypeScript strict, `bun test` for tests, prettier formatting,
knip-clean (no unused exports). Element/relationship ids are caller-supplied
strings. See [AGENTS.md](AGENTS.md) for the full working agreement.

## Roadmap

1. Kernel extension: containment and typing (ownership tree, definition/usage).
2. End-to-end fixture: `sysml-lite` model + hand-off workflow as an integration test.
3. Headless CLI runner for workflows (no editor).
4. Sandboxing hardening; WASM only for measured hot spots.

## License

No license yet — private project (`"private": true` in `package.json`).
