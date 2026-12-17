import type { Diagnostic } from "@repo/core";
import { ManifestSchema, type Manifest } from "./manifest";

export type Tier = "declarative" | "sandboxed" | "trusted";
export const KNOWN_CONTRIBUTIONS = [
  "metamodels",
  "constraints",
  "notations",
  "viewpoints",
  "layouts",
  "importers",
  "exporters",
  "steps",
  "workflows",
  "storage",
  "canvases",
  "editors",
  "sync",
] as const;
export const SUPPORTED_API_VERSIONS: readonly number[] = [1];

export interface ManifestAnalysis {
  requiredTier: Tier;
  diagnostics: Diagnostic[];
}

export function analyzeManifest(m: Manifest): ManifestAnalysis {
  const diagnostics: Diagnostic[] = [];
  const add = (severity: Diagnostic["severity"], code: string, message: string, path: (string | number)[]) =>
    diagnostics.push({ code, severity, message, path });

  if (!SUPPORTED_API_VERSIONS.includes(m.apiVersion))
    add("error", "plugin.unsupported-api", `apiVersion ${m.apiVersion} is not supported by this host`, ["apiVersion"]);

  for (const key of Object.keys(m.contributes))
    if (!(KNOWN_CONTRIBUTIONS as readonly string[]).includes(key))
      add("warning", "plugin.unknown-contribution", `Unknown contribution point "${key}" ignored`, [
        "contributes",
        key,
      ]);

  // unique local ids per kind
  for (const kind of KNOWN_CONTRIBUTIONS) {
    const seen = new Set<string>();
    (m.contributes[kind] as { id: string }[]).forEach((c, i) => {
      if (seen.has(c.id))
        add("error", "plugin.duplicate-id", `Duplicate ${kind} id "${c.id}"`, ["contributes", kind, i, "id"]);
      seen.add(c.id);
    });
  }

  const c = m.contributes;
  const codeConstraints = c.constraints.filter((x) => "code" in x);
  const needsModule =
    c.importers.length + c.exporters.length + c.layouts.length + c.steps.length + codeConstraints.length > 0;

  if (needsModule && !m.main)
    add("error", "plugin.missing-main", `Contributes handlers but declares no "main" module`, ["main"]);
  if (!needsModule && m.main)
    add("warning", "plugin.unused-main", `"main" is declared but no contribution needs code`, ["main"]);

  // net capability is only meaningful with code
  if (m.capabilities["net.fetch"] && !m.main)
    add("error", "plugin.capability-without-code", `"net.fetch" requested by a declarative plugin`, [
      "capabilities",
      "net.fetch",
    ]);

  const requiredTier: Tier = codeConstraints.length > 0 ? "trusted" : m.main ? "sandboxed" : "declarative";

  return { requiredTier, diagnostics };
}

export function parseManifest(json: unknown) {
  return ManifestSchema.safeParse(json);
}
