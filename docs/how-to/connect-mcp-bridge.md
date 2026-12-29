# How to connect the editor to a local MCP bridge

The **live bridge** syncs the editor and the MCP server in real time. It is a
local-development feature: the WebSocket server binds to `127.0.0.1` on the
client's machine, so it is not available on static hosting — there, use
`.lazhar.json` files instead (see
[Deployment and sync model](../explanation/deployment-model.md)).

## 1. Start the MCP server with the bridge

```sh
bun run mcp:ws
# equivalent:
bun run mcp -- --ws 9977 --dir "$PWD/projects" --project "$PWD/projects/playable.lazhar.json"
```

## 2. Start the editor

```sh
bun run dev     # http://localhost:5173
```

The bridge is **not** auto-connected by default. Open it from the **first
breadcrumb segment**: Sources ▸ **MCP WebSocket bridge** connects to
`ws://127.0.0.1:9977` (the default URL contributed by the `mcp-sync` plugin)
and requests the project catalog. Once a websocket is open, the **ws status
chip appears in the breadcrumb** (next to the project segment — it is no
longer in the status bar) showing `…` / `live` / `retry`.

## 3. URL parameters

| Parameter                | Effect                                     |
| ------------------------ | ------------------------------------------ |
| `?bridge=ws://host:port` | connect immediately to this bridge on load |
| `?bridge=off`            | disable the bridge entirely                |

## 4. Use it

- Open the same project in the editor on both sides. Only bridge-opened projects
  are labeled **MCP live** and broadcast edits; projects from every other source
  keep their own source badge and are not sent to the bridge.
- Click the **ws chip** in the breadcrumb to open the live feed (every frame
  in/out, with a re-sync button).
- Edit in an MCP-opened project → pushed to the bridge and persisted by the server.
  Call `model_apply`/`model_replace` from the LLM → appears on the canvas.
- From the welcome screen, **MCP bridge…** also pulls the server's catalog
  (projects/models) and loads a remote model into the editor.

To have the MCP side produce the exact link to open, call the
`bridge_connect` tool — it returns the editor `appUrl` with the bridge
parameter already set. Message-level details:
[sync protocol reference](../reference/sync-protocol.md).
