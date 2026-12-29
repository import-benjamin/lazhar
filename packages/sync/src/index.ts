import { z } from "zod";
import { ModelDocSchema, ProjectDocSchema } from "@repo/store";

/**
 * Lazhar live-sync protocol (v1).
 *
 * One message format crosses the editor (browser) ↔ MCP bridge (local
 * WebSocket) boundary. The transport is a plain WebSocket carrying one JSON
 * message per frame. Zod validates at the boundary; both sides are otherwise
 * plain data.
 *
 * Sync model: last-writer-wins on whole-model snapshots. A client sends a
 * `model-sync` whenever its active model changed (or on connect); receivers
 * replace the model wholesale. Element ids are caller-supplied, so a
 * snapshot replace is idempotent and needs no operational transform.
 */

export const PROTOCOL_VERSION = 1;

export const ViewStateSchema = z.object({
  positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
  viewport: z.object({ x: z.number(), y: z.number(), scale: z.number() }),
});
export type ViewState = z.infer<typeof ViewStateSchema>;

/** Handshake: sent once by each side right after the socket opens. */
export const HelloMessageSchema = z.object({
  type: z.literal("hello"),
  protocol: z.literal(PROTOCOL_VERSION),
  /** Stable id of the sending client; echoed as `origin` on its messages. */
  clientId: z.string().min(1),
  role: z.enum(["editor", "mcp"]),
  label: z.string().optional(),
});

/** Full or partial model state. `modelId` null means "no active model". */
export const ModelSyncMessageSchema = z.object({
  type: z.literal("model-sync"),
  /** clientId of the sender — receivers ignore their own echoes. */
  origin: z.string().min(1),
  projectId: z.string().nullable(),
  modelId: z.string().nullable(),
  /** Manifest-contribution key of the metamodel (e.g. "network-lite"). */
  metamodelKey: z.string().min(1),
  doc: ModelDocSchema.nullable(),
  view: ViewStateSchema.optional(),
  /** Sender-local monotonic counter; useful for debugging and ordering. */
  revision: z.number().int().nonnegative(),
});

export const PingMessageSchema = z.object({ type: z.literal("ping"), origin: z.string().min(1) });
export const PongMessageSchema = z.object({ type: z.literal("pong"), origin: z.string().min(1) });
export const ByeMessageSchema = z.object({ type: z.literal("bye"), origin: z.string().min(1) });

// --- catalog: what the MCP side has in memory / on disk ----------------------

export const CatalogProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  updatedAt: z.string(),
  models: z.array(z.object({
    id: z.string().min(1),
    name: z.string(),
    metamodelId: z.string(),
    metamodelLabel: z.string(),
    elements: z.number().int().nonnegative(),
    relationships: z.number().int().nonnegative(),
    /** Where to fetch the metamodel JSON — lets editors lazy-load it on open. */
    metamodelUrl: z.string().optional(),
  })),
});
export type CatalogProject = z.infer<typeof CatalogProjectSchema>;

/** Bridge → editor: the full project catalog (all projects the bridge can open). */
export const CatalogMessageSchema = z.object({
  type: z.literal("catalog"),
  origin: z.string().min(1),
  projects: z.array(CatalogProjectSchema),
});

/** Bridge → editor: one full project document (models + views). */
export const ProjectSyncMessageSchema = z.object({
  type: z.literal("project-sync"),
  origin: z.string().min(1),
  project: ProjectDocSchema,
});

export const ProjectPushMessageSchema = z.object({
  type: z.literal("project-push"),
  origin: z.string().min(1),
  project: ProjectDocSchema,
});

export const ProjectPushResultSchema = z.object({
  type: z.literal("project-push-result"),
  origin: z.string().min(1),
  projectId: z.string().min(1),
  ok: z.boolean(),
  errors: z.array(z.string()),
});

/** Editor → bridge: ask for the catalog or one project. */
export const RequestMessageSchema = z.object({
  type: z.literal("request"),
  origin: z.string().min(1),
  kind: z.enum(["catalog", "project"]),
  projectId: z.string().optional(),
});

export const SyncMessageSchema = z.discriminatedUnion("type", [
  HelloMessageSchema,
  ModelSyncMessageSchema,
  CatalogMessageSchema,
  ProjectSyncMessageSchema,
  ProjectPushMessageSchema,
  ProjectPushResultSchema,
  RequestMessageSchema,
  PingMessageSchema,
  PongMessageSchema,
  ByeMessageSchema,
]);

export type HelloMessage = z.infer<typeof HelloMessageSchema>;
export type ModelSyncMessage = z.infer<typeof ModelSyncMessageSchema>;
export type CatalogMessage = z.infer<typeof CatalogMessageSchema>;
export type ProjectSyncMessage = z.infer<typeof ProjectSyncMessageSchema>;
export type ProjectPushMessage = z.infer<typeof ProjectPushMessageSchema>;
export type ProjectPushResultMessage = z.infer<typeof ProjectPushResultSchema>;
export type RequestMessage = z.infer<typeof RequestMessageSchema>;
export type SyncMessage = z.infer<typeof SyncMessageSchema>;

export type DecodeResult = { ok: true; message: SyncMessage } | { ok: false; error: string };

/** Serialize a message for one WebSocket frame. */
export function encodeMessage(msg: SyncMessage): string {
  return JSON.stringify(msg);
}

/** Parse and validate one inbound frame. Never throws. */
export function decodeMessage(raw: string): DecodeResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  const parsed = SyncMessageSchema.safeParse(json);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid message" };
  return { ok: true, message: parsed.data };
}

/** Build the handshake for a client. */
export function hello(clientId: string, role: "editor" | "mcp", label?: string): HelloMessage {
  return { type: "hello", protocol: PROTOCOL_VERSION, clientId, role, label };
}

/** Build a model-sync frame. */
export function modelSync(args: {
  origin: string;
  projectId: string | null;
  modelId: string | null;
  metamodelKey: string;
  doc: z.infer<typeof ModelDocSchema> | null;
  view?: ViewState;
  revision: number;
}): ModelSyncMessage {
  return { type: "model-sync", ...args };
}
