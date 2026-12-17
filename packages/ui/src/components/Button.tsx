import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

export type ButtonVariant = "default" | "solid" | "slim";

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: string;
  trailingIcon?: string;
  loading?: boolean;
  class?: string;
}

/** Shared editor button with variants, icons, loading, and press feedback. */
export function Button(props: ButtonProps) {
  const rest = omit(props, "variant", "class", "children", "icon", "trailingIcon", "loading");
  const variantClass = () =>
    props.variant === "solid" ? "btn btn-solid" : props.variant === "slim" ? "btn-slim" : "btn";

  return (
    <button
      {...rest}
      disabled={props.loading ? true : props.disabled}
      aria-busy={props.loading ? "true" : undefined}
      class={`${variantClass()} ${props.loading ? "is-loading" : ""} ${props.class ?? ""}`.trim()}
    >
      {props.loading ? (
        <Icon name="loader-circle" size={15} class="ui-spinner" />
      ) : props.icon ? (
        <Icon name={props.icon} size={15} class="btn__icon" />
      ) : null}
      {props.children}
      {props.trailingIcon ? <Icon name={props.trailingIcon} size={14} class="btn__trailing-icon" /> : null}
    </button>
  );
}
