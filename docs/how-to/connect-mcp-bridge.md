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
breadcrumb segment**: Browse source ▸ **MCP WebSocket bridge** connects to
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

- To co-design the current project, open the first breadcrumb segment and choose
  **Project output ▸ MCP WebSocket bridge**. The editor pushes the full project
  and waits for the bridge to accept it before enabling live edits. The input
  badge still shows the original filesystem, S3, or browser-storage source.
- Edit with **MCP output** selected → changes are pushed to the bridge and
  persisted by the server. Call `model_apply`/`model_replace` from the LLM →
  changes appear on the canvas.
- Click the **ws chip** in the breadcrumb to open the live feed (every frame
  in/out, with a re-sync button).
- To pull a project instead, use **Browse source ▸ MCP WebSocket bridge**, then
  pick a project from the catalog.

To have the MCP side produce the exact link to open, call the
`bridge_connect` tool — it returns the editor `appUrl` with the bridge
parameter already set. Message-level details:
[sync protocol reference](../reference/sync-protocol.md).
