export interface BadgeProps {
  count: number | string;
  hasErrors?: boolean;
  class?: string;
}

/** Small numeric status badge used by diagnostics and toolbars. */
export function Badge(props: BadgeProps) {
  return <span class={`badge ${props.hasErrors ? "has-errors" : ""} ${props.class ?? ""}`.trim()}>{props.count}</span>;
}
