// @ts-check
/** The text of one object member added, replaced or removed, in the file's own layout. */
import type { Layout, Member,Node } from "../json-edit.types.ts";
import type { FirstMemberCall,InsertionCall, ReplacementCall } from "./member-text.types.ts";

/**
 * The text with the value of `member` replaced by `value`, indented like its member.
 * @param replacement the replacement, with the JSON text, the member whose value is replaced, the new value, and the file's layout
 * @param replacement.text the JSON text
 * @param replacement.member the member whose value is replaced
 * @param replacement.value the new value
 * @param replacement.layout the file's layout
 */
export function replaceValue(replacement: ReplacementCall): string {
  const { text, member, value, layout } = replacement;
  const indent = indentAt(text, member.keyStart);
  return text.slice(0, member.value.start) + renderAt(value, indent, layout) + text.slice(member.value.end);
}

/** The layout the file uses: its line end, and the leading whitespace of its first indented line, which is a child of its root. Two spaces when it has none.
 * @param text the JSON text
 */
export function layoutOf(text: string): Layout {
  return { eol: text.includes("\r\n") ? "\r\n" : "\n", unit: /^[ \t]+(?=\S)/m.exec(text)?.[0] ?? "  " };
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
export function addMember(insertion: InsertionCall): string {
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
export function removeMember(text: string, object: Node, member: Member): string {
  const members = object.members ?? [];
  const at = members.indexOf(member);
  if (members.length === 1) return text.slice(0, object.start + 1) + text.slice(object.end - 1);
  if (at < members.length - 1) return text.slice(0, member.keyStart) + text.slice(members[at + 1].keyStart);
  return text.slice(0, members[at - 1].value.end) + text.slice(member.value.end);
}
