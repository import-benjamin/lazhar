import { createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { NotificationCenter, ToastStack, type NotificationItem, type ToastItem, type ToastKind } from "@repo/ui";

export type { ToastKind };

/**
 * Toast + notification-center bridge. `toast()` fires an ephemeral toast AND
 * appends to the persistent notification history shown in the slide-over
 * NotificationCenter. The presentational stacks live in @repo/ui.
 */
const [items, setItems] = createSignal<ToastItem[]>([]);
const [history, setHistory] = createSignal<NotificationItem[]>([]);
const [ncOpen, setNcOpen] = createSignal(false);
let nextId = 1;

const KIND_TITLE: Record<ToastKind, string> = {
  info: "Info",
  success: "Success",
  warning: "Warning",
  error: "Error",
};

export function toast(msg: string, kind: ToastKind = "info"): void {
  const id = nextId++;
  // keep at most 3 toasts on screen
  setItems((prev) => [...prev.slice(-2), { id, msg, kind, out: false }]);
  // persist in notification history (cap 100)
  setHistory((prev) =>
    [{ id, kind, title: KIND_TITLE[kind], message: msg, timestamp: Date.now(), read: false }, ...prev].slice(0, 100)
  );
  setTimeout(
    () => {
      setItems((prev) => prev.map((t) => (t.id === id ? { ...t, out: true } : t)));
      setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 180);
    },
    kind === "error" ? 3600 : 2400
  );
}

export function dismissToast(id: number): void {
  setItems((prev) => prev.map((item) => (item.id === id ? { ...item, out: true } : item)));
  setTimeout(() => setItems((prev) => prev.filter((item) => item.id !== id)), 180);
}

export function openNotificationCenter(): void {
  setNcOpen(true);
}

export function toggleNotificationCenter(): void {
  setNcOpen((v) => !v);
}

export function dismissNotification(id: number): void {
  setHistory((prev) => prev.filter((n) => n.id !== id));
}

export function markAllRead(): void {
  setHistory((prev) => prev.map((n) => ({ ...n, read: true })));
}

export function clearNotifications(): void {
  setHistory([]);
}

export function unreadCount(): number {
  return history().filter((n) => !n.read).length;
}

export function mountToasts(root: HTMLElement): void {
  render(() => <ToastStack items={items()} onDismiss={dismissToast} />, root);
}

/** Mount the slide-over notification center (call once at boot). */
export function mountNotificationCenter(root: HTMLElement): void {
  render(
    () => (
      <NotificationCenter
        items={history()}
        open={ncOpen()}
        onOpenChange={setNcOpen}
        onDismiss={dismissNotification}
        onMarkAllRead={markAllRead}
        onClear={clearNotifications}
      />
    ),
    root
  );
}
