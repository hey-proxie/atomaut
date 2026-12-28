import assert from "node:assert/strict";
import { test } from "node:test";

import { ESCAPE_CHARACTER as ESC, stripAnsi } from "./strip-ansi.ts";

const BELL = "\u{7}";
const BACKSLASH = "\\";

test("a link that ends at a bell or at an escape and a backslash is stripped, and its words stay", () => {
  assert.equal(stripAnsi(`${ESC}]8;;https://example.com${BELL}here${ESC}]8;;${BELL}.`), "here.");
  assert.equal(stripAnsi(`${ESC}]8;;https://example.com${ESC}${BACKSLASH}here${ESC}]8;;${ESC}${BACKSLASH}.`), "here.");
});

test("a title with no end loses only its start, so no text after it goes missing", () => {
  assert.equal(stripAnsi(`${ESC}]0;title\nnext line`), "0;title\nnext line");
});

test("cursor moves and a cursor's shape are stripped, and an escape that starts nothing stays", () => {
  assert.equal(stripAnsi(`${ESC}[?25la${ESC}[2 qb${ESC}[5dc`), "abc");
  assert.equal(stripAnsi(`a${ESC}é`), `a${ESC}é`);
});
