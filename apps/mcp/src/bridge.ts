import { decodeMessage, encodeMessage, hello, modelSync, type ModelSyncMessage, type ProjectPushMessage } from "@repo/sync";
import type { CatalogProject } from "@repo/sync";
import type { Workspace } from "./workspace";

interface ClientInfo {
  clientId: string;
  role: "editor" | "mcp";
  label?: string;
  ws: { send: (data: string) => void; close: () => void };
}

/**
 * Live bridge: a local WebSocket server the browser editor connects to for
 * real-time co-design. The MCP side owns the workspace; editor edits arrive
 * as `model-sync` messages, are written into the project file, and are
 * rebroadcast to every other client. Snapshots flow the other way when an
 * editor connects or when the LLM changes the model via the tools.
 *
 * Localhost-only by design (bind 127.0.0.1); this is a dev convenience, not
 * a hosted service. On static hosting, sync happens through .lazhar.json
 * files instead.
 */
export class Bridge {
  readonly port: number;
  private clients = new Map<ClientInfo["ws"], ClientInfo>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor(
    private ws_: Workspace,
    port: number,
    private clientId = "mcp-bridge",
  ) {
    this.port = port;
  }

  start(): void {
    const server = Bun.serve<{ clientId?: string }>({
      port: this.port,
      hostname: "127.0.0.1",
      fetch(req, server) {
        if (server.upgrade(req, { data: {} })) return undefined;
        return new Response("Lazhar live bridge — connect a WebSocket\n", { headers: { "content-type": "text/plain" } });
      },
      websocket: {
        open: (ws) => {
          // clientId is assigned on the hello message; park the socket meanwhile
          const info: ClientInfo = { clientId: `pending-${++this.seq}`, role: "editor", ws };
          this.clients.set(ws, info);
          ws.send(encodeMessage(hello(this.clientId, "mcp", `lazhar-mcp on :${this.port}`)));
          void this.sendCatalog(ws);
          // if a project is open, push the current state to the newcomer
          const snap = this.currentSync();
          if (snap) ws.send(encodeMessage(snap));
        },
        message: (ws, raw) => {
          const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
          const decoded = decodeMessage(text);
          if (!decoded.ok) return;
          const msg = decoded.message;
          const info = this.clients.get(ws);
          if (msg.type === "hello") {
            if (info) {
              info.clientId = msg.clientId;
              info.role = msg.role;
              info.label = msg.label;
            }
            ws.send(encodeMessage(hello(this.clientId, "mcp", `lazhar-mcp on :${this.port}`)));
            void this.sendCatalog(ws);
            const snap = this.currentSync();
            if (snap) ws.send(encodeMessage(snap));
            this.broadcast(encodeMessage(msg), ws);
            return;
          }
          if (msg.type === "ping") {
            ws.send(encodeMessage({ type: "pong", origin: this.clientId }));
            return;
          }
          if (msg.type === "request") {
            if (msg.kind === "catalog") void this.sendCatalog(ws);
            else if (msg.kind === "project" && msg.projectId) void this.sendProject(ws, msg.projectId);
            return;
          }
          if (msg.type === "project-push") {
            void this.ingestEditorProject(ws, msg);
            return;
          }
          if (msg.type === "model-sync") {
            void this.ingestEditorSync(msg);
            return;
          }
          // pong / bye: nothing to do
        },
        close: (ws) => {
          this.clients.delete(ws);
        },
      },
    });
    // Bun.serve starts listening synchronously; surface the port on stop.
    this.server = server;
  }

  private server: { stop: () => void } | null = null;

  stop(): void {
    this.server?.stop();
    this.server = null;
  }

  clientSummaries(): { clientId: string; role: string; label?: string }[] {
    return [...this.clients.values()].map((c) => ({ clientId: c.clientId, role: c.role, label: c.label }));
  }

  clientCount(): number {
    return this.clients.size;
  }

  /** Build the bridge's own model-sync from the workspace's open project. */
  currentSync(): ModelSyncMessage | null {
    const p = this.ws_.project;
    if (!p) return null;
    const entry = p.models.find((m) => m.id === p.activeModelId) ?? p.models[0] ?? null;
    if (!entry) {
      return modelSync({ origin: this.clientId, projectId: p.id, modelId: null, metamodelKey: "", doc: null, revision: 0 });
    }
    const mm = this.ws_.metamodelByDocId(entry.metamodelId);
    return modelSync({
      origin: this.clientId,
      projectId: p.id,
      modelId: entry.id,
      metamodelKey: mm?.key ?? "",
      doc: entry.model,
      view: entry.view,
      revision: 0,
    });
  }

  /** A tool call changed the model: push the fresh state to all editors. */
  broadcastModelSync(): void {
    const snap = this.currentSync();
    if (snap) this.broadcast(encodeMessage(snap));
    void this.broadcastCatalog();
  }

  /** Send the workspace catalog (all projects, all models) to one client. */
  private async sendCatalog(ws: ClientInfo["ws"]): Promise<void> {
    const projects = await this.catalog();
    ws.send(encodeMessage({ type: "catalog", origin: this.clientId, projects }));
  }

  private async broadcastCatalog(): Promise<void> {
    const projects = await this.catalog();
    this.broadcast(encodeMessage({ type: "catalog", origin: this.clientId, projects }));
  }

  /** Send one full project document to a client. */
  private async sendProject(ws: ClientInfo["ws"], projectId: string): Promise<void> {
    const doc = (this.ws_.project?.id === projectId ? this.ws_.project : null) ?? (await this.ws_.projectById(projectId));
    if (doc) ws.send(encodeMessage({ type: "project-sync", origin: this.clientId, project: doc }));
  }

  private catalog(): Promise<CatalogProject[]> {
    return this.ws_.catalog();
  }

  private broadcast(data: string, except?: ClientInfo["ws"]): void {
    for (const [ws] of this.clients) {
      if (ws !== except) ws.send(data);
    }
  }

  private async ingestEditorProject(ws: ClientInfo["ws"], msg: ProjectPushMessage): Promise<void> {
    let result: { ok: boolean; errors: string[] };
    try {
      if (this.ws_.project) await this.ws_.saveProject();
      result = await this.ws_.openProjectDocument(msg.project);
    } catch (e) {
      result = { ok: false, errors: [e instanceof Error ? e.message : String(e)] };
    }
    ws.send(encodeMessage({ type: "project-push-result", origin: this.clientId, projectId: msg.project.id, ...result }));
    if (result.ok) this.broadcastModelSync();
  }

  /** Editor → bridge: write the synced model into the project file and relay. */
  private async ingestEditorSync(msg: ModelSyncMessage): Promise<void> {
    const p = this.ws_.project;
    if (!p || !msg.projectId || msg.projectId !== p.id || !msg.modelId || !msg.doc) return;
    const entry = p.models.find((m) => m.id === msg.modelId);
    if (!entry) return;
    entry.model = msg.doc;
    if (msg.view) entry.view = msg.view;
    p.activeModelId = entry.id;
    this.scheduleSave();
    // relay to other clients (the sender already has this state)
    this.broadcast(encodeMessage(msg));
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.ws_.saveProject().catch(() => { /* autosave best-effort */ });
    }, 400);
  }
}
