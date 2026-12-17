# How to write a plugin

A plugin is a folder under `plugins/` with a `manifest.json` and, when it
contributes code, a module file. Add the folder name to `plugins/index.json`.

## 1. Scaffold the manifest

```json
{
  "id": "acme.markdown-spec",
  "name": "Markdown spec exporter",
  "version": "1.0.0",
  "apiVersion": 1,
  "description": "Renders the model as SPEC.md",
  "main": "./main.mjs",
  "capabilities": {},
  "contributes": {
    "exporters": [
      {
        "id": "md-spec",
        "name": "SPEC.md",
        "description": "Hand-off Markdown",
        "produces": ["text/markdown", ".md"],
        "kind": "custom",
        "file": "./exporter.mjs"
      }
    ]
  }
}
```

Rules of thumb:

- `id` is reverse-DNS (`acme.markdown-spec`); local contribution ids are
  `kebab-case`. `apiVersion: 1` is the host API major version.
- Declare `main` only if a contribution needs code; `analyzeManifest` errors
  on handlers without `main` and warns on `main` without handlers.
- Request only the capabilities you need (`net.fetch` with a host allowlist,
  `storage`) — they are brokered by the host.

## 2. Write the handler module

Handlers are plain functions; keys are the manifest's local ids:

```js
// exporter.mjs
export const exporters = {
  "md-spec": {
    async export({ model, views, metamodel }, ctx) {
      return { files: [{ name: "SPEC.md", mediaType: "text/markdown", data: render(model) }] };
    },
  },
};
```

Other module shapes: `importers` (`import({ file, metamodel })`),
`layouts` (`layout(graph, options)`), `steps` (`run(inputs)`), `constraints`
(trusted tier only). See
[contribution contracts](../reference/plugin-manifest.md#handler-modules).

## 3. Trust tiers

| Tier          | How it's decided                    | Runs in             |
| ------------- | ----------------------------------- | ------------------- |
| `declarative` | no `main`                           | nowhere (data only) |
| `sandboxed`   | `main` present                      | Web Worker          |
| `trusted`     | code constraints (first-party only) | in-process          |

## 4. Verify

```sh
bun test packages/plugin-api    # manifest schema + analysis tests parse all bundled plugins
bun run check                   # typecheck, lint, tests, knip
```

The bundled-manifest tests in `packages/plugin-api/src/manifest.test.ts` read
`plugins/*/manifest.json` directly — add your plugin there if it contributes a
new kind of entry.
