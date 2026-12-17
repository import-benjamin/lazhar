import { Show, omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

export interface TextFieldProps {
  id?: string;
  name?: string;
  label?: string;
  value?: string;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  required?: boolean;
  readonly?: boolean;
  autoFocus?: boolean;
  error?: string;
  helperText?: string;
  leadingIcon?: string;
  trailingIcon?: string;
  clearable?: boolean;
  class?: string;
  inputClass?: string;
  onValueChange?: (value: string) => void;
  onClear?: () => void;
  onInput?: JSX.InputEventHandler<HTMLInputElement, InputEvent>;
  onChange?: JSX.EventHandler<HTMLInputElement, Event>;
  onBlur?: JSX.EventHandler<HTMLInputElement, FocusEvent>;
  onKeyDown?: JSX.EventHandler<HTMLInputElement, KeyboardEvent>;
  ref?: (element: HTMLInputElement) => void;
  "aria-label"?: string;
}

let fieldCount = 0;

/** Labelled text input with validation, icons, clear action, and focus motion. */
export function TextField(props: TextFieldProps) {
  const generatedId = `text-field-${++fieldCount}`;
  const inputId = () => props.id ?? generatedId;
  const messageId = () => `${inputId()}-message`;
  let input: HTMLInputElement | undefined;
  const rest = omit(
    props,
    "id",
    "name",
    "label",
    "value",
    "placeholder",
    "type",
    "disabled",
    "required",
    "readonly",
    "autoFocus",
    "error",
    "helperText",
    "leadingIcon",
    "trailingIcon",
    "clearable",
    "class",
    "inputClass",
    "onValueChange",
    "onClear",
    "onInput",
    "onChange",
    "onBlur",
    "onKeyDown",
    "ref",
    "aria-label"
  );

  const clear = () => {
    props.onClear?.();
    props.onValueChange?.("");
    input?.focus();
  };

  return (
    <div class={`text-field ${props.error ? "has-error" : ""} ${props.class ?? ""}`.trim()}>
      <Show when={props.label}>
        <label class="text-field__label" for={inputId()}>
          {props.label}
          <Show when={props.required}>
            <span aria-hidden="true"> *</span>
          </Show>
        </label>
      </Show>
      <div class="text-field__control">
        <Show when={props.leadingIcon}>
          <Icon name={props.leadingIcon!} size={15} class="text-field__leading-icon" />
        </Show>
        <input
          {...rest}
          ref={(element) => {
            input = element;
            props.ref?.(element);
          }}
          id={inputId()}
          name={props.name}
          value={props.value}
          placeholder={props.placeholder}
          type={props.type ?? "text"}
          disabled={props.disabled}
          required={props.required}
          readonly={props.readonly}
          autofocus={props.autoFocus}
          class={`text-field__input ${props.inputClass ?? ""}`.trim()}
          aria-label={props["aria-label"]}
          aria-invalid={props.error ? "true" : undefined}
          aria-describedby={props.error || props.helperText ? messageId() : undefined}
          onInput={(event) => {
            props.onInput?.(event);
            props.onValueChange?.(event.currentTarget.value);
          }}
          onChange={(event) => props.onChange?.(event)}
          onBlur={(event) => props.onBlur?.(event)}
          onKeyDown={(event) => props.onKeyDown?.(event)}
        />
        <Show when={props.clearable && props.value}>
          <button type="button" class="text-field__clear" aria-label="Clear input" onClick={clear}>
            <Icon name="x" size={14} />
          </button>
        </Show>
        <Show when={props.trailingIcon && !(props.clearable && props.value)}>
          <Icon name={props.trailingIcon!} size={15} class="text-field__trailing-icon" />
        </Show>
      </div>
      <Show when={props.error || props.helperText}>
        <p id={messageId()} class="text-field__message" aria-live="polite">
          {props.error ?? props.helperText}
        </p>
      </Show>
    </div>
  );
}
