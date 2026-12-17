import { For, Show, omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectFieldProps {
  id?: string;
  name?: string;
  label?: string;
  options: readonly SelectOption[];
  value?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string;
  helperText?: string;
  leadingIcon?: string;
  class?: string;
  selectClass?: string;
  onValueChange?: (value: string) => void;
  onChange?: JSX.EventHandler<HTMLSelectElement, Event>;
  onBlur?: JSX.EventHandler<HTMLSelectElement, FocusEvent>;
  onKeyDown?: JSX.EventHandler<HTMLSelectElement, KeyboardEvent>;
  "aria-label"?: string;
}

let selectCount = 0;

/** Native select with an editor-friendly wrapper and animated chevron. */
export function SelectField(props: SelectFieldProps) {
  const generatedId = `select-field-${++selectCount}`;
  const selectId = () => props.id ?? generatedId;
  const messageId = () => `${selectId()}-message`;
  const rest = omit(
    props,
    "id",
    "name",
    "label",
    "options",
    "value",
    "disabled",
    "required",
    "error",
    "helperText",
    "leadingIcon",
    "class",
    "selectClass",
    "onValueChange",
    "onChange",
    "onBlur",
    "onKeyDown",
    "aria-label"
  );

  return (
    <div class={`select-field ${props.error ? "has-error" : ""} ${props.class ?? ""}`.trim()}>
      <Show when={props.label}>
        <label class="select-field__label" for={selectId()}>
          {props.label}
          <Show when={props.required}>
            <span aria-hidden="true"> *</span>
          </Show>
        </label>
      </Show>
      <div class="select-field__control">
        <Show when={props.leadingIcon}>
          <Icon name={props.leadingIcon!} size={15} class="select-field__leading-icon" />
        </Show>
        <select
          {...rest}
          id={selectId()}
          name={props.name}
          value={props.value}
          disabled={props.disabled}
          required={props.required}
          class={`select-field__input ${props.selectClass ?? ""}`.trim()}
          aria-label={props["aria-label"]}
          aria-invalid={props.error ? "true" : undefined}
          aria-describedby={props.error || props.helperText ? messageId() : undefined}
          onChange={(event) => {
            props.onChange?.(event);
            props.onValueChange?.(event.currentTarget.value);
          }}
          onBlur={(event) => props.onBlur?.(event)}
          onKeyDown={(event) => props.onKeyDown?.(event)}
        >
          <For each={props.options}>
            {(option) => (
              <option value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            )}
          </For>
        </select>
        <Icon name="chevron-down" size={14} class="select-field__chevron" />
      </div>
      <Show when={props.error || props.helperText}>
        <p id={messageId()} class="select-field__message" aria-live="polite">
          {props.error ?? props.helperText}
        </p>
      </Show>
    </div>
  );
}
