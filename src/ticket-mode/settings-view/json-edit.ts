// @ts-check
import { isDeepStrictEqual } from "node:util";

import { present } from "../../lib/present.ts";
import type { Edit, FirstMemberCall, InsertionCall, Layout, Member, Node, ReplacementCall, SetInChange, Target } from "./json-edit.types.ts";

const WHITESPACE = " \t\r\n";
const LITERAL = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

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
 * The text with the value of `member` replaced by `value`, indented like its member.
 * @param replacement the replacement, with the JSON text, the member whose value is replaced, the new value, and the file's layout
 * @param replacement.text the JSON text
 * @param replacement.member the member whose value is replaced
 * @param replacement.value the new value
 * @param replacement.layout the file's layout
 */
function replaceValue(replacement: ReplacementCall): string {
  const { text, member, value, layout } = replacement;
  const indent = indentAt(text, member.keyStart);
  return text.slice(0, member.value.start) + renderAt(value, indent, layout) + text.slice(member.value.end);
}

/**
 * THROWS when `node` is a list: the change at `path` would add an element or remove one.
 * @param node the object or list the change would be made in
 * @param path the path the change is made at
 */
function refuseListChange(node: Node, path: readonly string[]): void {
  if (node.items !== undefined) throw new Error(`${path.join(".")} would add to a list or remove from it, which is changed as a whole`);
}

/**
 * The value that starts at `at`, with its span and, for an object or a list, what it holds. The text is valid JSON, so this reads it without checking it again.
 * @param text the JSON text
 * @param at the index the value starts at, before any whitespace
 */
function parseNode(text: string, at: number): Node {
  const start = skip(text, at);
  if (text[start] === "{") return parseMembers(text, start);
  if (text[start] === "[") return parseItems(text, start);
  if (text[start] === "\"") return { start, end: stringEnd(text, start) };
  LITERAL.lastIndex = start;
  const literal = LITERAL.exec(text);
  if (literal === null) throw new Error(`not a JSON value at ${start}`);
  return { start, end: start + literal[0].length };
}

function parseMembers(text: string, start: number): Node {
  const members: Member[] = [];
  const cursor = skip(text, start + 1);
  if (text[cursor] === "}") return { start, end: cursor + 1, members };
  return { start, end: readMembers(text, cursor, members), members };
}

/**
 * Reads the members from `cursor` on, adding each to `members`, and returns the index after the closing brace.
 * @param text the JSON text
 * @param cursor the index of the member's key
 * @param members the list the members are added to
 */
function readMembers(text: string, cursor: number, members: Member[]): number {
  let after = pushMember(text, cursor, members);
  while (text[after] === ",") after = pushMember(text, skip(text, after + 1), members);
  return after + 1;
}

/**
 * Reads the member whose key starts at `cursor`, adds it to `members`, and returns the index after its value.
 * @param text the JSON text
 * @param cursor the index of the member's key
 * @param members the list the member is added to
 */
function pushMember(text: string, cursor: number, members: Member[]): number {
  const keyEnd = stringEnd(text, cursor);
  const key = JSON.parse(text.slice(cursor, keyEnd)) as string;
  const value = parseNode(text, skip(text, keyEnd) + 1);
  members.push({ key, keyStart: cursor, value });
  return skip(text, value.end);
}

function parseItems(text: string, start: number): Node {
  const items: Node[] = [];
  const cursor = skip(text, start + 1);
  if (text[cursor] === "]") return { start, end: cursor + 1, items };
  return { start, end: readItems(text, cursor, items), items };
}

/**
 * Reads the items from `cursor` on, adding each to `items`, and returns the index after the closing bracket.
 * @param text the JSON text
 * @param cursor the index of the item
 * @param items the list the items are added to
 */
function readItems(text: string, cursor: number, items: Node[]): number {
  let after = readItem(text, cursor, items);
  while (text[after] === ",") after = readItem(text, skip(text, after + 1), items);
  return after + 1;
}

/**
 * Reads the item at `cursor`, adds it to `items`, and returns the index after it.
 * @param text the JSON text
 * @param cursor the index of the item
 * @param items the list the item is added to
 */
function readItem(text: string, cursor: number, items: Node[]): number {
  const item = parseNode(text, cursor);
  items.push(item);
  return skip(text, item.end);
}

/**
 * The index after the string that starts at `at`, honouring its escapes. The text is valid JSON, so the closing quote is there.
 * @param text the JSON text
 * @param at the index of the string's opening quote
 */
function stringEnd(text: string, at: number): number {
  let cursor = at + 1;
  while (text[cursor] !== "\"") cursor += text[cursor] === "\\" ? 2 : 1;
  return cursor + 1;
}

/**
 * The index after the whitespace that starts at `at`.
 * @param text the JSON text
 * @param at the index to skip from
 */
function skip(text: string, at: number): number {
  let cursor = at;
  while (cursor < text.length && WHITESPACE.includes(text[cursor])) cursor++;
  return cursor;
}

/** The layout the file uses: its line end, and the leading whitespace of its first indented line, which is a child of its root. Two spaces when it has none.
 * @param text the JSON text
 */
function layoutOf(text: string): Layout {
  return { eol: text.includes("\r\n") ? "\r\n" : "\n", unit: /^[ \t]+(?=\S)/m.exec(text)?.[0] ?? "  " };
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

/**
 * The leading whitespace of the line that holds `at`: the indentation a member on that line has.
 * @param text the JSON text
 * @param at the index on the line
 */
function indentAt(text: string, at: number): string {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const line = text.slice(lineStart);
  return line.slice(0, line.search(/[^ \t]|$/));
}

/**
 * `value` as the text of a member at `indent`: indented like its siblings, with the file's line ends.
 * @param value the value to write
 * @param indent the indentation of the member
 * @param layout the file's layout
 * @param layout.eol the file's line end
 * @param layout.unit the indentation one level of nesting adds
 */
function renderAt(value: unknown, indent: string, { eol, unit }: Layout): string {
  return JSON.stringify(value, undefined, unit).split("\n").join(`${eol}${indent}`);
}

/**
 * The text with `entry` added to `object` as a new member at its end: the entry's path is nested under its first key, and its last key holds its value.
 * @param insertion what is added
 * @param insertion.text the JSON text
 * @param insertion.object the object the member is added to
 * @param insertion.entry the path and value of the member to add
 * @param insertion.layout the file's layout
 */
function addMember(insertion: InsertionCall): string {
  const { text, object, entry, layout } = insertion;
  const [head, ...rest] = entry.path;
  const held = rest.length === 0 ? entry.value : nest(rest, entry.value);
  const members = object.members ?? [];
  const last = members.at(-1);
  if (last === undefined) return addFirstMember({ text, object, head, held, layout });
  const isInline = !text.slice(object.start, last.keyStart).includes("\n");
  const indent = indentAt(text, isInline ? object.start : last.keyStart);
  const member = `,${isInline ? " " : `${layout.eol}${indent}`}${JSON.stringify(head)}: ${renderAt(held, indent, layout)}`;
  return text.slice(0, last.value.end) + member + text.slice(last.value.end);
}

function addFirstMember({ text, object, head, held, layout }: FirstMemberCall): string {
  const indent = indentAt(text, object.start);
  const inner = `${layout.eol}${indent + layout.unit}${JSON.stringify(head)}: ${renderAt(held, indent + layout.unit, layout)}${layout.eol}${indent}`;
  return text.slice(0, object.start + 1) + inner + text.slice(object.end - 1);
}

/**
 * The value `segments` names under `value`, as nested objects: `["a", "b"]` and `1` is `{ a: { b: 1 } }`.
 * @param segments the keys, outermost first
 * @param value the value at the innermost key
 */
function nest(segments: readonly string[], value: unknown): unknown {
  let nested = value;
  for (const key of segments.toReversed()) nested = { [key]: nested };
  return nested;
}

/**
 * The text with the member `member` of `object` removed, with its separator, and the layout of the members around it kept.
 * @param text the JSON text
 * @param object the object the member is in
 * @param member the member to remove
 */
function removeMember(text: string, object: Node, member: Member): string {
  const members = object.members ?? [];
  const at = members.indexOf(member);
  if (members.length === 1) return text.slice(0, object.start + 1) + text.slice(object.end - 1);
  if (at < members.length - 1) return text.slice(0, member.keyStart) + text.slice(members[at + 1].keyStart);
  return text.slice(0, members[at - 1].value.end) + text.slice(member.value.end);
}
