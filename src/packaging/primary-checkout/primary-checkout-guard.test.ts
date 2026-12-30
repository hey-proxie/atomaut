/**
 * The command half of the primary checkout's guard: the git calls `updatePrimary` makes. The real `pre-commit` and `post-checkout` scripts, and the refusal in a real linked worktree, are `primary-checkout-guard.e2e.test.ts`.
 * The run and the build are injected, so this test never makes a real network fetch or runs a real build.
 * The shared local `main` must move with `origin/main`, or `rev-list main..<branch>` answers from a stale branch in every worktree.
 * The expected calls are owned by `update-primary-argv.ts`, not written here.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { updatePrimary } from "../../update-primary/update-primary-program.ts";
import { UPDATE_PRIMARY_ARGV } from "../update-primary/update-primary-argv.ts";

test("updatePrimary in the primary calls fetch, then checkout --detach origin/main, then moves the "
  + "shared local `main` -- and nothing else", () => {
  const primary = temporaryDirectory("a11y-primary-calls-");
  mkdirSync(join(primary, ".git"));
  const calls: string[][] = [];
  const run = (arguments_: string[]) => { calls.push(arguments_); return "abc123\n"; };
  const sha = updatePrimary(primary, { run: run, runAt: () => {} });
  assert.equal(sha, "abc123");
  assert.deepEqual(calls, UPDATE_PRIMARY_ARGV.map((argv) => [...argv]),
    "fetch, read HEAD, detach at origin/main, read the result, then ask where the shared `main` is -- "
    + "nothing else (HEAD did not move, so no lockfile diff is asked)");
});
