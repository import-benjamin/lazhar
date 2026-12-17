import { Show, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

export type PaneSide = "left" | "right" | "top" | "bottom";

export interface PaneProps {
  title?: string;
  subtitle?: string;
  /** Custom leading content for tabbed or compound pane headers. */
  header?: JSX.Element;
  actions?: JSX.Element;
  side?: PaneSide;
  collapsible?: boolean;
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  class?: string;
  children?: JSX.Element;
}

/**
 * Editor panel with an in-flow toggle that remains available while collapsed.
 * The body stays mounted and is hidden with the collapsed state, preserving
 * local UI state such as scroll position and uncontrolled fields.
 */
export function Pane(props: PaneProps) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = createSignal(props.defaultCollapsed ?? false);
  const collapsed = () => props.collapsed ?? uncontrolledCollapsed();
  const toggle = () => {
    const next = !collapsed();
    setUncontrolledCollapsed(next);
    props.onCollapsedChange?.(next);
  };
  const toggleLabel = () => `${collapsed() ? "Expand" : "Collapse"} ${props.title ?? "pane"}`;
  const toggleIcon = () => {
    if (props.side === "left") return collapsed() ? "chevron-right" : "chevron-left";
    if (props.side === "top") return collapsed() ? "chevron-down" : "chevron-up";
    if (props.side === "bottom") return collapsed() ? "chevron-up" : "chevron-down";
    return collapsed() ? "chevron-left" : "chevron-right";
  };

  return (
    <section
      class={`pane ${collapsed() ? "collapsed" : ""} ${props.class ?? ""}`.trim()}
      data-collapsed={collapsed() ? "true" : "false"}
      data-side={props.side ?? "right"}
    >
      <Show when={props.header || props.title || props.subtitle || props.actions || props.collapsible}>
        <header class="pane__header">
          <div class="pane__heading">
            <Show when={props.header}>
              <div class="pane__custom-header">{props.header}</div>
            </Show>
            <Show when={!props.header && !!(props.title || props.subtitle)}>
              <Show when={props.title}>
                <h2 class="pane__title">{props.title}</h2>
              </Show>
              <Show when={props.subtitle}>
                <p class="pane__subtitle">{props.subtitle}</p>
              </Show>
            </Show>
          </div>
          <div class="pane__actions">
            {props.actions}
            <Show when={props.collapsible}>
              <button
                type="button"
                class="pane__toggle"
                title={toggleLabel()}
                aria-label={toggleLabel()}
                aria-expanded={collapsed() ? "false" : "true"}
                onClick={toggle}
              >
                <Icon name={toggleIcon()} size={15} />
              </button>
            </Show>
          </div>
        </header>
      </Show>
      <div class="pane__body" hidden={collapsed()} aria-hidden={collapsed() ? "true" : "false"}>
        {props.children}
      </div>
    </section>
  );
}

export interface PaneSectionProps {
  title: string;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  actions?: JSX.Element;
  children?: JSX.Element;
}

/** Progressively disclosed group used inside inspector and settings panes. */
export function PaneSection(props: PaneSectionProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(props.defaultOpen ?? true);
  const open = () => props.open ?? uncontrolledOpen();
  const toggle = () => {
    const next = !open();
    setUncontrolledOpen(next);
    props.onOpenChange?.(next);
  };

  return (
    <section class="pane-section">
      <div class="pane-section__header">
        <button type="button" class="pane-section__trigger" aria-expanded={open() ? "true" : "false"} onClick={toggle}>
          <Icon name="chevron-right" size={14} class={`pane-section__chevron ${open() ? "open" : ""}`} />
          <span>{props.title}</span>
        </button>
        <Show when={props.actions}>
          <div class="pane-section__actions">{props.actions}</div>
        </Show>
      </div>
      <Show when={open()}>
        <div class="pane-section__body">{props.children}</div>
      </Show>
    </section>
  );
}
