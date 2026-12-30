import assert from "node:assert/strict";
import { test } from "node:test";

import { ANSWER_CHARS } from "../../pool/pool-answer/answer-refusals.ts";
import { carryOverText } from "./close-words.ts";

const REPOSITORY = "a11ign/lab";
const URL = `https://github.com/${REPOSITORY}/pull/7`;
const HEAD = "f".repeat(40);

test("A11-477: a carry-over too long for a Decisions entry is cut by whole items, files first, and keeps the compare link that holds them all", () => {
  const pull = { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" };
  const commits = Array.from({ length: 60 }, (_, at) => ({ sha: String(at).padStart(40, "c"), subject: `feat: commit number ${at} ${"x".repeat(60)}` }));
  const files = Array.from({ length: 300 }, (_, at) => `src/a/long/path/to/file-${at}.ts`);
  const text = carryOverText({ number: 7, url: URL, base: "main", branch: "b", head: HEAD, commits, files, filesComplete: false }, pull);
  assert.ok(text.length <= ANSWER_CHARS, `${text.length} characters`);
  assert.match(text, /changing 300 files \(and 300 more\) \(the host listed part of the files\)\./, "every file is cut before a commit is");
  assert.match(text, /60 commits \(c{7} feat: commit number 0 x+; .*; and \d+ more\)/);
  assert.ok(text.endsWith(`Compare: https://github.com/${REPOSITORY}/compare/main...${HEAD}. The branch is left in place.`));
});
