import { createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { Badge, DiagnosticsList } from "@repo/ui";
import type { Diagnostic } from "@repo/core";

/**
 * Diagnostics tab — Solid-managed. `setDiagnostics` is the sync point called
 * from main's render pass; the pane and the header badge update fine-grained.
 */
const [diags, setDiags] = createSignal<Diagnostic[]>([]);
const [noModel, setNoModel] = createSignal(true);

export function setDiagnostics(list: Diagnostic[], sessionActive: boolean): void {
  setDiags(list);
  setNoModel(!sessionActive);
}

function DiagnosticsPane() {
  return (
    <DiagnosticsList
      items={diags()}
      emptyMessage={`Clean — no diagnostics. ${noModel() ? "Load a metamodel and create a model to get started." : ""}`}
    />
  );
}

export function mountDiagnostics(root: HTMLElement, badge: HTMLElement): void {
  render(() => <DiagnosticsPane />, root);
  render(
    () => <Badge count={diags().length} hasErrors={diags().some((diagnostic) => diagnostic.severity === "error")} />,
    badge
  );
}
