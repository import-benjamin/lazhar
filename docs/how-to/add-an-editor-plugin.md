# How to add an editor plugin

Besides canvas (diagram) views, a plugin can contribute **editor views** —
non-canvas ways to edit the model. The bundled **JSON editor** is the native
example; the `editors` contribution point is reserved for future edition
plugins (tree, table, form, …).

## 1. Declare the contribution

```json
{
  "id": "lazhar.json-editor",
  "name": "JSON editor",
  "version": "0.1.0",
  "apiVersion": 1,
  "contributes": {
    "editors": [{ "id": "json", "name": "JSON editor", "kind": "json" }]
  }
}
```

- `kind: "json"` is **host-native**: the editor app renders the
  syntax-highlighted JSON view itself (no module file needed, no `main`).
- `kind: "custom"` with a `file` is reserved for future host support: the
  module file would export `createEditor`. Until the host implements it,
  selecting such a view shows a notice and falls back to the canvas.

## 2. Register the plugin

Add the folder name to `plugins/index.json`; the build copies it into
`public/plugins/` and the editor lists it in the **view dropdown** next to
"Canvas". Each editor entry appears as its own center view; the active view id
is stored in the editor state.

## 3. Behavior contract (native `json` kind)

- Shows the current model document as pretty-printed, syntax-highlighted,
  editable JSON.
- **Apply** parses the text and commits it as one transactional `batch` op
  (remove all current elements/relationships, re-add from the parsed doc);
  rejected ops surface in the diagnostics panel.
- **Revert** reloads the current model document.
