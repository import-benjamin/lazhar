# How to configure a storage backend

Projects are saved through **storage plugins** (`contributes.storage`). The
welcome screen's storage selector lists every backend the loaded plugins
declare. **Browse source** chooses where to open projects; **Project output**
independently chooses where the open project saves or syncs.

## Built-in backends

| Plugin          | Kind    | What it does                                               | When to use                                                             |
| --------------- | ------- | ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `storage-opfs`  | `opfs`  | Origin Private File System — private to the browser origin | default in the browser                                                  |
| `storage-local` | `local` | `localStorage` — small projects, quick tests               | demos                                                                   |
| `storage-http`  | `http`  | REST against `GET/PUT/DELETE {baseUrl}/projects/{id}`      | S3-style endpoints, gateways, any static object store with a REST front |

## Point the HTTP backend at your endpoint (S3-style)

Three ways to aim the HTTP backend at your endpoint:

1. **Add it in the app**: first breadcrumb segment ▸ _Add HTTP/S3 endpoint…_ —
   enter a name, the endpoint URL and optional credentials, then _Add & use
   endpoint_. The source is registered and selected immediately (and appears
   in the Browse source list from then on).
2. Edit `plugins/storage-http/manifest.json` and set
   `contributes.storage[0].baseUrl` to your endpoint.
3. Leave the manifest and append the override to the app URL:
   `https://<your-pages-host>/?storage-base=https://s3.example.com/lazhar`.

The first breadcrumb segment shows **input → output** next to the project name:
**Local file**, **S3 · endpoint name**, browser storage, or **MCP live** on the
input side, and the selected save/sync target on the output side. Hover either
badge for its filename, endpoint URL, websocket URL, or connection status.
**Browse source** selects where to open projects; **Project output** independently
selects where this project saves or syncs.

For example, choose **Open local file…**, then **Project output ▸ S3 · Team
bucket**. The editor saves the project to that endpoint immediately and autosaves
subsequent edits there while retaining **Local file** as the input. **Export ▸
Save to …** remains available for a one-off copy without changing the output.

The endpoint must answer:

```
GET    {base}/projects/{id}   → ProjectDoc JSON (404 = not found)
PUT    {base}/projects/{id}   → body: ProjectDoc JSON
DELETE {base}/projects/{id}
```

Allow CORS from your hosting origin. Project files are plain
`.lazhar.json` documents — see the [project format reference](../reference/project-format.md).

## Authentication (S3 / gateway endpoints)

Select the HTTP/S3 source from the **first breadcrumb segment** (Browse source ▸
HTTP endpoint). If the endpoint answers **401/403**, the editor opens an
**Endpoint authentication** dialog:

| Scheme        | What it does                                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| None          | public endpoint — no credentials sent                                                                                                                                              |
| Bearer token  | `Authorization: Bearer <token>` on every request                                                                                                                                   |
| Custom header | any static header, e.g. `x-api-key: …`                                                                                                                                             |
| Presigned URL | no field needed — paste the presigned base URL (signature in the query string) as the endpoint via `?storage-base=…` or the manifest `baseUrl`; the signature travels with the URL |

- Tick **“Remember for this browser”** to store the credentials in
  localStorage (keyed by endpoint base URL, `lazhar:storage-auth:<base>`);
  otherwise they live for the session only. The dialog's **“Forget saved
  credentials”** clears them.
- Credentials are attached to every request by `httpBackend(base, name, auth)`
  (`HttpAuth` in `packages/store/src/backends.ts`); the same 401/403 prompt also
  appears when autosave or **Save to …** fails with an auth error.
- Auth is re-applied automatically on reload when remembered.

## Deleting projects

In the first breadcrumb segment ▸ **Projects**, hover a project and click the
trash icon (available for non-live sources: OPFS, localStorage, HTTP/S3 — the
MCP bridge has no delete message). A confirmation prompt shows what will be
removed; confirming **deletes the project and cascades to all its models** from
that source. Deleting the currently open project closes it.

## Write a custom backend

Contribute `kind: "custom"` with a module file exporting `createBackend()`:

```json
{ "id": "s3", "name": "S3", "kind": "custom", "file": "./s3.mjs" }
```

```js
// s3.mjs
export function createBackend(ctx) {
  return {
    id: "s3",
    name: "S3",
    async list() {
      /* → [{ id, name, updatedAt }] */
    },
    async load(id) {
      /* → ProjectDoc | null */
    },
    async save(doc) {
      /* PUT the doc */
    },
    async remove(id) {
      /* DELETE */
    },
  };
}
```

See [Write a plugin](write-a-plugin.md) for the full plugin skeleton.
