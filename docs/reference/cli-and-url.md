# Commands, flags and URL parameters reference

## Bun scripts (repo root, `package.json`)

| Command                                                           | Effect                                                                                                                     |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev`                                                     | editor dev server on http://localhost:5173 (predev copies `plugins/*` → `apps/editor/public/plugins`)                      |
| `bun run build`                                                   | PWA production build → `apps/editor/dist` (prebuild re-copies plugins; restart `bun run dev` afterwards if it was running) |
| `bun run preview`                                                 | serve the production build locally                                                                                         |
| `bun run mcp`                                                     | MCP server over stdio (`apps/mcp`)                                                                                         |
| `bun run mcp:ws`                                                  | stdio MCP + live WebSocket bridge on `ws://127.0.0.1:9977`                                                                 |
| `bun run test`                                                    | `bun test` (all packages + apps)                                                                                           |
| `bun run check`                                                   | typecheck + oxlint + tests + knip                                                                                          |
| `bun run typecheck` / `lint` / `knip` / `format` / `format:check` | individual checks                                                                                                          |
| `bun run storybook` / `build:storybook`                           | UI package Storybook                                                                                                       |

## MCP server flags (`bun run mcp -- --…`)

| Flag                 | Default                 | Meaning                                                   |
| -------------------- | ----------------------- | --------------------------------------------------------- |
| `--dir <folder>`     | `<repo>/projects`       | workspace folder for `.lazhar.json` files                 |
| `--plugins <folder>` | `<repo>/plugins`        | plugin folder to load metamodels from                     |
| `--ws <port>`        | off                     | also host the live WebSocket bridge on `127.0.0.1:<port>` |
| `--project <file>`   | —                       | open this project at startup                              |
| `--app-url <origin>` | `http://localhost:5173` | editor origin returned by `bridge_connect`                |

## Editor URL parameters

| Parameter                 | Effect                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `?bridge=ws://host:port`  | force-connect the live bridge to this URL on load (otherwise it connects when the MCP source is picked in the first breadcrumb segment; the ws chip shows in the breadcrumb only while a websocket is open) |
| `?bridge=off`             | disable the bridge                                                                                                                                                                                          |
| `?storage-base=https://…` | override the HTTP/S3 storage backend `baseUrl` from the `storage-http` plugin manifest                                                                                                                      |

## Editor keyboard shortcuts

| Keys                      | Action                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `V` / `C` / `E`           | canvas tools: move / connect / erase                                                 |
| `Ctrl+Z` / `Ctrl+Shift+Z` | undo / redo                                                                          |
| `Del` / `Backspace`       | delete the selection (asks for confirmation first)                                   |     |
| `Ctrl+Shift+L`            | auto-layout (Settings ▸ layout: Layered or Force-directed, from the `layout` plugin) |

## MCP client configuration (stdio)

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
