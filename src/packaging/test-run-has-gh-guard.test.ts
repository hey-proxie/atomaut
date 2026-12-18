/**
 * no-token: gh -- resolves `gh` with `command -v` and never runs it.
 *
 * HEY-178: the suite as configured has the `gh` guard (`src/test-run-gh.ts`). Inside a real run, `gh` in a child process is the shim in the directory
 * `AGENT_ORG_TEST_GH_GUARD` names, and the run carries no token variable. `scripts/rstest/rstest.config.ts` is what lays it, and a run that does not has nothing to name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { GH_TOKEN_ENV, TEST_GH_GUARD_ENV } from "../test-run-gh.ts";

test("in this run, `command -v gh` in a child process is the shim of the directory the guard names", () => {
  const dir = process.env[TEST_GH_GUARD_ENV];
  assert.ok(dir, `${TEST_GH_GUARD_ENV} is not set: scripts/rstest/rstest.config.ts lays the guard, and a run that skips it has none`);
  const result = spawnSync("/bin/sh", ["-c", "command -v gh"], { env: process.env, encoding: "utf8" });
  assert.equal(result.stdout.trim(), join(dir, "gh"));
});

test("this run carries no token variable for gh", () => {
  for (const name of GH_TOKEN_ENV) assert.equal(process.env[name], undefined, name);
});
