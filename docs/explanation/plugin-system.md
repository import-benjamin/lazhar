# The plugin system

A plugin is a folder with a `manifest.json` (and optionally a module file).
The host reads the manifest, decides how much to trust the plugin, loads its
code if any, and registers whatever the manifest **contributes**. There is no
`activate()` lifecycle: handlers are plain exported functions (data in, data
out).

## Manifest at a glance

```json
{
  "id": "acme.markdown-spec",
  "name": "Markdown spec",
  "version": "1.0.0",
  "apiVersion": 1,
  "main": "./main.mjs",
  "dependencies": { "lazhar.json-io": "^0.1.0" },
  "capabilities": { "net.fetch": { "allow": ["example.com"] } },
  "contributes": {
    "exporters": [{ "id": "md-spec", "name": "SPEC.md", "produces": ["text/markdown"], "file": "./exporter.mjs" }]
  }
}
```

Full field-by-field reference: [Plugin manifest reference](../reference/plugin-manifest.md).

## Contribution points

| Point                      | Role                                                                 | Examples (first-party)                                         |
| -------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| `metamodels`               | input — a language definition (JSON file)                            | `sysml-lite`, `essential-lite`, `cuisine-lite`, `network-lite` |
| `constraints`              | processing — validation rules (declarative, or code at trusted tier) | —                                                              |
| `notations` / `viewpoints` | output — icons/styles and diagram scopes per metamodel               | —                                                              |
| `layouts`                  | processing — graph layout algorithms                                 | `layout`                                                       |
| `importers` / `exporters`  | input / output — file converters                                     | `json-io`, `canvas-image-export`, `package-json`               |
| `steps` / `workflows`      | processing — workflow bricks and DAGs                                | `json-io` steps                                                |
| `storage`                  | input/output — project persistence backends                          | `storage-opfs`, `storage-local`, `storage-http`                |
| `canvases`                 | output — diagram editor views                                        | `pixi-canvas`                                                  |
| `editors`                  | output — non-canvas model editor views                               | `json-editor`                                                  |
| `sync`                     | input/output — live connections to external model sources            | `mcp-sync`                                                     |

Unknown contribution keys are tolerated with a warning, so newer plugins
degrade on older hosts.

## Trust tiers

The **host** decides the tier, never the plugin:

| Tier          | Runs in                               | May contribute                                                        |
| ------------- | ------------------------------------- | --------------------------------------------------------------------- |
| `declarative` | nowhere (data only)                   | metamodels, declarative constraints, notations, viewpoints, workflows |
| `sandboxed`   | Web Worker                            | the above plus importers, exporters, layouts, steps                   |
| `trusted`     | kernel, in-process (first-party only) | the above plus code constraints and interceptors                      |

## Lifecycle guarantees

- **Atomic install** — all contributions register, or none do.
- **Typed registries** — each registration returns a `Disposable`.
- **Export verification** — the module's exports are checked against the manifest.
- **Brokered capabilities** — `fetch` and `storage` go through the host (e.g. an
  allowlist for `net.fetch`).
- **Timeouts** — cooperative cancel, then hard kill of the worker.
- **Failures surface as diagnostics**, not crashes.

Worker lockdown is defense in depth; the real boundary for third-party code
is a CSP on a separate origin.
