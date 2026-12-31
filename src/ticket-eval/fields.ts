/**
 * Reading the fields of a file a person or a program wrote: each refusal names the place that is wrong, so a typo never reads as a default.
 */
import type { Field } from "./fields.types.ts";

export const isText = (value: unknown): boolean => typeof value === "string" && value !== "";
export const isWholeFromOne = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 1;
export const isAmountOrUnknown = (value: unknown): boolean => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);

/**
 * The value as an object holding only the fields named, each valid. THROWS naming the place and the field that is wrong. PURE.
 * @param value what was read
 * @param fields what each field must be
 * @param place how a refusal names the object
 */
export function objectOf(value: unknown, fields: Readonly<Record<string, Field>>, place: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(`${place} is not an object`);
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).find((name) => !Object.hasOwn(fields, name));
  if (unknown !== undefined) throw new Error(`${place} has an unknown field, ${unknown}`);
  for (const [name, { isValid, wants }] of Object.entries(fields)) {
    if (!isValid(record[name])) throw new Error(`${place}: ${name} must be ${wants}`);
  }
  return record;
}

/**
 * The JSON value of a file's text. THROWS naming the file when it is not JSON. PURE.
 * @param text the file's text
 * @param place how a refusal names the file
 */
export function jsonOf(text: string, place: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${place} is not JSON (${(error as Error).message})`, { cause: error });
  }
}
