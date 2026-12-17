import type { AsyncKind, ModuleShape } from "../types";
import type { LogLevel } from "../services";

export type RpcOp = "fetch" | "storage.get" | "storage.set" | "storage.delete";

export type ToWorker =
  | { t: "init"; pluginId: string; moduleUrl: string; has: { fetch: boolean; storage: boolean } }
  | { t: "call"; id: number; kind: AsyncKind; handlerId: string; method: string; args: unknown[] }
  | { t: "cancel"; id: number }
  | { t: "rpc-result"; id: number; ok: true; value: unknown }
  | { t: "rpc-result"; id: number; ok: false; error: string };

export type FromWorker =
  | { t: "ready"; shape: ModuleShape }
  | { t: "init-error"; message: string }
  | { t: "result"; id: number; ok: true; value: unknown }
  | { t: "result"; id: number; ok: false; error: { message: string; stack?: string } }
  | { t: "progress"; id: number; fraction: number; message?: string }
  | { t: "log"; level: LogLevel; msg: string; data?: unknown }
  | { t: "rpc"; id: number; op: RpcOp; args: unknown[] };

