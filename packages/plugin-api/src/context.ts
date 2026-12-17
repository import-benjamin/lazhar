export interface Logger {
  debug(msg: string, data?: unknown): void;
  info(msg: string, data?: unknown): void;
  warn(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
}

export interface PluginStorage {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Built per invocation by the host. A field is absent unless the capability was GRANTED. */
export interface HandlerContext {
  readonly pluginId: string;
  readonly log: Logger;
  /** Cooperative cancellation; the worker proxy bridges this. */
  readonly signal: AbortSignal;
  readonly progress: (fraction: number, message?: string) => void;
  readonly fetch?: typeof fetch;        // net.fetch: allowlist enforced by the host
  readonly storage?: PluginStorage;     // storage
}

