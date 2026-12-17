import { For, Show, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

export interface SidebarRailItem {
  id: string;
  label: string;
  icon: string;
  badge?: number | string;
  shortcut?: string;
  disabled?: boolean;
}

export interface SidebarRailProps {
  /** Brand, workspace, or other content displayed above the navigation items. */
  header?: JSX.Element;
  /** Optional compact header content shown while the rail is collapsed. */
  collapsedHeader?: JSX.Element;
  items: readonly SidebarRailItem[];
  activeId?: string | null;
  /** Additional independently controlled items, such as panel toggles. */
  activeIds?: readonly string[];
  onSelect?: (id: string) => void;
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  collapsible?: boolean;
  label?: string;
  class?: string;
  children?: JSX.Element;
}

/** Vertical editor navigation with an animated active indicator and tooltips. */
export function SidebarRail(props: SidebarRailProps) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = createSignal(props.defaultCollapsed ?? true);
  const collapsed = () => props.collapsed ?? uncontrolledCollapsed();
  const isActive = (id: string): boolean => props.activeId === id || Boolean(props.activeIds?.includes(id));
  const toggle = () => {
    const next = !collapsed();
    setUncontrolledCollapsed(next);
    props.onCollapsedChange?.(next);
  };

  return (
    <nav
      class={`sidebar-rail ${props.class ?? ""}`.trim()}
      data-collapsed={collapsed() ? "true" : "false"}
      aria-label={props.label ?? "Editor sidebar"}
    >
      <Show when={props.header}>
        <div class="sidebar-rail__header">
          <Show when={collapsed()} fallback={props.header}>
            {props.collapsedHeader ?? props.header}
          </Show>
        </div>
      </Show>
      <div class="sidebar-rail__items">
        <For each={props.items}>
          {(item) => (
            <button
              type="button"
              class={`sidebar-rail__item ${isActive(item.id) ? "active" : ""}`.trim()}
              data-sidebar-item={item.id}
              data-tooltip={collapsed() ? item.label : undefined}
              title={collapsed() ? item.label : undefined}
              aria-label={item.label}
              aria-current={props.activeId === item.id ? "page" : undefined}
              aria-pressed={props.activeIds?.includes(item.id) ? "true" : undefined}
              disabled={item.disabled}
              onClick={() => props.onSelect?.(item.id)}
            >
              <span class="sidebar-rail__icon">
                <Icon name={item.icon} size={17} />
              </span>
              <span class="sidebar-rail__label">{item.label}</span>
              <Show when={item.shortcut && !collapsed()}>
                <kbd class="sidebar-rail__shortcut">{item.shortcut}</kbd>
              </Show>
              <Show when={item.badge !== undefined}>
                <span class="sidebar-rail__badge">{item.badge}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <div class="sidebar-rail__footer">
        <Show when={props.children}>
          <div class="sidebar-rail__content">{props.children}</div>
        </Show>
        <Show when={props.collapsible}>
          <button
            type="button"
            class="sidebar-rail__collapse"
            aria-label={collapsed() ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={collapsed() ? "false" : "true"}
            onClick={toggle}
          >
            <Icon name={collapsed() ? "chevron-right" : "chevron-left"} size={15} />
            <span class="sidebar-rail__label">{collapsed() ? "Expand" : "Collapse"}</span>
          </button>
        </Show>
      </div>
    </nav>
  );
}
