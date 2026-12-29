import {
  decodeMessage,
  encodeMessage,
  hello,
  type CatalogProject,
  type ModelSyncMessage,
  type ProjectPushResultMessage,
} from "@repo/sync";
import type { ProjectDoc } from "@repo/store";
import type { EditorState } from "./state";
import { refreshIcons } from "./icons";

/**
 * Live bridge client: connects the running editor to the MCP server's local
 * WebSocket bridge (started with `bun run mcp -- --ws 9977`) so an LLM and a
 * human can co-design in real time.
 *
 * Sync is last-writer-wins on whole-model snapshots (see @repo/sync): local
 * model changes are sent as `model-sync`, remote ones replace the active
 * model via `openModel`. On static hosting there is no bridge — sync happens
 * through exported `.lazhar.json` files instead (see docs/CO-DESIGN.md).
 *
 * The bridge URL defaults to ws://127.0.0.1:9977; override with
 * `?bridge=ws://host:port`, disable with `?bridge=off`.
 *
 * The bridge is NOT auto-connected by default: it connects when the user
 * picks the MCP source in the breadcrumb (or passes an explicit `?bridge=`
 * URL), and the ws status chip in the breadcrumb is only visible once a
 * websocket has been opened.
 */

export type BridgeStatus = "off" | "connecting" | "live" | "unreachable";

interface FeedEntry {
  t: number;
  dir: "in" | "out" | "sys";
  text: string;
}

export interface LiveBridgeHooks {
  /** Snapshot of the active model as a sync message (null when no model). */
  buildSync: (origin: string) => ModelSyncMessage | null;
  /** Replace the active model with a remote snapshot. */
  applyRemote: (msg: ModelSyncMessage) => void;
  /** The bridge sent its project catalog (all projects/models it can serve). */
  onCatalog?: (projects: CatalogProject[]) => void;
  /** The bridge sent a full project document (answer to a project request). */
  onProjectSync?: (project: ProjectDoc) => void;
  onProjectPushResult?: (msg: ProjectPushResultMessage) => void;
  /** Bridge status changed (off/connecting/live/unreachable) — the breadcrumb chip listens. */
  onStatusChange?: (s: BridgeStatus) => void;
}

export interface LiveBridgeHandle {
  status: () => BridgeStatus;
  connect: () => void;
  requestCatalog: () => void;
  requestProject: (projectId: string) => void;
  pushProject: (project: ProjectDoc) => void;
  catalog: () => CatalogProject[];
}

// fallback when no sync plugin declares a URL; plugins/mcp-sync sets state.defaultBridgeUrl
const DEFAULT_URL = "ws://127.0.0.1:9977";

function clientId(): string {
  try {
    const key = "lazhar:bridge-client-id";
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id = `editor-${Math.random().toString(16).slice(2, 10)}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return `editor-${Math.random().toString(16).slice(2, 10)}`;
  }
}

export function startLiveBridge(state: EditorState, hooks: LiveBridgeHooks): LiveBridgeHandle {
  const param = new URLSearchParams(location.search).get("bridge");
  if (param === "off") {
    const noop: LiveBridgeHandle = {
      status: () => "off",
      connect: () => {},
      requestCatalog: () => {},
      requestProject: () => {},
      pushProject: () => {},
      catalog: () => [],
    };
    return noop;
  }
  // ?bridge= overrides; else the first registered mcp-ws sync plugin's URL; else fallback
  const url = param ?? state.defaultBridgeUrl ?? DEFAULT_URL;
  // an explicit ?bridge=ws://… URL opts into auto-connect; without it the bridge
  // stays off until the user opens it from the breadcrumb source selector
  const autoConnect = param !== null;
  const id = clientId();

  let ws: WebSocket | null = null;
  let status: BridgeStatus = "connecting";
  let lastSentRevision = -1;
  let applyingRemote = false;
  let stopped = false;
  let retryDelay = 1000;
  const feed: FeedEntry[] = [];
  let catalog: CatalogProject[] = [];
  const pendingRequests: string[] = []; // JSON frames queued while the socket is not OPEN

  function send(data: string): void {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(data);
    else pendingRequests.push(data);
  }

  const pill = () => document.getElementById("bridge-status");

  function log(dir: FeedEntry["dir"], text: string): void {
    feed.unshift({ t: Date.now(), dir, text });
    if (feed.length > 60) feed.pop();
    renderFeed();
  }

  function setStatus(s: BridgeStatus, detail?: string): void {
    status = s;
    hooks.onStatusChange?.(s);
    const el = pill();
    if (!el) return;
    // the ws chip lives in the breadcrumb and is only visible once a websocket was opened
    el.classList.toggle("hidden", s === "off");
    el.dataset.status = s;
    el.title =
      detail ??
      {
        off: "Live bridge off (?bridge=off)",
        connecting: `Connecting to ${url}…`,
        live: `Live sync with MCP bridge ${url} — click to re-sync`,
        unreachable: `Bridge at ${url} unreachable — retrying (file sync still works via export/import)`,
      }[s];
    const label = el.querySelector("span");
    if (label) label.textContent = { off: "offline", connecting: "…", live: "live", unreachable: "retry" }[s]!;
  }

  function sendSync(): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const msg = hooks.buildSync(id);
    if (msg) {
      ws.send(encodeMessage(msg));
      const n = msg.doc ? `${msg.doc.elements.length} el / ${msg.doc.relationships.length} rel` : "empty";
      log("out", `sent model-sync rev ${msg.revision} (${n})`);
    }
  }

  function connect(): void {
    if (stopped) return;
    setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      setStatus("unreachable");
      scheduleRetry();
      return;
    }
    ws = socket;

    socket.addEventListener("open", () => {
      retryDelay = 1000;
      ws!.send(encodeMessage(hello(id, "editor", navigator.userAgent.slice(0, 60))));
      log("sys", `connected to ${url} as ${id}`);
      for (const frame of pendingRequests.splice(0)) ws!.send(frame);
      lastSentRevision = -1; // force a full sync on (re)connect
      sendSync();
      setStatus("live");
    });

    socket.addEventListener("message", (ev) => {
      const decoded = decodeMessage(typeof ev.data === "string" ? ev.data : "");
      if (!decoded.ok) {
        log("in", `dropped invalid frame: ${decoded.error}`);
        return;
      }
      const msg = decoded.message;
      if ("origin" in msg && msg.origin === id) return; // our own echo
      if (msg.type === "model-sync") {
        const n = msg.doc ? `${msg.doc.elements.length} el / ${msg.doc.relationships.length} rel` : "empty";
        log("in", `model-sync from ${msg.origin} rev ${msg.revision} (${n})`);
        applyingRemote = true;
        try {
          hooks.applyRemote(msg);
          log("sys", `applied remote model “${msg.modelId ?? "—"}”`);
        } finally {
          applyingRemote = false;
        }
      } else if (msg.type === "catalog") {
        catalog = msg.projects;
        log(
          "in",
          `catalog: ${msg.projects.length} project(s), ${msg.projects.reduce((a, p) => a + p.models.length, 0)} model(s)`
        );
        hooks.onCatalog?.(msg.projects);
      } else if (msg.type === "project-sync") {
        log("in", `project-sync “${msg.project.name}” (${msg.project.models.length} models)`);
        try {
          hooks.onProjectSync?.(msg.project);
        } catch (e) {
          log("sys", `onProjectSync failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else if (msg.type === "project-push-result") {
        log("in", `project-push-result ${msg.projectId}: ${msg.ok ? "ok" : msg.errors.join("; ")}`);
        hooks.onProjectPushResult?.(msg);
      } else if (msg.type === "hello") {
        log("in", `bridge hello from ${msg.clientId}${msg.label ? ` (${msg.label})` : ""}`);
      } else if (msg.type === "ping") {
        ws!.send(encodeMessage({ type: "pong", origin: id }));
      }
    });

    socket.addEventListener("close", () => {
      if (ws === socket) ws = null;
      if (stopped) return;
      log("sys", "connection closed — retrying");
      setStatus(retryDelay > 8000 ? "unreachable" : "connecting");
      scheduleRetry();
    });

    socket.addEventListener("error", () => {
      log("sys", "socket error");
      // close follows; handled there
    });
  }

  function scheduleRetry(): void {
    setTimeout(() => {
      if (!stopped) connect();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 10000);
  }

  // --- live-feed popover ------------------------------------------------------

  let feedEl: HTMLElement | null = null;

  function renderFeed(): void {
    if (!feedEl) return;
    const rows =
      feed.length === 0
        ? `<div class="bridge-feed__empty">No bridge traffic yet.</div>`
        : feed
            .map(
              (f) => `<div class="bridge-feed__row bridge-feed__row--${f.dir}">
          <span class="bridge-feed__time">${new Date(f.t).toLocaleTimeString([], { hour12: false })}</span>
          <span class="bridge-feed__dir">${f.dir === "in" ? "↓" : f.dir === "out" ? "↑" : "•"}</span>
          <span class="bridge-feed__text">${f.text.replace(/</g, "&lt;")}</span>
        </div>`
            )
            .join("");
    feedEl.querySelector(".bridge-feed__list")!.innerHTML = rows;
  }

  function toggleFeed(): void {
    if (feedEl) {
      feedEl.remove();
      feedEl = null;
      return;
    }
    const p = pill();
    if (!p) return;
    const el = document.createElement("div");
    el.className = "bridge-feed popover";
    el.innerHTML = `<div class="bridge-feed__head">
        <span class="section-label">Live bridge</span>
        <span class="bridge-feed__url font-mono">${url}</span>
        <div class="flex-1"></div>
        <button class="btn !py-0.5 !px-2" data-resync title="Push the current model now">re-sync</button>
        <button class="tool-btn" data-close title="Close"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
      </div>
      <div class="bridge-feed__list"></div>`;
    document.body.append(el);
    const rect = p.getBoundingClientRect();
    el.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    // the chip sits in the appbar (top of the window): open the feed below it;
    // if it were at the bottom (status bar), open above it
    if (rect.top < window.innerHeight / 2) el.style.top = `${rect.bottom + 6}px`;
    else el.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
    feedEl = el;
    renderFeed();
    refreshIcons();
    el.querySelector("[data-close]")!.addEventListener("click", toggleFeed);
    el.querySelector("[data-resync]")!.addEventListener("click", () => {
      sendSync();
      log("sys", "manual re-sync");
    });
    document.addEventListener(
      "pointerdown",
      (ev) => {
        if (feedEl && !feedEl.contains(ev.target as Node) && ev.target !== p && !p.contains(ev.target as Node))
          toggleFeed();
      },
      { once: true }
    );
  }

  pill()?.addEventListener("click", () => {
    if (status === "live") toggleFeed();
    else {
      toggleFeed();
      connect();
    }
  });

  // broadcast local model changes (revision bumps on every mutation)
  state.subscribe(() => {
    if (applyingRemote || status !== "live") return;
    if (state.revision === lastSentRevision) return;
    lastSentRevision = state.revision;
    sendSync();
  });

  if (autoConnect) {
    setStatus("connecting");
    log("sys", `bridge auto-connect to ${url} (?bridge=off to disable)`);
    connect();
  } else {
    status = "off";
    log("sys", `bridge off — open the MCP source in the breadcrumb to connect to ${url}`);
  }

  return {
    status: () => status,
    connect: () => {
      if (!ws || ws.readyState === WebSocket.CLOSED) connect();
    },
    requestCatalog: () => {
      log("out", "request catalog");
      send(encodeMessage({ type: "request", origin: id, kind: "catalog" }));
      if (!(ws && ws.readyState === WebSocket.OPEN)) connect();
    },
    requestProject: (projectId) => {
      log("out", `request project ${projectId}`);
      send(encodeMessage({ type: "request", origin: id, kind: "project", projectId }));
      if (!(ws && ws.readyState === WebSocket.OPEN)) connect();
    },
    pushProject: (project) => {
      log("out", `push project ${project.id}`);
      send(encodeMessage({ type: "project-push", origin: id, project }));
      if (!(ws && ws.readyState === WebSocket.OPEN)) connect();
    },
    catalog: () => catalog,
  };
}
