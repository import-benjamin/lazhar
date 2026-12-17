import type { PluginModule } from "@repo/plugin-api";
import { PluginError } from "../errors";
import { toFetch } from "../bridge";
import { buildContext, type HostServices } from "../services";
import { shapeOf, type AsyncKind, type CallOptions, type Invoker, type ModuleShape } from "../types";

export class InProcessInvoker implements Invoker {
  private mod?: Promise<PluginModule>;

  constructor(
    private readonly load: () => Promise<PluginModule>,
    private readonly services: HostServices,
  ) {}

  /** Trusted tier only: the host needs the raw module to register sync code constraints. */
  loadModule(): Promise<PluginModule> { return (this.mod ??= this.load()); }

  async probe(): Promise<ModuleShape> { return shapeOf(await this.loadModule()); }

  async call(kind: AsyncKind, id: string, method: string, args: unknown[], opts: CallOptions = {}) {
    const mod = (await this.loadModule()) as Record<string, Record<string, Record<string, unknown>> | undefined>;
    const fn = mod[kind]?.[id]?.[method];
    if (typeof fn !== "function") throw new PluginError(this.services.pluginId, `No handler ${kind}/${id}.${method}`, "plugin.missing-handler");

    const ac = new AbortController();
    const onAbort = () => ac.abort(opts.signal?.reason);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const ctx = buildContext(this.services, ac.signal, (f, m) => opts.onProgress?.(f, m), toFetch);
      return await (fn as (...a: unknown[]) => unknown).apply(mod[kind]![id], [...args, ctx]);
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }

  dispose() { this.mod = undefined; }
}

