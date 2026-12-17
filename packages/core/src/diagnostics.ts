export type Severity = "error" | "warning" | "info";
export type Path = (string | number)[];

export interface Diagnostic {
  /** Stable machine-readable code, e.g. "metamodel.unknown-ref". */
  code: string;
  severity: Severity;
  message: string;
  /** Location inside a document. */
  path?: Path;
  /** Location inside a model. */
  subject?: { kind: "element" | "relationship"; id: string };
  /** Producer of this diagnostic: a subsystem ("metamodel", "workflow") or plugin id. */
  source?: string;
}

export interface Ref {
  kind: "element" | "relationship";
  id: string;
}

export type Result<T> =
  | { ok: true; value: T; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };

export const hasErrors = (d: readonly Diagnostic[]) => d.some((x) => x.severity === "error");

export function zodIssuesToDiagnostics(
  issues: readonly { code: string; message: string; path: PropertyKey[] }[],
): Diagnostic[] {
  return issues.map((i) => ({
    code: `schema.${i.code}`,
    severity: "error" as const,
    message: i.message,
    path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
  }));
}
