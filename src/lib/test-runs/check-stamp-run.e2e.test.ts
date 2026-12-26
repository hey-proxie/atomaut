// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git`, and `check:changed` itself, over repositories this file makes in temporary directories; nothing reaches `gh`, `herdr` or the network
/** The whole of `check:changed` over a real repository: what it stamps (HEY-137). Its decisions about the stamp are in `check-stamp.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../../scripts/check-changed-program.ts";
import { gitOutput, readStamp, stampPathOf } from "./check-stamp.ts";
import { copiedRepository } from "./copied-repository-fixture.ts";

const commit = (root: string): void => {
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
};

/** A repository on `main` with one commit: a manifest whose `typecheck` passes, a `.gitignore`, and a note. */
const built = copiedRepository("check-stamp-run-", (root) => {
  gitOutput(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", scripts: { typecheck: "exit 0", "check:changed": "true" } }));
  writeFileSync(join(root, ".gitignore"), "node_modules/\n*.log\n");
  writeFileSync(join(root, "NOTES.md"), "one\n");
  commit(root);
  return { root };
});

test("a check that passes stamps the tree it checked, uncommitted changes included", async () => {
  const { root } = built();
  writeFileSync(join(root, "NOTES.md"), "two\n");
  assert.equal(await main([], root), 0);
  const stamp = readStamp(root);
  assert.ok(stamp);
  const headTree = () => gitOutput(root, ["rev-parse", "HEAD^{tree}"]);
  assert.notEqual(stamp.tree, headTree());
  commit(root);
  assert.equal(stamp.tree, headTree());
});

test("a working copy git cannot add still runs the check, and leaves no stamp", async () => {
  const { root } = built();
  gitOutput(root, ["init", "-q", "nested"]);
  writeFileSync(join(root, "nested", "a.md"), "a\n");
  assert.equal(await main([], root), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
});
