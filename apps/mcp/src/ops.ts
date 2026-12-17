import { z } from "zod";

/**
 * Zod schema for the kernel's serializable ModelOp, used at the MCP trust
 * boundary (tools/call arguments are untrusted JSON-RPC input).
 */

const props = z.record(z.string(), z.unknown()).optional();

export const ModelOpSchema: z.ZodType<import("@repo/core").ModelOp> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("addElement"), id: z.string().min(1), typeId: z.string().min(1), name: z.string() }),
    z.object({ type: z.literal("removeElement"), id: z.string().min(1) }),
    z.object({ type: z.literal("renameElement"), id: z.string().min(1), name: z.string() }),
    z.object({ type: z.literal("setProperty"), elementId: z.string().min(1), propertyId: z.string().min(1), value: z.unknown() }),
    z.object({
      type: z.literal("connect"),
      id: z.string().min(1),
      typeId: z.string().min(1),
      source: z.string().min(1),
      target: z.string().min(1),
      properties: props,
    }),
    z.object({ type: z.literal("disconnect"), id: z.string().min(1) }),
    z.object({ type: z.literal("batch"), ops: z.array(ModelOpSchema) }),
  ]),
);
