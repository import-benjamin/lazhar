import type { Diagnostic } from "@repo/core";
import type { Manifest } from "@repo/plugin-api";
import { REQUIRED_METHODS, type HandlerKind, type ModuleShape } from "./types";

export function verifyExports(m: Manifest, shape: ModuleShape): Diagnostic[] {
  const out: Diagnostic[] = [];
  const add = (severity: Diagnostic["severity"], code: string, message: string) =>
    out.push({ code, severity, message, source: m.id });

  const declared: Record<HandlerKind, string[]> = {
    importers: m.contributes.importers.map((c) => c.id),
    exporters: m.contributes.exporters.map((c) => c.id),
    layouts: m.contributes.layouts.map((c) => c.id),
    steps: m.contributes.steps.map((c) => c.id),
    constraints: m.contributes.constraints.filter((c) => "code" in c).map((c) => c.id),
  };

  for (const kind of Object.keys(declared) as HandlerKind[]) {
    const exported = shape[kind];
    for (const id of declared[kind]) {
      const methods = exported[id];
      if (!methods) { add("error", "plugin.missing-handler", `Manifest declares ${kind}/${id} but the module does not export it`); continue; }
      for (const req of REQUIRED_METHODS[kind])
        if (!methods.includes(req)) add("error", "plugin.missing-method", `${kind}/${id} must implement "${req}()"`);
    }
    for (const id of Object.keys(exported))
      if (!declared[kind].includes(id)) add("warning", "plugin.undeclared-handler", `Module exports ${kind}/${id} which the manifest does not declare; ignored`);
  }
  return out;
}

