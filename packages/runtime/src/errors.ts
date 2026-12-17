import type { Diagnostic, Result } from "@repo/core";

export class PluginError extends Error {
  constructor(
    readonly pluginId: string,
    message: string,
    readonly code = "plugin.handler-failed",
  ) {
    super(message);
  }
}

/** Plugin failures are user-visible diagnostics, never uncaught exceptions. */
export async function guard<T>(pluginId: string, qid: string, fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn(), diagnostics: [] };
  } catch (e) {
    const code = e instanceof PluginError ? e.code : "plugin.handler-failed";
    const message = e instanceof Error ? e.message : String(e);
    const d: Diagnostic = { code, severity: "error", message: `${qid}: ${message}`, source: pluginId };
    return { ok: false, diagnostics: [d] };
  }
}

