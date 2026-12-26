// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real git in the sandboxes these cases make; nothing reaches a network remote
/**
 * The cases of `git-sandbox.test.ts` (which says what (1) to (3) pin) that make a real sandbox repository, so that start `git`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withGitSandbox as toolchainWithGitSandbox } from "@hey-proxie/toolchain/lib/git-sandbox";
import { withGitSandbox } from "./git-sandbox.ts";
import type { LateWriter } from "./git-sandbox.types.ts";

/** How many removals a late writer undoes, in `lateWriter`. */
const UNDONE_REMOVALS = 2;

/**
 * A removal that a late writer undoes: the tree is removed, and then the writer puts a file back into `.git/objects`, as a detached `git` would. The first
 * `undone` removals are undone, so what is left after them is a directory that exists although `rmSync` returned. Driven by call count and not by a child
 * process on a clock: CI's first version of this test used a child writing for 600 ms, and on a loaded runner the child was descheduled for longer than the
 * helper waited (or ran out before the removal), so the test passed or failed with the load and not with the helper.
 */
function lateWriter(): LateWriter {
  let removals = 0;
  return {
    remove: (directory) => {
      removals++;
      rmSync(directory, { recursive: true, force: true });
      if (removals > UNDONE_REMOVALS) return;
      mkdirSync(join(directory, ".git/objects/late"), { recursive: true });
      writeFileSync(join(directory, ".git/objects/late/f"), "x");
    },
    removals: () => removals,
  };
}

test("A11-301 (1) CONTROL: after a removal that a late writer undoes, the toolchain's helper refuses with SandboxNotRemovedError", () => {
  const writer = lateWriter();
  let directory = "";
  assert.throws(
    () => toolchainWithGitSandbox((box) => { directory = box.dir; }, undefined, { remove: writer.remove }),
    (error: unknown) => Error.isError(error) && error.name === "SandboxNotRemovedError" && error.message.includes(directory),
  );
  assert.equal(writer.removals(), 1, "the toolchain's helper removes once");
  rmSync(directory, { recursive: true, force: true });
});

test("A11-301 (1) BEHAVIOUR: this repository's helper removes the whole tree again, and the directory is gone when it returns", () => {
  const writer = lateWriter();
  let directory = "";
  withGitSandbox((box) => { directory = box.dir; }, { plan: { remove: writer.remove, pauseMs: 1, settleMs: 1 } });
  assert.ok(directory.length > 0);
  assert.equal(existsSync(directory), false, "gone when the helper returns");
  assert.equal(writer.removals(), UNDONE_REMOVALS + 1, "one removal per undoing, and the one that held");
});

test("A11-301 (2) CONTROL: a removal that never takes effect is still SandboxNotRemovedError, and the survivor is described first", () => {
  const lines: string[] = [];
  let directory = "";
  assert.throws(
    () => withGitSandbox((box) => { directory = box.dir; }, { plan: { remove: () => {}, attempts: 3, pauseMs: 1, report: (line) => { lines.push(line); } } }),
    (error: unknown) => Error.isError(error) && error.name === "SandboxNotRemovedError" && error.message.includes(directory),
  );
  assert.equal(lines.length, 1);
  assert.ok(lines[0]?.includes(directory) && lines[0].includes(".git"), `the report names the directory and what is in it: ${lines[0]}`);
  rmSync(directory, { recursive: true, force: true });
});

test("A11-301 (2) BEHAVIOUR: the last transient refusal is named in the report, so its errno is not lost when the directory survives", () => {
  const lines: string[] = [];
  let directory = "";
  assert.throws(
    () => withGitSandbox((box) => { directory = box.dir; }, { plan: {
      remove: () => { throw Object.assign(new Error("busy"), { code: "ENOTEMPTY" }); },
      attempts: 2,
      pauseMs: 1,
      report: (line) => { lines.push(line); },
    } }),
    (error: unknown) => Error.isError(error) && error.name === "SandboxNotRemovedError",
  );
  assert.match(lines[0] ?? "", /last refusal: ENOTEMPTY/);
  rmSync(directory, { recursive: true, force: true });
});

test("A11-301 (3) BEHAVIOUR: the sandbox repository is made with automatic maintenance off", () => {
  withGitSandbox((box) => {
    assert.equal(box.run(["config", "--get", "maintenance.auto"]).trim(), "false");
    assert.equal(box.run(["config", "--get", "gc.auto"]).trim(), "0");
  });
});
