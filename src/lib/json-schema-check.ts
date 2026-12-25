/**
 * A small structural check of a value against a JSON schema. A decision run (row mode) and the operator (ticket mode) both read it, so it imports neither (ADR 0019).
 *
 * @module
 */

import type { JsonSchema } from "./json-schema-check.types.ts";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The first problem of `value` against `schema`, or null when it conforms. A `schema` that is not an object constrains nothing.
 *
 * @param schema the JSON schema
 * @param value what is checked
 * @param path where `value` sits, which the problem names
 */
export function checkAgainstSchema(schema: unknown, value: unknown, path = "$"): string | null {
  if (!isRecord(schema)) return null;
  return valueMismatch(schema, value, path) ?? childMismatch(schema, value, path);
}

/**
 * What `type`, `enum` and `const` find wrong with `value` itself.
 *
 * @param schema the schema object
 * @param value what is checked
 * @param path where `value` sits
 */
function valueMismatch(schema: JsonSchema, value: unknown, path: string): string | null {
  return typeMismatch(schema.type, value, path) ?? allowedMismatch(schema, value, path);
}

/**
 * Whether `value` has none of the types `type` names.
 *
 * @param type the schema's `type`: one name, a list of them, or nothing
 * @param value what is checked
 * @param path where `value` sits
 */
function typeMismatch(type: unknown, value: unknown, path: string): string | null {
  if (type === undefined) return null;
  const types = Array.isArray(type) ? type : [type];
  return types.some((t) => typeof t === "string" && isOfType(t, value)) ? null : `${path}: expected ${types.join("|")}`;
}

/**
 * Whether `value` is of the JSON type `type`. An unknown type name is not satisfied: a schema this check cannot read must not pass a value.
 *
 * @param type the type's name
 * @param value what is checked
 */
function isOfType(type: string, value: unknown): boolean {
  switch (type) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    // eslint-disable-next-line unicorn/prefer-number-is-safe-integer -- a JSON integer beyond 2^53 is still an integer, and isSafeInteger would refuse it
    case "integer": return typeof value === "number" && Number.isInteger(value);
    case "boolean": return typeof value === "boolean";
    case "null": return value === null;
    case "array": return Array.isArray(value);
    case "object": return isRecord(value);
    default: return false;
  }
}

/**
 * What `enum`, then `const`, find wrong with `value`, both compared as JSON text.
 *
 * @param schema the schema object
 * @param value what is checked
 * @param path where `value` sits
 */
function allowedMismatch(schema: JsonSchema, value: unknown, path: string): string | null {
  const { enum: allowed, const: constant } = schema;
  if (Array.isArray(allowed) && allowed.every((a) => JSON.stringify(a) !== JSON.stringify(value))) return `${path}: not one of the allowed values`;
  return "const" in schema && JSON.stringify(constant) !== JSON.stringify(value) ? `${path}: not the const value` : null;
}

/**
 * The first problem inside `value`: an object's keys, or an array's elements against `items`.
 *
 * @param schema the schema object
 * @param value what is checked
 * @param path where `value` sits
 */
function childMismatch(schema: JsonSchema, value: unknown, path: string): string | null {
  if (isRecord(value)) return objectMismatch(schema, value, path);
  return Array.isArray(value) && isRecord(schema.items) ? itemsMismatch(schema.items, value, path) : null;
}

/**
 * The first element of `values` that breaks `items`.
 *
 * @param items the schema every element is held to
 * @param values the array
 * @param path where the array sits
 */
function itemsMismatch(items: JsonSchema, values: readonly unknown[], path: string): string | null {
  for (const [index, element] of values.entries()) {
    const bad = checkAgainstSchema(items, element, `${path}[${index}]`);
    if (bad !== null) return bad;
  }
  return null;
}

/**
 * What `required`, then `properties`, then `additionalProperties: false` find wrong with `value`.
 *
 * @param schema the schema object
 * @param value the object checked
 * @param path where `value` sits
 */
function objectMismatch(schema: JsonSchema, value: Record<string, unknown>, path: string): string | null {
  const { required, properties, additionalProperties } = schema;
  // eslint-disable-next-line unicorn/no-computed-property-existence-check -- `in` counts inherited names too, which the check has always used; Object.hasOwn would change that
  const missing = Array.isArray(required) ? required.find((key) => typeof key === "string" && !(key in value)) : undefined;
  if (missing !== undefined) return `${path}.${missing}: required and missing`;
  const props = isRecord(properties) ? properties : {};
  for (const [key, sub] of Object.entries(props)) {
    // eslint-disable-next-line unicorn/no-computed-property-existence-check -- the same inherited-name reading as the required check above
    const bad = key in value ? checkAgainstSchema(sub, value[key], `${path}.${key}`) : null;
    if (bad !== null) return bad;
  }
  // eslint-disable-next-line unicorn/no-computed-property-existence-check -- the same inherited-name reading as the required check above
  const extra = additionalProperties === false ? Object.keys(value).find((key) => !(key in props)) : undefined;
  return extra === undefined ? null : `${path}.${extra}: not an allowed property`;
}
