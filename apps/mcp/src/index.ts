import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Workspace } from "./workspace";
import { registerTools } from "./tools";
import { Bridge } from "./bridge";

/**
 * Lazhar MCP server — lets an LLM co-design with the human in the editor.
 *
 * Usage:
 *   bun run start -- [--dir <workspace>] [--plugins <pluginsDir>] [--ws <port>] [--project <file>]
 *
 * Two sync channels (see docs/CO-DESIGN.md):
 *  - files: the workspace dir holds `.lazhar.json` projects; works everywhere,
 *    including the statically hosted editor (export → edit → import).
 *  - live: `--ws 9977` also hosts a localhost WebSocket bridge the editor
 *    connects to for real-time bidirectional sync during local dev.
 */

interface Args {
  dir: string;
  pluginsDir: string;
  wsPort: number | null;
  project: string | null;
  appUrl: string;
}

function parseArgs(argv: string[]): Args {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const args: Args = {
    dir: path.join(repoRoot, "projects"),
    pluginsDir: path.join(repoRoot, "plugins"),
    wsPort: null,
    project: null,
    appUrl: "http://localhost:5173",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => argv[++i];
    if (a === "--dir") args.dir = path.resolve(next()!);
    else if (a === "--plugins") args.pluginsDir = path.resolve(next()!);
    else if (a === "--ws") args.wsPort = Number(next());
    else if (a === "--project") args.project = path.resolve(next()!);
    else if (a === "--app-url") args.appUrl = next()!;
    else if (a === "--help" || a === "-h") {
      console.error("usage: lazhar-mcp [--dir <workspace>] [--plugins <pluginsDir>] [--ws <port>] [--project <file>] [--app-url <origin>]");
      process.exit(0);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const ws = new Workspace({ dir: args.dir, pluginsDir: args.pluginsDir });
  const mmErrors = await ws.loadMetamodels();
  for (const e of mmErrors) console.error(`[lazhar-mcp] metamodel: ${e}`);

  if (args.project) {
    const res = await ws.openProject(args.project);
    if (res.ok) console.error(`[lazhar-mcp] opened project "${ws.project!.name}" (${ws.project!.models.length} models)`);
    else console.error(`[lazhar-mcp] could not open ${args.project}: ${res.errors.join("; ")}`);
  }

  let bridge: Bridge | null = null;
  if (args.wsPort !== null) {
    bridge = new Bridge(ws, args.wsPort);
    bridge.start();
    console.error(`[lazhar-mcp] live bridge listening on ws://127.0.0.1:${args.wsPort}`);
  }

  const server = new McpServer(
    { name: "lazhar", version: "0.0.0rc" },
    { capabilities: { tools: {} } },
  );
  registerTools(server, ws, bridge, { appUrl: args.appUrl });
  await server.connect(new StdioServerTransport());
  console.error(`[lazhar-mcp] ready — workspace ${args.dir}, metamodels: ${[...ws.metamodels.keys()].join(", ") || "none"}`);
}

void main();
