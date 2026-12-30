// @ts-check
/** Where each value of a JSON text sits: the text read into a tree of spans. The text is valid JSON, so nothing is checked again. */
import type { Member,Node } from "../json-edit.types.ts";

const WHITESPACE = " \t\r\n";
const LITERAL = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

/**
 * The value that starts at `at`, with its span and, for an object or a list, what it holds. The text is valid JSON, so this reads it without checking it again.
 * @param text the JSON text
 * @param at the index the value starts at, before any whitespace
 */
export function parseNode(text: string, at: number): Node {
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
