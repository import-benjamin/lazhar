import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

export interface ToolButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  icon?: string;
  label?: string;
  badge?: number | string;
  loading?: boolean;
  class?: string;
}

/** Compact canvas/tool rail button with active, badge, and loading states. */
export function ToolButton(props: ToolButtonProps) {
  const rest = omit(props, "active", "icon", "label", "badge", "loading", "class", "children");

  return (
    <button
      {...rest}
      disabled={props.loading ? true : props.disabled}
      class={`tool-btn ${props.active ? "active" : ""} ${props.loading ? "is-loading" : ""} ${props.class ?? ""}`.trim()}
      title={props.title ?? props.label}
      aria-label={props["aria-label"] ?? props.label}
      aria-pressed={props.active ? "true" : "false"}
      aria-busy={props.loading ? "true" : undefined}
    >
      {props.loading ? (
        <Icon name="loader-circle" size={16} class="ui-spinner" />
      ) : props.icon ? (
        <Icon name={props.icon} size={16} />
      ) : (
        props.children
      )}
      <ShowBadge badge={props.badge} />
    </button>
  );
}

function ShowBadge(props: { badge?: number | string }) {
  return props.badge !== undefined ? <span class="tool-btn__badge">{props.badge}</span> : null;
}
