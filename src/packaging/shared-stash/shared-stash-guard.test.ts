/**
 * How `stash:whose` reads a stash's subject and prints it. The guard itself, the real `reference-transaction` hook over real worktrees, is `shared-stash-guard.e2e.test.ts`.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { ownerOf, stashLines } from "../../worktree/stash-whose.ts";

test("stash:whose reads the branch out of BOTH subject shapes", () => {
  assert.deepEqual(ownerOf("WIP on agent/foo: abc1234 some commit"), { branch: "agent/foo", label: null });
  assert.deepEqual(ownerOf("On agent/foo: my message"), { branch: "agent/foo", label: "my message" });
  assert.deepEqual(ownerOf("something else entirely"), { branch: null, label: null },
    "an unrecognised shape must not be guessed at -- 'cannot tell' and 'no branch' differ");
});

test("stash:whose calls out an unlabelled stash, since the guard cannot reach ones already made", () => {
  const lines = stashLines([{ ref: "stash@{0}", subject: "WIP on agent/foo: abc1234 c" }]);
  assert.match(lines[0], /on agent\/foo/);
  assert.match(lines[0], /NO MESSAGE/);
  assert.match(stashLines([])[0], /No stashes/,
    "empty must read as empty rather than as an error");
});
