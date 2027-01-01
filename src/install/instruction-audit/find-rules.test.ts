/** HEY-639: what the audit takes for a rule, and what it leaves alone. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { findRules, withoutFrontMatter } from "./find-rules.ts";

const MARKDOWN = [
  "# Always a heading, never a rule",
  "",
  "The cache is a folder under node_modules. You must run the check before a push.",
  "",
  "- **Lint:** `npm run lint`. Run it after",
  "  each edit.",
  "- **Tests** are in `src/`. A test file starts no program, only through a helper.",
  "- The flag `--only` is printed.",
  "",
  "```",
  "never read this",
  "```",
  "| must | a table |",
].join("\n");

test("HEY-639: a rule is a sentence with an order, at the line its block starts, and an explanation is none", () => {
  assert.deepEqual(findRules("AGENTS.md", MARKDOWN).map(({ line, text }) => [line, text]), [
    [3, "You must run the check before a push."],
    [5, "Run it after each edit."],
    [7, "A test file starts no program, only through a helper."],
  ]);
});

test("HEY-639: a skill's front matter is left blank, so each later line keeps its number", () => {
  assert.equal(withoutFrontMatter("---\nname: x\n---\nNever merge."), "\n\n\nNever merge.");
});
