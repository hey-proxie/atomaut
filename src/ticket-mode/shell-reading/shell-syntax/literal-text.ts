/**
 * The text the shell takes as written: a backslash escape, `'...'`, `$'...'`, what backquotes hold and the body of a heredoc. None of it holds a command to read while it is scanned, so each is a function of
 * the `text` and the place `from` which it starts, and gives its value and where the reading goes on.
 */
import type { PendingHeredoc } from "../shell-script.types.ts";
import type { HeredocPlace, Literal, Quoting } from "./literal-text.types.ts";

const ANSI_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r" };

/** The character after the backslash at `from` in `text`, or nothing when it joins two lines. */
export function escaped(text: string, from: number): Literal {
  const after = text[from + 1] ?? "";
  return { value: after === "\n" ? "" : after, end: from + 2 };
}

/** The `'...'` of `text` whose quote is at `from`. */
export function singleQuoted(text: string, from: number): Literal {
  const found = text.indexOf("'", from + 1);
  const end = found === -1 ? text.length : found;
  return { value: text.slice(from + 1, end), end: end + 1 };
}

/** The `$'...'` of `text` whose `$` is at `from`. */
export function ansiQuoted(text: string, from: number): Literal {
  return scanned(text, from + 2, { closing: "'", character: ansiCharacter });
}

/** What the backquotes of `text` that open at `from` hold. */
export function backquoted(text: string, from: number): Literal {
  return scanned(text, from + 1, { closing: "`", character: backquotedCharacter });
}

/** The characters of `text` from `from` up to the closing one or the end, each as the `quoting` reads it. */
function scanned(text: string, from: number, quoting: Quoting): Literal {
  const pieces: string[] = [];
  let at = from;
  while (at < text.length && text[at] !== quoting.closing) at = take(pieces, quoting.character(text, at));
  return { value: pieces.join(""), end: at + 1 };
}

/** Puts the value of `piece` with the other `pieces`, and says where the reading goes on. */
function take(pieces: string[], piece: Literal): number {
  pieces.push(piece.value);
  return piece.end;
}

function ansiCharacter(text: string, from: number): Literal {
  if (text[from] !== "\\") return { value: text[from], end: from + 1 };
  const after = text[from + 1] ?? "";
  return { value: ANSI_ESCAPES[after] ?? after, end: from + 2 };
}

function backquotedCharacter(text: string, from: number): Literal {
  const at = text[from] === "\\" && /[`\\$]/.test(text[from + 1] ?? "") ? from + 1 : from;
  return { value: text[at] ?? "", end: at + 1 };
}

/** The lines of `heredoc` from the `place` to its marker, which is taken too. */
export function heredocBody(place: HeredocPlace, heredoc: PendingHeredoc): Literal {
  const { text } = place;
  const lines: string[] = [];
  let { from: at } = place;
  while (at < text.length && !closes({ ...place, from: at }, heredoc)) at = take(lines, lineAt(text, at));
  return { value: lines.join("\n"), end: pastMarker({ ...place, from: at }, heredoc) };
}

function lineAt(text: string, from: number): Literal {
  const end = lineEnd(text, from);
  return { value: text.slice(from, end), end: end + 1 };
}

/** Where the line of `text` that holds `from` ends. */
export function lineEnd(text: string, from: number): number {
  const end = text.indexOf("\n", from);
  return end === -1 ? text.length : end;
}

/** Whether the line of `text` at `from` is the closing marker, the `delimiter`: behind tabs when `indented`, and before a `)` when `isNested`. */
function closes({ text, from, isNested }: HeredocPlace, { delimiter, indented }: PendingHeredoc): boolean {
  const written = text.slice(from, lineEnd(text, from));
  const line = indented ? written.replace(/^\t+/, "") : written;
  return line === delimiter || (isNested && line.startsWith(`${delimiter})`));
}

/** Past the closing marker, the `delimiter`, found in `text` from `from`: its line, or when `isNested` in `$(...)` the marker alone if the `)` follows it. */
function pastMarker({ text, from, isNested }: HeredocPlace, { delimiter }: PendingHeredoc): number {
  const at = text.indexOf(delimiter, from);
  if (at !== -1 && isNested && text[at + delimiter.length] === ")") return at + delimiter.length;
  return lineEnd(text, from) + 1;
}
