import assert from "node:assert/strict";
import { test } from "node:test";

import { ScriptBuilder } from "../shell-script.ts";
import type { PendingHeredoc } from "../shell-script.types.ts";
import { ansiQuoted, backquoted, escaped, heredocBody, singleQuoted } from "./literal-text.ts";

const heredoc = (over: Partial<PendingHeredoc> = {}): PendingHeredoc => ({ delimiter: "EOF", indented: false, literal: true, command: new ScriptBuilder().command, ...over });

test("a backslash gives the character after it, and nothing when it joins two lines", () => {
  assert.deepEqual(escaped(String.raw`a\ b`, 1), { value: " ", end: 3 });
  assert.deepEqual(escaped("a\\\nb", 1), { value: "", end: 3 });
});

test("single quotes hold everything up to the next one, or to the end when none follows", () => {
  assert.deepEqual(singleQuoted(String.raw`x'a\b'c`, 1), { value: String.raw`a\b`, end: 6 });
  assert.deepEqual(singleQuoted("'open", 0), { value: "open", end: 6 });
});

test("$'...' reads its escapes, and an escaped quote does not close it", () => {
  assert.deepEqual(ansiQuoted(String.raw`$'a\n\'b'c`, 0), { value: "a\n'b", end: 9 });
});

test("backquotes lose the backslash before a backquote, a backslash or a dollar, and keep any other", () => {
  assert.deepEqual(backquoted("`a \\`b\\` \\n`c", 0), { value: String.raw`a ${"`b`"} \n`, end: 12 });
});

test("a heredoc ends at the line that is its marker, behind tabs only when it is indented", () => {
  const text = "one\n\tEOF\nEOF\nnext";
  assert.deepEqual(heredocBody({ text, from: 0, isNested: false }, heredoc()), { value: "one\n\tEOF", end: 13 });
  assert.deepEqual(heredocBody({ text, from: 0, isNested: false }, heredoc({ indented: true })), { value: "one", end: 9 });
});

test("a heredoc in $(...) may end at a marker that the closing bracket follows, which is left to read", () => {
  const text = "one\nEOF) rest";
  assert.deepEqual(heredocBody({ text, from: 0, isNested: true }, heredoc()), { value: "one", end: 7 });
  assert.equal(heredocBody({ text, from: 0, isNested: false }, heredoc()).value, "one\nEOF) rest");
});
