/**
 * One-field edits of a JSON document, for the tests that show a parser refuses a document by naming the field that is wrong. Each
 * returns an edited deep copy and leaves `document` as it was. A `path` names the field as the refusals do: `code[0].repo`,
 * `vocabulary.labels.backlog`.
 */

import assert from "node:assert/strict";

import { present } from "../../lib/present.ts";
import type { CopiedParent, JsonNode } from "./document-edits.types.ts";

/** A deep copy of `document` with the field at `path` set to `value`. */
export function withFieldAt<T>(document: T, path: string, value: unknown): T {
  const { copy, parent, last } = copyToParent(document, path);
  parent[last] = value;
  return copy;
}

/** A deep copy of `document` without the field at `path`. */
export function withoutFieldAt<T>(document: T, path: string): T {
  const { copy, parent, last } = copyToParent(document, path);
  Reflect.deleteProperty(parent, last);
  return copy;
}

/** A deep copy of `document` with `entries` added to the end of the list at `path`. */
export function withEntriesAt<T>(document: T, path: string, ...entries: unknown[]): T {
  const { copy, parent, last } = copyToParent(document, path);
  const list = parent[last];
  assert.ok(Array.isArray(list), `${path} is a list`);
  list.push(...entries);
  return copy;
}

function copyToParent<T>(document: T, path: string): CopiedParent<T> {
  const keys = path.replaceAll(/\[(\d+)\]/g, ".$1").split(".");
  const last = present(keys.pop(), "a last key");
  const copy = structuredClone(document);
  let parent: unknown = copy;
  for (const key of keys) parent = nodeAt(parent, path)[key];
  return { copy, parent: nodeAt(parent, path), last };
}

function nodeAt(value: unknown, path: string): JsonNode {
  assert.ok(isNode(value), `${path} goes through objects and lists`);
  return value;
}

const isNode = (value: unknown): value is JsonNode => typeof value === "object" && value !== null;
