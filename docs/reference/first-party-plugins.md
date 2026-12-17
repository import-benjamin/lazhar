# First-party plugin catalog

Bundled plugins live in `plugins/` and are listed in `plugins/index.json`.
The build copies them to `apps/editor/public/plugins/`; the MCP server loads
metamodels from the same folder (`--plugins`).

## Metamodels (languages)

| Plugin             | Metamodel                                  | Domain                                                                             |
| ------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------- |
| `essential-lite`   | `lazhar.essential-lite/essential-lite`     | enterprise architecture (strategy, business, application, technology, information) |
| `sysml-lite`       | `lazhar.sysml-lite/sysml-lite`             | SysML-inspired: requirements, blocks, parts, ports, interfaces                     |
| `cuisine-lite`     | `lazhar.cuisine-lite/cuisine-lite`         | recipes / cooking domain                                                           |
| `network-lite`     | `lazhar.network-lite/network-lite`         | network topology                                                                   |
| `network-iptables` | `lazhar.network-iptables/network-iptables` | iptables-style firewall rules                                                      |

## Input / output (files, storage, sync)

| Plugin          | Contributes                       | Notes                                                                                                       |
| --------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `storage-opfs`  | `storage` kind `opfs`             | Origin Private File System (browser default)                                                                |
| `storage-local` | `storage` kind `local`            | `localStorage`                                                                                              |
| `storage-http`  | `storage` kind `http`             | REST `GET/PUT/DELETE {baseUrl}/projects/{id}`; S3-style. Override with `?storage-base=`                     |
| `json-io`       | `importers`, `exporters`, `steps` | JSON model/metamodel import-export + `json-parse`, `json-stringify`, `model-to-json`, `json-to-model` steps |
| `package-json`  | `exporters`                       | package manifest output                                                                                     |
| `mcp-sync`      | `sync` kind `mcp-ws`              | live bridge client; default `ws://127.0.0.1:9977`                                                           |

## Views (display & edit)

| Plugin                | Contributes                                                  | Notes                                                                            |
| --------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `pixi-canvas`         | `canvases` kind `pixi`                                       | host-native WebGL diagram editor (drag, connect, multi-select, error highlights) |
| `json-editor`         | `editors` kind `json`                                        | host-native syntax-highlighted JSON editor view of the model                     |
| `canvas-image-export` | `exporters` kind `canvas-image`, `requires: ["canvas:pixi"]` | WebP/PNG export of the canvas                                                    |

## Processing

| Plugin   | Contributes | Notes                                                                                       |
| -------- | ----------- | ------------------------------------------------------------------------------------------- |
| `layout` | `layouts`   | Layered and Force-directed auto-layout (editor: Ctrl+Shift+L; workflow: `auto-layout` step) |

## Extension points reserved for future plugins

`editors` with `kind: "custom"` + a module file (`createEditor`), `canvases`
with `kind: "custom"` (`createCanvas`), `storage` with `kind: "custom"`
(`createBackend`), `sync` with `kind: "custom"`, plus `importers`,
`exporters` (`kind: "custom"`), `steps`, `workflows`, `constraints`,
`notations`, `viewpoints`. See the
[manifest reference](plugin-manifest.md) and the how-to guides
[write a plugin](../how-to/write-a-plugin.md),
[add an editor plugin](../how-to/add-an-editor-plugin.md).
