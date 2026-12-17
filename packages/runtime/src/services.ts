import type { Capabilities, HandlerContext, PluginStorage } from "@repo/plugin-api";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogSink = (pluginId: string, level: LogLevel, msg: string, data?: unknown) => void;

export interface KeyValueStore {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface RawFetchInit { method: string; headers: [string, string][]; body?: ArrayBuffer }
export interface RawFetchResponse { status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer }
export type RawFetch = (url: string, init: RawFetchInit) => Promise<RawFetchResponse>;

export interface HostServices {
  readonly pluginId: string;
  log: (level: LogLevel, msg: string, data?: unknown) => void;
  fetch?: RawFetch;
  storage?: PluginStorage;
}

export function hostAllowed(hostname: string, patterns: readonly string[]): boolean {
  return patterns.some((p) =>
    p.startsWith("*.") ? hostname.endsWith(p.slice(1)) && hostname.length > p.length - 1 : hostname === p,
  );
}

export function createServices(
  pluginId: string,
  granted: Capabilities,
  env: { log: LogSink; kv: KeyValueStore; maxResponseBytes?: number },
): HostServices {
  const services: HostServices = {
    pluginId,
    log: (level, msg, data) => env.log(pluginId, level, msg, data),
  };

  const net = granted["net.fetch"];
  if (net) {
    const max = env.maxResponseBytes ?? 50 * 1024 * 1024;
    services.fetch = async (rawUrl, init) => {
      const url = new URL(rawUrl);
      if (url.protocol !== "https:" || url.username || url.password || !hostAllowed(url.hostname, net.hosts))
        throw new Error(`net.fetch: "${url.origin}" is not in this plugin's granted hosts`);
      // redirect:"error" so a redirect can't escape the allowlist
      const res = await fetch(url, { method: init.method, headers: init.headers, body: init.body, redirect: "error", credentials: "omit" });
      const body = await res.arrayBuffer();
      if (body.byteLength > max) throw new Error(`net.fetch: response exceeds ${max} bytes`);
      return { status: res.status, statusText: res.statusText, headers: [...res.headers], body };
    };
  }

  if (granted.storage) {
    const k = (key: string) => `plugin:${pluginId}:${key}`;
    services.storage = {
      get: (key) => env.kv.get(k(key)),
      set: (key, value) => env.kv.set(k(key), value),
      delete: (key) => env.kv.delete(k(key)),
    };
  }
  return services;
}

export function buildContext(
  s: HostServices,
  signal: AbortSignal,
  progress: HandlerContext["progress"],
  toFetch: (raw: RawFetch) => typeof fetch,
): HandlerContext {
  return {
    pluginId: s.pluginId,
    log: {
      debug: (m, d) => s.log("debug", m, d),
      info: (m, d) => s.log("info", m, d),
      warn: (m, d) => s.log("warn", m, d),
      error: (m, d) => s.log("error", m, d),
    },
    signal,
    progress,
    ...(s.fetch ? { fetch: toFetch(s.fetch) } : {}),
    ...(s.storage ? { storage: s.storage } : {}),
  };
}

