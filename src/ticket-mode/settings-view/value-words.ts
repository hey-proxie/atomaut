/**
 * What a setting's value says in words for the Settings page: a secret as its path and whether the file is there, or its service, never what it holds; any other value as its text.
 */
import type { SchemaEntry } from "../config-schema/config-schema.types.ts";
import { isObject } from "./json-value.ts";
import type { PathExists } from "./index.types.ts";
import type { SecretWordRequest, ShownValue } from "./value-words.types.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * A value as the page's input takes it: a text as it is, anything else as JSON.
 * @param value the value the file holds
 */
export const rawOf = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));

/**
 * What a value says, in words. A secret path is shown as its path and whether the file is there, never what it holds.
 * @param shown the key and the value the file holds
 * @param entry the schema entry of the key
 * @param exists whether a secret path's file is there
 */
export function showValue(shown: ShownValue, entry: SchemaEntry, exists: PathExists): string {
  const { key, value } = shown;
  const secret = secretWord({ key, value, entry, exists });
  return secret ?? plainWord(value);
}

/**
 * What a secret value says: its path and whether the file is there for a `path` secret, the service's name
 * for a `keychain` one, and for Linear's key which of the two it names. `null` for a value no secret reads.
 *
 * @param seams the value, its entry and the reader of secret paths
 * @param seams.key the key the value sits at
 * @param seams.value the value the file holds
 * @param seams.entry the schema entry whose row is shown
 * @param seams.exists whether a secret path's file is there
 * @returns the secret's word, or `null`
 */
function secretWord({ key, value, entry, exists }: SecretWordRequest): string | null {
  if (typeof value === "string" && entry.secret === "path") return `${value} (the file ${exists(value) ? "exists" : "is missing"})`;
  if (typeof value === "string" && entry.secret === "keychain") return `the Keychain service ${value}; this page does not read the key`;
  if (key === "tickets.linearKey" && isObject(value)) return "keychain" in value ? "a Keychain service, named below" : "a file, named below";
  return null;
}

/**
 * What a value that is no secret says, in words. An object's own values are its entries' rows, so it names
 * only the keys it holds.
 *
 * @param value the value the file holds
 * @returns the value in words
 */
function plainWord(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.length === 0 ? "none" : plural(value.length, "item");
  return isObject(value) ? Object.keys(value).join(", ") || "none" : "not set";
}
