import type { PortType } from "@repo/plugin-api";

/** `json` is the top type on the receiving side only. */
export const portAccepts = (to: PortType, from: PortType) => to === "json" || to === from;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFile = (v: unknown) =>
  isObj(v) && typeof v.name === "string" && typeof v.mediaType === "string" &&
  (typeof v.data === "string" || v.data instanceof Uint8Array);

/** Shallow structural check at the step boundary. Returns an error message, or undefined if OK. Deep validation stays with core schemas. */
export function checkValue(type: PortType, v: unknown): string | undefined {
  const bad = (what: string) => `expected ${what}`;
  switch (type) {
    case "string":  return typeof v === "string" ? undefined : bad("a string");
    case "number":  return typeof v === "number" && Number.isFinite(v) ? undefined : bad("a finite number");
    case "boolean": return typeof v === "boolean" ? undefined : bad("a boolean");
    case "json":    return v === undefined ? bad("a JSON value") : undefined;
    case "file":    return isFile(v) ? undefined : bad("a file {name, mediaType, data}");
    case "files":   return Array.isArray(v) && v.every(isFile) ? undefined : bad("an array of files");
    case "views":   return Array.isArray(v) ? undefined : bad("an array of views");
    case "diagnostics":
      return Array.isArray(v) && v.every((d) => isObj(d) && typeof d.code === "string" && typeof d.message === "string")
        ? undefined : bad("an array of diagnostics");
    case "model":
      return isObj(v) && typeof v.metamodelId === "string" && Array.isArray(v.elements) && Array.isArray(v.relationships)
        ? undefined : bad("a model document");
    case "metamodel":
      return isObj(v) && Array.isArray(v.elementTypes) && Array.isArray(v.relationshipTypes) && Array.isArray(v.triples)
        ? undefined : bad("a metamodel snapshot");
  }
}

/**
 * Validate a JSON value against a JSON Schema.
 * This is a simplified validator supporting common JSON Schema keywords.
 * For full JSON Schema support, use a dedicated library like Ajv.
 */
export function validateJsonSchema(value: unknown, schema: Record<string, unknown>): string | undefined {
  if (Object.keys(schema).length === 0) return undefined;

  // Type check
  if (schema.type) {
    const expectedType = schema.type as string | string[];
    const types = Array.isArray(expectedType) ? expectedType : [expectedType];
    const actualType = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    if (!types.includes(actualType)) {
      return `expected ${types.join(" or ")}, got ${actualType}`;
    }
  }

  // Object properties
  if (schema.properties && isObj(value)) {
    const props = schema.properties as Record<string, unknown>;
    const required = (schema.required as string[]) ?? [];
    for (const req of required) {
      if (!(req in value)) return `missing required property "${req}"`;
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in value) {
        const err = validateJsonSchema(value[key], propSchema as Record<string, unknown>);
        if (err) return `property "${key}": ${err}`;
      }
    }
  }

  // Array items
  if (schema.items && Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = validateJsonSchema(value[i], schema.items as Record<string, unknown>);
      if (err) return `item ${i}: ${err}`;
    }
  }

  // String constraints
  if (schema.minLength !== undefined && typeof value === "string" && value.length < (schema.minLength as number)) {
    return `string length must be at least ${schema.minLength}`;
  }
  if (schema.maxLength !== undefined && typeof value === "string" && value.length > (schema.maxLength as number)) {
    return `string length must be at most ${schema.maxLength}`;
  }
  if (schema.pattern !== undefined && typeof value === "string") {
    const regex = new RegExp(schema.pattern as string);
    if (!regex.test(value)) return `string does not match pattern ${schema.pattern}`;
  }

  // Number constraints
  if (schema.minimum !== undefined && typeof value === "number" && value < (schema.minimum as number)) {
    return `number must be at least ${schema.minimum}`;
  }
  if (schema.maximum !== undefined && typeof value === "number" && value > (schema.maximum as number)) {
    return `number must be at most ${schema.maximum}`;
  }

  // Enum
  if (schema.enum && Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `value must be one of: ${schema.enum.join(", ")}`;
  }

  return undefined;
}

