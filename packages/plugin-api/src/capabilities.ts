import * as z from "zod";

/** Closed set. Absent = not granted. Anything not listed here doesn't exist. */
export const CapabilitiesSchema = z.strictObject({
  "net.fetch": z.strictObject({ hosts: z.array(z.string().min(1)).min(1) }).optional(),
  "storage": z.literal(true).optional(),   // plugin-scoped key/value store
  // reserved, not honoured in v1: "model.write" (for interactive commands)
});
export type Capabilities = z.infer<typeof CapabilitiesSchema>;

