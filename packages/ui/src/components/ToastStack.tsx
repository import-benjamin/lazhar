import { For, Show, createSignal, onCleanup } from "solid-js";
import { Icon } from "./Icon";

export type ToastKind = "info" | "success" | "warning" | "error";

export interface ToastItem {
  id: number;
  msg: string;
  kind: ToastKind;
  out?: boolean;
  title?: string;
  duration?: number;
}

export interface ToastStackProps {
  items: readonly ToastItem[];
  onDismiss?: (id: number) => void;
  position?: "top-right" | "bottom-right" | "bottom-center";
  class?: string;
}

const TOAST_ICONS: Record<ToastKind, string> = {
  info: "info",
  success: "circle-check",
  warning: "triangle-alert",
  error: "circle-alert",
};

export function Toast(props: { item: ToastItem; onDismiss?: (id: number) => void }) {
  return (
    <div
      class={`toast toast-${props.item.kind} ${props.item.out ? "out" : ""}`.trim()}
      role={props.item.kind === "error" ? "alert" : "status"}
      aria-live={props.item.kind === "error" ? "assertive" : "polite"}
    >
      <Icon name={TOAST_ICONS[props.item.kind]} size={16} class="toast__icon" />
      <div class="toast__copy">
        <Show when={props.item.title}>
          <div class="toast__title">{props.item.title}</div>
        </Show>
        <div class="toast__message">{props.item.msg}</div>
      </div>
      <Show when={props.onDismiss}>
        <button
          type="button"
          class="toast__close"
          aria-label="Dismiss notification"
          onClick={() => props.onDismiss?.(props.item.id)}
        >
          <Icon name="x" size={14} />
        </button>
      </Show>
    </div>
  );
}

/** Positioned toast viewport with animated manual dismissal. */
export function ToastStack(props: ToastStackProps) {
  const [dismissed, setDismissed] = createSignal<ReadonlySet<number>>(new Set());
  const [exiting, setExiting] = createSignal<ReadonlySet<number>>(new Set());
  const exitTimers = new Map<number, ReturnType<typeof setTimeout>>();

  onCleanup(() => {
    for (const timer of exitTimers.values()) clearTimeout(timer);
  });

  const visibleItems = () =>
    props.items
      .filter((item) => !dismissed().has(item.id))
      .map((item) => (exiting().has(item.id) ? { ...item, out: true } : item));
  const dismiss = (id: number) => {
    if (exiting().has(id)) return;
    setExiting((previous) => new Set(previous).add(id));
    props.onDismiss?.(id);
    const timer = setTimeout(() => {
      setDismissed((previous) => new Set(previous).add(id));
      setExiting((previous) => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      exitTimers.delete(id);
    }, 180);
    exitTimers.set(id, timer);
  };

  return (
    <div class={`toast-stack toast-stack--${props.position ?? "bottom-center"} ${props.class ?? ""}`.trim()}>
      <For each={visibleItems()} keyed={false}>
        {(item) => <Toast item={item()} onDismiss={dismiss} />}
      </For>
    </div>
  );
}
