# Lazhar documentation

This documentation follows the [Diátaxis](https://diataxis.fr/) framework: every
page is exactly one of four types, aimed at a different need.

|                                  | Learning-oriented                                       | Task-oriented                                    |
| -------------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| **Practical** (how to do things) | [Tutorials](tutorials/) — learn by doing                | [How-to guides](how-to/) — solve a specific goal |
| **Theoretical** (understanding)  | [Explanation](explanation/) — concepts and architecture | [Reference](reference/) — exact, look-up facts   |

## Tutorials — learn by doing

- [Getting started with the editor](tutorials/getting-started.md) — run the app, open a project, build a first model on the canvas
- [Co-designing with an LLM over MCP](tutorials/co-design-with-mcp.md) — wire the MCP server, edit the same model from an agent and the canvas

## How-to guides — solve a goal

- [Deploy to static hosting (GitHub Pages)](how-to/deploy-static-hosting.md)
- [Configure a storage backend (local, OPFS, HTTP/S3)](how-to/configure-storage.md)
- [Connect the editor to a local MCP bridge](how-to/connect-mcp-bridge.md)
- [Write a plugin](how-to/write-a-plugin.md)
- [Add an editor plugin (JSON, tree, form, …)](how-to/add-an-editor-plugin.md)
- [Export a model (image, JSON, project, MCP)](how-to/export-models.md)

## Explanation — concepts and architecture

- [Architecture overview](explanation/architecture.md) — kernel, plugin bricks, workflows, and how a model flows through the app
- [The plugin system](explanation/plugin-system.md) — manifests, contribution points, trust tiers, lifecycle
- [Deployment and sync model](explanation/deployment-model.md) — static hosting, the client-local MCP server, and the two sync channels
- [Design notes](explanation/design-notes.md) — kernel deep dive: compilation, model store, validation, workflow engine, quality strategy

## Reference — look it up

- [Plugin manifest reference](reference/plugin-manifest.md) — every manifest field and contribution point
- [MCP tools reference](reference/mcp-tools.md) — every tool, its arguments and results
- [Project file format (`.lazhar.json` v1)](reference/project-format.md)
- [Live-bridge protocol v1](reference/sync-protocol.md) — WebSocket message reference
- [Commands, flags and URL parameters](reference/cli-and-url.md)
- [First-party plugin catalog](reference/first-party-plugins.md)

Related deep dives: [docs/CO-DESIGN.md](../CO-DESIGN.md) (MCP co-design
protocol walkthrough), [SPEC.md](../SPEC.md) (hand-off format rendered from a
model).
