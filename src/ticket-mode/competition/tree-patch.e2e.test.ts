import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { treePatch } from "../../ticket-eval/judge/tree-diff.ts";

/** One byte in Latin-1, which is not UTF-8. */
const E_ACUTE = "\u{E9}";

const FILES = { ".gitattributes": "*.bat text eol=crlf\n", "run.bat": "echo one\r\necho two\r\n", "fx/node_modules/x/index.js": "kept\n" };

test("HEY-641: a tracked dependency folder and a file with CRLF endings are no change of a builder's, and a change to the latter applies", () => {
  const root = temporaryDirectory("atomaut-test-tree-patch-");
  const base = join(root, "base");
  mkdirSync(join(base, "fx", "node_modules", "x"), { recursive: true });
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(base, name), text);
  fixtureGit(base, "init", "--quiet", "--initial-branch=main");
  fixtureGit(base, "add", "--all", "--force");
  fixtureGit(base, "commit", "--quiet", "--message", "the start");
  const built = join(root, "built");
  cpSync(base, built, { recursive: true });
  assert.deepEqual(treePatch(base, built), { patch: "", changedLines: 0 });
  writeFileSync(join(built, "run.bat"), "echo one\r\necho three\r\n");
  const { patch, changedLines } = treePatch(base, built);
  assert.equal(changedLines, 2);
  writeFileSync(join(root, "change.patch"), patch, "latin1");
  fixtureGit(base, "apply", "--binary", join(root, "change.patch"));
  assert.equal(fixtureGit(base, "status", "--porcelain").trim(), "M run.bat");
  writeFileSync(join(built, "blob.bin"), new Uint8Array([0, 1, 255]));
  writeFileSync(join(built, "latin.txt"), `caf${E_ACUTE}\n`, "latin1");
  const binary = treePatch(base, built);
  assert.equal(binary.changedLines, 2, "a binary file counts one line, beside the one line of the other");
  assert.ok(binary.patch.includes(`+caf${E_ACUTE}`), "a byte that is not UTF-8 is carried as it is");
});
