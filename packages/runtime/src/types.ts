import type { PluginModule } from "@repo/plugin-api";

export type HandlerKind = "importers" | "exporters" | "layouts" | "steps" | "constraints";
export type AsyncKind = Exclude<HandlerKind, "constraints">;

export const REQUIRED_METHODS: Record<HandlerKind, readonly string[]> = {
  importers: ["import"],
  exporters: ["export"],
  layouts: ["layout"],
  steps: ["run"],
  constraints: ["affected", "check"],
};

/** kind -> handler id -> names of function-valued members. Plain data, so it can cross a worker. */
export type ModuleShape = Record<HandlerKind, Record<string, string[]>>;

export function shapeOf(mod: PluginModule): ModuleShape {
  const out = { importers: {}, exporters: {}, layouts: {}, steps: {}, constraints: {} } as ModuleShape;
  for (const kind of Object.keys(out) as HandlerKind[]) {
    const group = (mod as Record<string, Record<string, object> | undefined>)[kind] ?? {};
    for (const [id, handler] of Object.entries(group))
      out[kind][id] = Object.keys(handler).filter((k) => typeof (handler as Record<string, unknown>)[k] === "function");
  }
  return out;
}

export interface CallOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number, message?: string) => void;
  timeoutMs?: number;
}

export interface Invoker {
  /** Loads the module (spawning the worker if needed) and reports what it exports. */
  probe(): Promise<ModuleShape>;
  call(kind: AsyncKind, id: string, method: string, args: unknown[], opts?: CallOptions): Promise<unknown>;
  dispose(): void;
}
