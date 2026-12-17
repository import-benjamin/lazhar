import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";

export interface ToolbarProps extends JSX.HTMLAttributes<HTMLDivElement> {
  label?: string;
  class?: string;
}

/** Accessible grouping for editor commands. */
export function Toolbar(props: ToolbarProps) {
  const rest = omit(props, "label", "class", "children");
  return (
    <div
      {...rest}
      role="toolbar"
      aria-label={props["aria-label"] ?? props.label ?? "Editor toolbar"}
      class={`toolbar ${props.class ?? ""}`.trim()}
    >
      {props.children}
    </div>
  );
}

export function ToolbarDivider(props: { class?: string }) {
  return <span class={`toolbar__divider ${props.class ?? ""}`.trim()} aria-hidden="true" />;
}
