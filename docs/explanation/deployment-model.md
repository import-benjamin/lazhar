# Deployment and sync model

## Target deployment: static web hosting

The editor is a **PWA built for static hosting** (GitHub Pages or any static
file server). `bun run build` produces a self-contained `dist/` — the plugins
are copied into `public/plugins/` at build time and served as plain files, so
no server-side logic is needed. There is no backend to run for the human user.

## The MCP server runs on the client's device

`apps/mcp` is a **stdio MCP server that runs locally on the user's machine**
(next to their LLM client), not on the hosting server. It can open projects
from the local filesystem (`--dir`), and it can optionally host a WebSocket
bridge on `127.0.0.1` for live sync with a locally running editor.

So on GitHub Pages the architecture is: static frontend in the browser +
client-local MCP server; the two meet through **files** (`.lazhar.json`).

## The two sync channels

1. **Files** — `.lazhar.json` is the interchange format and works everywhere,
   including static hosting. Export/import in the editor's menus; `project_open`
   on the MCP side.
2. **Live bridge** — local development only: `bun run mcp:ws` hosts
   `ws://127.0.0.1:9977`; the editor connects when you pick the MCP source in
   the first breadcrumb segment (or on load with `?bridge=ws://…`; disable with
   `?bridge=off`), and the ws status chip shows in the **breadcrumb** (visible
   only while a websocket is open).
   The server pushes a snapshot on connect; edits with MCP selected as Project
   output are pushed and persisted, and every MCP `model_apply`/`model_replace`
   appears on the canvas in real time. Sync is **last-writer-wins on whole-model snapshots**
   (protocol v1, see [sync protocol reference](../reference/sync-protocol.md)).

Because sync is snapshot-based and element ids are caller-supplied, replaying
a snapshot is idempotent — but a stale full-document replace can clobber a
concurrent edit, so when a human is editing live, prefer small
`model_apply` batches after pulling `model_get`.

## Where metamodels come from

Metamodels are plugin contributions fetched as JSON over HTTP — from the same
static hosting (`/plugins/<plugin>/metamodels/*.json`), from any HTTP/S3 URL
(a plugin can point anywhere), from the local filesystem in dev, or supplied
by the MCP server over stdio/bridge. The editor compiles them lazily when a
model that needs them is opened.
