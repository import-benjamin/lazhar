# How to deploy to static hosting (GitHub Pages)

The editor is a static PWA: the production build is a folder of files you can
serve from any static host. There is no server component for the human user —
the MCP server runs on the client's own device (see
[Deployment and sync model](../explanation/deployment-model.md)).

## 1. Build

```sh
bun install
bun run build        # apps/editor → dist/ (plugins are copied into public/plugins first)
```

`bun run preview` serves the build locally if you want to smoke-test it.

## 2. Publish `dist/`

- **GitHub Pages**: push `dist/` to a `gh-pages` branch (or use a Pages
  workflow with `actions/upload-pages-artifact` + `actions/deploy-pages`
  pointing at `dist/`), or commit it under `docs/` if the repo serves Pages
  from `/docs`.
- **Any static host**: upload `dist/` as-is. No rewrites are needed if the
  app is served from the domain root; if served from a subpath, build with
  `base` set accordingly in `apps/editor/vite.config.ts`.

## 3. What works on static hosting

- Opening/saving projects from **OPFS** and **local storage** (in-browser),
  opening `.lazhar.json` files from disk, export/import.
- All canvas/editor/exporter plugins — they ship as static files under
  `/plugins/`.
- Metamodels load over plain HTTP from the same hosting.

## 4. What does not — and what to use instead

- The **live WebSocket bridge** needs a server (`bun run mcp:ws` on the
  client's machine). On static hosting, sync goes through **files**: export
  the project in the editor, hand the `.lazhar.json` to the MCP server
  (`project_open`), and re-open it after the agent edited it.
- **HTTP/S3 storage** works if your endpoint allows CORS from the Pages
  origin; pass the endpoint with `?storage-base=https://…` (see
  [Configure a storage backend](configure-storage.md)).
