/**
 * One-field edits of a JSON document, for the tests that show a parser refuses a document by naming the field that is wrong. Each
 * returns an edited deep copy and leaves `document` as it was. A `path` names the field as the refusals do: `code[0].repo`,
 * `vocabulary.labels.backlog`.
 */

import type { CopiedParent } from "./document-edits.types.ts";

/** A deep copy of `document` with the field at `path` set to `value`. */
export function withFieldAt(document: unknown, path: string, value: unknown): any {
  const { copy, parent, last } = copyToParent(document, path);
  parent[last] = value;
  return copy;
}

/** A deep copy of `document` without the field at `path`. */
export function withoutFieldAt(document: unknown, path: string): any {
  const { copy, parent, last } = copyToParent(document, path);
  Reflect.deleteProperty(parent, last);
  return copy;
}

/** A deep copy of `document` with `entries` added to the end of the list at `path`. */
export function withEntriesAt(document: unknown, path: string, ...entries: unknown[]): any {
  const { copy, parent, last } = copyToParent(document, path);
  parent[last].push(...entries);
  return copy;
}

function copyToParent(document: unknown, path: string): CopiedParent {
  const keys = path.replaceAll(/\[(\d+)\]/g, ".$1").split(".");
  const last = keys.pop() as string;
  const copy = structuredClone(document);
  let parent: any = copy;
  for (const key of keys) parent = parent[key];
  return { copy, parent, last };
}
