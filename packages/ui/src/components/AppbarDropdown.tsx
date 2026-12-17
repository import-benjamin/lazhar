import { For, Show, createEffect, createSignal, omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";
import type { ButtonVariant } from "./Button";

export interface DropdownItem {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  shortcut?: string;
  selected?: boolean;
  disabled?: boolean;
  danger?: boolean;
}

export interface AppbarDropdownProps extends Omit<
  JSX.ButtonHTMLAttributes<HTMLButtonElement>,
  "onClick" | "onKeyDown" | "onSelect"
> {
  items: readonly DropdownItem[];
  label: string;
  icon?: string;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelect?: (item: DropdownItem) => void;
  align?: "start" | "end";
  variant?: ButtonVariant;
  class?: string;
}

let dropdownCount = 0;

/** App bar menu button with keyboard navigation, outside-click dismissal, and motion. */
export function AppbarDropdown(props: AppbarDropdownProps) {
  const rest = omit(
    props,
    "items",
    "label",
    "icon",
    "open",
    "defaultOpen",
    "onOpenChange",
    "onSelect",
    "align",
    "variant",
    "class",
    "children"
  );
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(props.defaultOpen ?? false);
  const isOpen = () => props.open ?? uncontrolledOpen();
  const generatedId = `appbar-dropdown-${++dropdownCount}`;
  const menuId = () => (props.id ? `${props.id}-menu` : generatedId);
  let root: HTMLDivElement | undefined;
  let menu: HTMLDivElement | undefined;
  let triggerButton: HTMLButtonElement | undefined;

  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    props.onOpenChange?.(next);
  };
  const focusItem = (index: number) => {
    const buttons = menu?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    if (!buttons?.length) return;
    const target = Math.max(0, Math.min(index, buttons.length - 1));
    buttons[target]?.focus();
  };
  const openAndFocus = (index = 0) => {
    setOpen(true);
    queueMicrotask(() => focusItem(index));
  };
  const closeAndFocus = () => {
    setOpen(false);
    queueMicrotask(() => triggerButton?.focus());
  };
  const select = (item: DropdownItem) => {
    if (item.disabled) return;
    setOpen(false);
    props.onSelect?.(item);
    queueMicrotask(() => triggerButton?.focus());
  };

  createEffect(
    () => isOpen(),
    (open) => {
      if (!open) return;
      const onPointerDown = (event: PointerEvent) => {
        if (root && event.target instanceof Node && !root.contains(event.target)) setOpen(false);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closeAndFocus();
        }
      };
      document.addEventListener("pointerdown", onPointerDown);
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown);
        document.removeEventListener("keydown", onKeyDown);
      };
    }
  );

  const onMenuKeyDown = (event: KeyboardEvent) => {
    const buttons = Array.from(menu?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem((current + 1 + buttons.length) % Math.max(buttons.length, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusItem((current - 1 + buttons.length) % Math.max(buttons.length, 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      focusItem(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusItem(buttons.length - 1);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const variantClass = () =>
    props.variant === "solid" ? "btn btn-solid" : props.variant === "slim" ? "btn-slim" : "btn";

  return (
    <div
      class="appbar-dropdown"
      ref={(element) => {
        root = element;
      }}
    >
      <button
        {...rest}
        ref={(element) => {
          triggerButton = element;
        }}
        type="button"
        class={`${variantClass()} appbar-dropdown__trigger ${props.class ?? ""}`.trim()}
        aria-haspopup="menu"
        aria-expanded={isOpen() ? "true" : "false"}
        aria-controls={menuId()}
        onClick={() => setOpen(!isOpen())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            openAndFocus(event.key === "ArrowDown" ? 0 : Number.MAX_SAFE_INTEGER);
          }
        }}
      >
        {props.icon ? <Icon name={props.icon} size={15} class="appbar-dropdown__icon" /> : null}
        <span class="appbar-dropdown__label">{props.label}</span>
        <Icon name="chevron-down" size={14} class={`appbar-dropdown__chevron ${isOpen() ? "open" : ""}`} />
      </button>
      <Show when={isOpen()}>
        <div
          id={menuId()}
          class={`appbar-dropdown__menu appbar-dropdown__menu--${props.align ?? "start"}`}
          role="menu"
          aria-label={props.label}
          ref={(element) => {
            menu = element;
          }}
          onKeyDown={onMenuKeyDown}
        >
          <Show when={props.items.length > 0} fallback={<div class="appbar-dropdown__empty">No options available</div>}>
            <For each={props.items}>
              {(item) => (
                <button
                  type="button"
                  role="menuitem"
                  class={`appbar-dropdown__item ${item.selected ? "selected" : ""} ${item.danger ? "danger" : ""}`.trim()}
                  disabled={item.disabled}
                  onClick={() => select(item)}
                >
                  {item.icon ? <Icon name={item.icon} size={15} class="appbar-dropdown__item-icon" /> : null}
                  <span class="appbar-dropdown__item-copy">
                    <span class="appbar-dropdown__item-label">{item.label}</span>
                    {item.description ? (
                      <span class="appbar-dropdown__item-description">{item.description}</span>
                    ) : null}
                  </span>
                  {item.shortcut ? <kbd class="appbar-dropdown__shortcut">{item.shortcut}</kbd> : null}
                  {item.selected ? <Icon name="check" size={14} class="appbar-dropdown__check" /> : null}
                </button>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
}
