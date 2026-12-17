import type { PropertyType } from "./metamodel/document";

/**
 * Property-value checking against a metamodel property type.
 * Returns an error string, or undefined when the value conforms.
 */
export function checkValue(type: PropertyType, v: unknown): string | undefined {
  switch (type.kind) {
    case "string": {
      if (typeof v !== "string") return "expected a string";
      if (type.minLength !== undefined && v.length < type.minLength) return `shorter than minLength ${type.minLength}`;
      if (type.maxLength !== undefined && v.length > type.maxLength) return `longer than maxLength ${type.maxLength}`;
      if (type.pattern !== undefined && !new RegExp(type.pattern).test(v)) return `does not match pattern "${type.pattern}"`;
      return undefined;
    }
    case "number": {
      if (typeof v !== "number" || Number.isNaN(v)) return "expected a finite number";
      if (type.integer && !Number.isInteger(v)) return "expected an integer";
      if (type.min !== undefined && v < type.min) return `below min ${type.min}`;
      if (type.max !== undefined && v > type.max) return `above max ${type.max}`;
      return undefined;
    }
    case "boolean":
      return typeof v === "boolean" ? undefined : "expected a boolean";
    case "enum":
      return type.values.includes(v as string) ? undefined : `expected one of: ${type.values.join(", ")}`;
    case "list": {
      if (!Array.isArray(v)) return "expected a list";
      for (const item of v) {
        const bad = checkValue(type.item, item);
        if (bad) return `list item: ${bad}`;
      }
      return undefined;
    }
    case "ref":
      // Target existence depends on store contents and is checked separately.
      return typeof v === "string" ? undefined : "expected an element id string";
  }
}

/** Sorted-key plain object from a map; canonical for diffs and hashing. */
export function canonicalize(m: ReadonlyMap<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of [...m.keys()].sort()) out[k] = m.get(k);
  return out;
}
