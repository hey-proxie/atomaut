// @ts-check
import { isDeepStrictEqual } from "node:util";

import { present } from "../../lib/present.ts";
import type { Edit, Member,Node, SetInChange, Target } from "./json-edit.types.ts";
import { addMember, layoutOf, removeMember, replaceValue } from "./json-edit/member-text.ts";
import { parseNode } from "./json-edit/node-spans.ts";

/**
 * The text with each edit made in order. Each is spliced into the text the one before it made, and the result must parse to exactly the old value with
 * the edits made to it: a change that would alter anything else throws, and nothing is returned.
 * Only the changed value's span is replaced, so a person's `_` prose keys, indentation and last newline survive a change; parsing and writing the whole file again would churn every line.
 * @param text the JSON text to change
 * @param edits the changes, made in order
 */
export function spliceJson(text: string, edits: readonly Edit[]): string {
  let next = text;
  for (const edit of edits) next = editOnce(next, edit);
  let expected = JSON.parse(text) as Record<string, unknown>;
  for (const edit of edits) expected = applied(expected, edit);
  if (!isDeepStrictEqual(JSON.parse(next), expected)) throw new Error("the edit would change more than the value it names, so nothing is written");
  return next;
}

/**
 * The value at `path` in `root` with `edit` made to it, on a copy: what the text must parse to.
 * @param root the parsed file, which is not changed
 * @param edit the change to make to the copy
 */
function applied(root: Record<string, unknown>, edit: Edit): Record<string, unknown> {
  const copy = structuredClone(root);
  const holder = holderOf(copy, edit);
  if (holder === undefined) return copy;
  const { path } = edit;
  const last = present(path.at(-1), "the last key of the edit's path");
  if ("remove" in edit) Reflect.deleteProperty(holder, last);
  else holder[last] = edit.value;
  return copy;
}

function holderOf(copy: Record<string, unknown>, edit: Edit): Record<string, unknown> | undefined {
  const { path } = edit;
  let object = copy;
  const parents = path.slice(0, -1);
  for (const key of parents) {
    if ("remove" in edit && !Object.hasOwn(object, key)) return undefined;
    object = Object.hasOwn(object, key) ? (object[key] as Record<string, unknown>) : (object[key] = {});
  }
  return object;
}

/**
 * One edit to the text: the new text, with the value at its path replaced, added, or removed.
 * @param text the JSON text to change
 * @param edit the change to make
 */
function editOnce(text: string, edit: Edit): string {
  const layout = layoutOf(text);
  const root = parseNode(text, 0);
  if (root.members === undefined) throw new Error("the file's top level is not an object");
  const { path } = edit;
  const target = targetOf(root, path, 0);
  if ("missing" in target) {
    refuseListChange(target.parent, path);
    return "remove" in edit ? text : addMember({ text, object: target.parent, entry: { path: path.slice(target.missing), value: edit.value }, layout });
  }
  return setIn({ text, object: target.object, edit, layout });
}

/**
 * The object a change at `path` is made in, walking down from `node`, or the key the walk stops at when it is not there.
 * @param node the object or list the walk is at
 * @param path the path the change is made at
 * @param depth the index in `path` the walk is at
 */
function targetOf(node: Node, path: readonly string[], depth: number): Target {
  let target: Target = { object: node };
  for (let index = depth; index < path.length - 1 && "object" in target; index++) target = stepInto(target.object, path, index);
  return target;
}

/**
 * The target one key down from `node`: the member at `path[index]`, or the key it is missing at.
 * @param node the object or list the step is made from
 * @param path the path the change is made at
 * @param index the index in `path` of the key to step through
 */
function stepInto(node: Node, path: readonly string[], index: number): Target {
  const member = memberNamed(node, path[index], path);
  if (member === undefined) return { missing: index, parent: node };
  if (member.value.members === undefined && member.value.items === undefined) throw new Error(`${path.slice(0, index + 1).join(".")} is not an object, so ${path.join(".")} cannot be set inside it`);
  return { object: member.value };
}

/**
 * The text with the change made in `object`: the member at its last key removed, replaced, or added.
 * @param change the change, with its text, the object it is made in, the edit, and the file's layout
 * @param change.text the JSON text
 * @param change.object the object the change is made in
 * @param change.edit the change to make
 * @param change.layout the file's layout
 */
function setIn(change: SetInChange): string {
  const { text, object, edit, layout } = change;
  const { path } = edit;
  const last = present(path.at(-1), "the last key of the edit's path");
  const member = memberNamed(object, last, path);
  if (member === undefined || "remove" in edit) refuseListChange(object, path);
  if ("remove" in edit) return member === undefined ? text : removeMember(text, object, member);
  if (member !== undefined) return replaceValue({ text, member, value: edit.value, layout });
  return addMember({ text, object, entry: { path: [last], value: edit.value }, layout });
}

/**
 * THROWS when `node` is a list: the change at `path` would add an element or remove one.
 * @param node the object or list the change would be made in
 * @param path the path the change is made at
 */
function refuseListChange(node: Node, path: readonly string[]): void {
  if (node.items !== undefined) throw new Error(`${path.join(".")} would add to a list or remove from it, which is changed as a whole`);
}

/** The members of `node` named `key`, refusing a key the object holds twice, which a parse would keep only the last of. In a list, `key` is the element's index.
 * @param node the object or list to look in
 * @param key the key to find, or the element's index in a list
 * @param path the path the change is made at, for the error
 */
function memberNamed(node: Node, key: string, path: readonly string[]): Member | undefined {
  if (node.items !== undefined) {
    const item = /^\d+$/.test(key) ? node.items[Number(key)] : undefined;
    return item === undefined ? undefined : { key, keyStart: item.start, value: item };
  }
  const found = (node.members ?? []).filter((member) => member.key === key);
  if (found.length > 1) throw new Error(`the key ${path.join(".")} appears ${found.length} times in its object`);
  return found[0];
}
