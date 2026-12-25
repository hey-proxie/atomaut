// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the installer is run into a temporary directory, and the door is read, never run
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { door, PRE_3030 } from "./verdict-door.test.support.ts";

test("the plugin ships the verdict door and the program that installs it, as absolute paths of files that are there", () => {
  const { source, installer } = door();
  assert.ok(source.endsWith("plugins/github/reviewer/pr-review-verdict.sh") && installer.endsWith("plugins/github/reviewer/install-reviewer-bin.sh"), `${source} and ${installer}`);
  for (const file of [source, installer]) assert.ok(statSync(file).size > 0, `${file} is a file with content`);
});

test("the positive control IS the incident: the pre-#3030 door is 7,227 bytes and the one the plugin ships is not", () => {
  assert.equal(Buffer.byteLength(PRE_3030), 7227);
  assert.notEqual(PRE_3030, readFileSync(door().source, "utf8"));
});

test("the installer's default destination is the spelling every order prints: $HOME/reviewer/bin/pr-review-verdict", () => {
  const line = readFileSync(door().installer, "utf8").split("\n").find((fileLine) => fileLine.startsWith("dest="));
  assert.match(line ?? "", /\$\{A11Y_REVIEWER_BIN:-\$HOME\/reviewer\/bin\}\/pr-review-verdict\}?"?$/);
});
