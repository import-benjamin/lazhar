import { PluginError } from "../errors";
import type { HostServices } from "../services";
import type { AsyncKind, CallOptions, Invoker, ModuleShape } from "../types";
import type { FromWorker, ToWorker } from "./protocol";

export interface WorkerLike {
  postMessage(m: ToWorker): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface WorkerInvokerConfig {
  services: HostServices;
  moduleUrl: string;
  workerUrl: string | URL;
  timeoutMs?: number;      // default 30s
  graceMs?: number;        // default 1s
  idleMs?: number;         // default 30s
  createWorker?: () => WorkerLike;   // injectable for tests
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
  onProgress?: CallOptions["onProgress"];
  cleanup(): void;
}

export class WorkerInvoker implements Invoker {
  private worker?: WorkerLike;
  private ready?: Promise<ModuleShape>;
  private seq = 0;
  private calls = new Map<number, Pending>();
  private zombies = new Set<number>();       // cancelled calls the worker hasn't acknowledged
  private idle?: ReturnType<typeof setTimeout>;

  constructor(private readonly cfg: WorkerInvokerConfig) {}

  probe() { return this.spawn(); }

  async call(kind: AsyncKind, handlerId: string, method: string, args: unknown[], opts: CallOptions = {}) {
    await this.spawn();
    clearTimeout(this.idle);
    const id = ++this.seq;
    const pid = this.cfg.services.pluginId;

    return new Promise<unknown>((resolve, reject) => {
      const timers: ReturnType<typeof setTimeout>[] = [];
      const onAbort = () => giveUp(new PluginError(pid, "Call aborted", "plugin.aborted"));
      const cleanup = () => { timers.forEach(clearTimeout); opts.signal?.removeEventListener("abort", onAbort); };

      const giveUp = (err: PluginError) => {
        if (!this.calls.delete(id)) return;
        cleanup();
        this.zombies.add(id);
        this.worker?.postMessage({ t: "cancel", id });
        timers.push(setTimeout(() => {
          if (this.zombies.has(id)) this.terminate(new PluginError(pid, "Worker unresponsive after cancel; terminated", "plugin.terminated"));
        }, this.cfg.graceMs ?? 1000));
        reject(err);
      };

      this.calls.set(id, { resolve, reject, onProgress: opts.onProgress, cleanup });
      timers.push(setTimeout(() => giveUp(new PluginError(pid, "Call timed out", "plugin.timeout")), opts.timeoutMs ?? this.cfg.timeoutMs ?? 30_000));
      if (opts.signal?.aborted) return onAbort();
      opts.signal?.addEventListener("abort", onAbort, { once: true });

      this.worker!.postMessage({ t: "call", id, kind, handlerId, method, args });
    });
  }

  dispose() { this.terminate(new PluginError(this.cfg.services.pluginId, "Plugin disposed", "plugin.disposed")); }

  // --- internals ---------------------------------------------------------

  private spawn(): Promise<ModuleShape> {
    if (this.ready) return this.ready;
    const { services, moduleUrl, workerUrl } = this.cfg;
    const w = this.cfg.createWorker?.() ?? (new Worker(workerUrl, { type: "module", name: `plugin:${services.pluginId}` }) as unknown as WorkerLike);
    this.worker = w;

    this.ready = new Promise<ModuleShape>((resolve, reject) => {
      this.onReady = { resolve, reject };
    });
    w.onmessage = (e) => this.onMessage(e.data);
    w.onerror = (e) => this.terminate(new PluginError(services.pluginId, e.message || "Worker error", "plugin.worker-error"));
    w.postMessage({ t: "init", pluginId: services.pluginId, moduleUrl, has: { fetch: !!services.fetch, storage: !!services.storage } });
    return this.ready;
  }
  private onReady?: { resolve(s: ModuleShape): void; reject(e: Error): void };

  private onMessage(m: FromWorker) {
    const pid = this.cfg.services.pluginId;
    switch (m.t) {
      case "ready": this.onReady?.resolve(m.shape); return;
      case "init-error": {
        const err = new PluginError(pid, `Module failed to load: ${m.message}`, "plugin.load-failed");
        this.onReady?.reject(err);
        this.terminate(err);
        return;
      }
      case "log": this.cfg.services.log(m.level, m.msg, m.data); return;
      case "progress": this.calls.get(m.id)?.onProgress?.(m.fraction, m.message); return;
      case "result": {
        this.zombies.delete(m.id);
        const p = this.calls.get(m.id);
        if (p) {
          this.calls.delete(m.id);
          p.cleanup();
          if (m.ok) p.resolve(m.value);
          else p.reject(new PluginError(pid, m.error.message));
        }
        this.maybeIdle();
        return;
      }
      case "rpc": void this.serveRpc(m); return;
    }
  }

  private async serveRpc(m: Extract<FromWorker, { t: "rpc" }>) {
    const s = this.cfg.services;
    try {
      let value: unknown;
      switch (m.op) {
        case "fetch":
          if (!s.fetch) throw new Error("net.fetch was not granted");
          value = await s.fetch(m.args[0] as string, m.args[1] as never); break;
        case "storage.get": value = await s.storage?.get(m.args[0] as string); break;
        case "storage.set": await s.storage?.set(m.args[0] as string, m.args[1]); break;
        case "storage.delete": await s.storage?.delete(m.args[0] as string); break;
      }
      if (m.op.startsWith("storage") && !s.storage) throw new Error("storage was not granted");
      this.worker?.postMessage({ t: "rpc-result", id: m.id, ok: true, value });
    } catch (e) {
      this.worker?.postMessage({ t: "rpc-result", id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  private maybeIdle() {
    if (this.calls.size || this.zombies.size) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.terminate(new PluginError(this.cfg.services.pluginId, "idle", "plugin.idle")), this.cfg.idleMs ?? 30_000);
  }

  private terminate(reason: Error) {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = undefined;
    this.zombies.clear();
    this.onReady?.reject(reason);
    for (const p of this.calls.values()) { p.cleanup(); p.reject(reason); }
    this.calls.clear();
  }
}

