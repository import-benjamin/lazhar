import { For, Show, createMemo, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";
import type { ToastKind } from "./ToastStack";

export interface NotificationItem {
  id: number;
  kind: ToastKind;
  title?: string;
  message: string;
  timestamp: number;
  read?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

export interface NotificationCenterProps {
  items: readonly NotificationItem[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onDismiss?: (id: number) => void;
  onMarkAllRead?: () => void;
  onClear?: () => void;
  class?: string;
  children?: JSX.Element;
}

const KIND_ICON: Record<ToastKind, string> = {
  info: "info",
  success: "circle-check",
  warning: "triangle-alert",
  error: "circle-alert",
};

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function groupLabel(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * Slide-over notification center with grouped history, read state, per-item
 * dismiss, mark-all-read and clear-all. Rendered as a fixed right-side panel
 * toggled by `open`; the trigger (bell) is supplied by the caller.
 */
export function NotificationCenter(props: NotificationCenterProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(false);
  const open = () => props.open ?? uncontrolledOpen();
  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    props.onOpenChange?.(next);
  };

  const unreadCount = createMemo(() => props.items.filter((n) => !n.read).length);

  const grouped = createMemo(() => {
    const groups = new Map<string, NotificationItem[]>();
    for (const item of props.items) {
      const label = groupLabel(item.timestamp);
      const list = groups.get(label) ?? [];
      list.push(item);
      groups.set(label, list);
    }
    return [...groups.entries()];
  });

  return (
    <>
      <Show when={open()}>
        <div
          class="nc-backdrop"
          aria-hidden="true"
          onClick={() => setOpen(false)}
        />
        <aside
          class={`notification-center ${props.class ?? ""}`.trim()}
          role="complementary"
          aria-label="Notification center"
        >
          <header class="nc__header">
            <div class="nc__title-row">
              <h2 class="nc__title">Notifications</h2>
              <Show when={unreadCount() > 0}>
                <span class="nc__unread-badge">{unreadCount()}</span>
              </Show>
            </div>
            <div class="nc__actions">
              <Show when={props.items.length > 0}>
                <button type="button" class="nc__action-btn" onClick={() => props.onMarkAllRead?.()} title="Mark all read">
                  <Icon name="check-check" size={14} />
                </button>
                <button type="button" class="nc__action-btn" onClick={() => props.onClear?.()} title="Clear all">
                  <Icon name="trash-2" size={14} />
                </button>
              </Show>
              <button
                type="button"
                class="nc__action-btn"
                onClick={() => setOpen(false)}
                aria-label="Close notification center"
                title="Close"
              >
                <Icon name="x" size={15} />
              </button>
            </div>
          </header>

          <div class="nc__body">
            <Show
              when={props.items.length > 0}
              fallback={
                <div class="nc__empty">
                  <Icon name="bell-off" size={24} class="nc__empty-icon" />
                  <p class="nc__empty-title">All quiet</p>
                  <p class="nc__empty-copy">Notifications from model validation, exports, and MCP bridge activity appear here.</p>
                </div>
              }
            >
              <For each={grouped()}>
                {([label, items]) => (
                  <section class="nc__group">
                    <h3 class="nc__group-label">{label}</h3>
                    <For each={items}>
                      {(item) => (
                        <article class={`nc-item nc-item--${item.kind} ${item.read ? "nc-item--read" : ""}`}>
                          <span class="nc-item__icon">
                            <Icon name={KIND_ICON[item.kind]} size={15} />
                          </span>
                          <div class="nc-item__copy">
                            <Show when={item.title}>
                              <div class="nc-item__title">{item.title}</div>
                            </Show>
                            <div class="nc-item__message">{item.message}</div>
                            <div class="nc-item__meta">
                              <span>{timeAgo(item.timestamp)}</span>
                              <Show when={item.actionLabel}>
                                <button
                                  type="button"
                                  class="nc-item__action"
                                  onClick={() => item.onAction?.()}
                                >
                                  {item.actionLabel}
                                </button>
                              </Show>
                            </div>
                          </div>
                          <Show when={!item.read}>
                            <span class="nc-item__dot" aria-label="Unread" />
                          </Show>
                          <button
                            type="button"
                            class="nc-item__dismiss"
                            aria-label="Dismiss notification"
                            onClick={() => props.onDismiss?.(item.id)}
                          >
                            <Icon name="x" size={13} />
                          </button>
                        </article>
                      )}
                    </For>
                  </section>
                )}
              </For>
            </Show>
          </div>
        </aside>
      </Show>
    </>
  );
}

/** Bell trigger button with unread badge — pairs with NotificationCenter. */
export function NotificationBell(props: {
  unreadCount: number;
  onClick?: () => void;
  active?: boolean;
  class?: string;
}) {
  return (
    <button
      type="button"
      class={`notif-bell ${props.active ? "active" : ""} ${props.class ?? ""}`.trim()}
      aria-label={`Notifications${props.unreadCount > 0 ? `, ${props.unreadCount} unread` : ""}`}
      title="Notifications"
      onClick={props.onClick}
    >
      <Icon name="bell" size={16} />
      <Show when={props.unreadCount > 0}>
        <span class="notif-bell__badge">{props.unreadCount > 99 ? "99+" : props.unreadCount}</span>
      </Show>
    </button>
  );
}
