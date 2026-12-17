import { ModelSession, type CompiledMetamodel, type Diagnostic, type ModelDoc } from "@repo/core";

/**
 * Validate a plain ModelDoc against a compiled metamodel by replaying its
 * contents into a fresh session in diagnose mode. Used by the hand-off
 * workflow's host environment.
 */
export function validateDoc(model: ModelDoc, compiled: CompiledMetamodel): Diagnostic[] {
  const s = new ModelSession({ metamodel: compiled });
  for (const e of model.elements) {
    s.apply({ type: "addElement", id: e.id, typeId: e.typeId, name: e.name }, "diagnose");
    for (const [pid, v] of Object.entries(e.properties ?? {}))
      s.apply({ type: "setProperty", elementId: e.id, propertyId: pid, value: v }, "diagnose");
  }
  for (const r of model.relationships)
    s.apply(
      {
        type: "connect",
        id: r.id,
        typeId: r.typeId,
        source: r.source,
        target: r.target,
        properties: r.properties as Record<string, unknown> | undefined,
      },
      "diagnose"
    );
  return s.validate();
}
