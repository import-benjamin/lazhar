# Tutorial: co-designing with an LLM over MCP

In this tutorial you will connect an LLM agent to the same model you edit in
the browser, and make changes from both sides. You need the repo, `bun`, and an
MCP-capable client (for example Vibe).

## 1. Wire the MCP server into your client

Add to your MCP client configuration:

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

In Vibe: `vibe mcp add lazhar --transport stdio --command bun --arg run --arg --cwd --arg /abs/path/apps/mcp --arg start --arg -- --arg --ws --arg 9977`.

## 2. Start the editor and the bridge

```sh
bun run dev        # editor on http://localhost:5173
bun run mcp:ws     # stdio MCP + WebSocket bridge on ws://127.0.0.1:9977
```

Open a project in the editor (e.g. `projects/playable.lazhar.json`), then choose
**Project output ▸ MCP WebSocket bridge** from the first breadcrumb segment.
The editor hands the project to the bridge; after it is accepted, a **ws status
chip** appears in the breadcrumb (not the status bar) and shows **live**.
(Force-connect on load with `?bridge=ws://host:port`, disable with `?bridge=off`.)

## 3. Let the agent learn the language

Ask the agent to call `metamodel_describe("sysml-lite")` (or the metamodel of
your model). This returns the full type/relationship/property reference —
the agent should call it **before** modeling.

## 4. Make a change from the agent

The agent uses `model_get` to read the current document, then either
`model_replace` (whole generated design) or `model_apply` (a transactional
batch of ops: `addElement`, `connect`, `setProperty`, `renameElement`,
`removeElement`, `disconnect`). Watch the canvas: the change appears in
real time. Then `model_validate` (must be error-free) and `spec_render` for
the Markdown hand-off.

## 5. Make a change from the human

Edit on the canvas with MCP output selected — the agent sees it via `model_get`
or the live feed, because edits are pushed to the bridge and persisted to the
`.lazhar.json` file by the server.

## 6. Prefer small batches when both sides edit

Sync is last-writer-wins on whole-model snapshots. If you (or the agent)
push a stale full-document `model_replace`, the other side's last edit is
overwritten. Rule of thumb: pull (`model_get`) before pushing, and use small
`model_apply` batches for refinements.

## What you learned

- One kernel (`@repo/core`), two front doors: the editor and the MCP server.
- Two sync channels: `.lazhar.json` files (works on static hosting) and the
  local WebSocket bridge (live co-design).
- The full protocol walkthrough is in [docs/CO-DESIGN.md](../../CO-DESIGN.md);
  every tool is listed in the [MCP tools reference](../reference/mcp-tools.md).
