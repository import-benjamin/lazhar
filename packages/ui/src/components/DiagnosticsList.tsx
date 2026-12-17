import { For, Show } from "solid-js";

export interface DiagnosticLike {
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
}

export interface DiagnosticsListProps {
  items: readonly DiagnosticLike[];
  emptyMessage?: string;
}

function severityClass(severity: DiagnosticLike["severity"]): string {
  return severity === "error"
    ? "text-theme-error border-theme-error"
    : severity === "warning"
      ? "text-theme-warning border-theme-warning"
      : "text-zinc-400 border-theme-accent";
}

/** Diagnostic rows, independent of the editor's state and data model. */
export function DiagnosticsList(props: DiagnosticsListProps) {
  return (
    <Show when={props.items.length > 0} fallback={<div class="text-[12px] text-zinc-600">{props.emptyMessage}</div>}>
      <div class="flex flex-col gap-px">
        <For each={props.items} keyed={false}>
          {(diagnostic) => (
            <div
              class={`flex items-baseline gap-3 border-l-2 ${severityClass(diagnostic().severity)} pl-3 py-1.5 bg-white/[0.015]`}
            >
              <span class="font-mono text-[10.5px] text-zinc-600 shrink-0">{diagnostic().code}</span>
              <span class="text-[12.5px] leading-snug">{diagnostic().message}</span>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}
