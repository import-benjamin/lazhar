/// <reference lib="webworker" />
import type { PluginModule } from "@repo/plugin-api";
import { toFetch } from "../bridge";
import { buildContext, type HostServices, type RawFetch } from "../services";
import { shapeOf } from "../types";
import type { FromWorker, RpcOp, ToWorker } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromWorker) => scope.postMessage(m);

// Remove ambient authority BEFORE any plugin code loads. Defense in depth only;
// the real boundary is the CSP on the plugin script's origin.
for (const name of [
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport",
  "indexedDB", "caches", "BroadcastChannel", "SharedWorker", "Worker",
]) {
  try { Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false }); } catch { /* already locked */ }
}

let mod: PluginModule | undefined;
let pluginId = "";
let has = { fetch: false, storage: false };
const running = new Map<number, AbortController>();
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let rpcSeq = 0;

const rpc = <T>(op: RpcOp, args: unknown[]) =>
  new Promise<T>((resolve, reject) => {
    const id = ++rpcSeq;
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    post({ t: "rpc", id, op, args });
  });

const services = (): HostServices => ({
  pluginId,
  log: (level, msg, data) => post({ t: "log", level, msg, data }),
  fetch: has.fetch ? ((url, init) => rpc("fetch", [url, init])) as RawFetch : undefined,
  storage: has.storage
    ? {
        get: (k) => rpc("storage.get", [k]),
        set: (k, v) => rpc("storage.set", [k, v]),
        delete: (k) => rpc("storage.delete", [k]),
      }
    : undefined,
});

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.t) {
    case "init":
      pluginId = m.pluginId; has = m.has;
      try {
        mod = (await import(/* @vite-ignore */ m.moduleUrl)).default as PluginModule;
        post({ t: "ready", shape: shapeOf(mod) });
      } catch (err) {
        post({ t: "init-error", message: err instanceof Error ? err.message : String(err) });
      }
      return;

    case "cancel":
      running.get(m.id)?.abort();
      return;

    case "rpc-result": {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (w) {
        if (m.ok) w.resolve(m.value);
        else w.reject(new Error(m.error));
      }
      return;
    }

    case "call": {
      const ac = new AbortController();
      running.set(m.id, ac);
      try {
        const group = (mod as unknown as Record<string, Record<string, Record<string, unknown>>>)[m.kind];
        const fn = group?.[m.handlerId]?.[m.method];
        if (typeof fn !== "function") throw new Error(`No handler ${m.kind}/${m.handlerId}.${m.method}`);
        const ctx = buildContext(services(), ac.signal, (f, msg) => post({ t: "progress", id: m.id, fraction: f, message: msg }), toFetch);
        const value = await (fn as (...a: unknown[]) => unknown).apply(group![m.handlerId]!, [...m.args, ctx]);
        post({ t: "result", id: m.id, ok: true, value });
      } catch (err) {
        const error = err instanceof Error ? { message: err.message, stack: err.stack } : { message: String(err) };
        post({ t: "result", id: m.id, ok: false, error });   // also covers DataCloneError from a non-cloneable return
      } finally {
        running.delete(m.id);
      }
    }
  }
};

