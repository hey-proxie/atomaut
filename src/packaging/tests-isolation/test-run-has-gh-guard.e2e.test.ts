// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_CREDENTIAL_ENV -- only the names of the variables are read; resolves `gh` with `command -v` and never runs it
/**
 * HEY-178: the suite as configured has the `gh` guard (`src/test-host/test-run-gh.ts`). Inside a real run, `gh` in a child process is the shim in the directory
 * `ATOMAUT_TEST_GH_GUARD` names, and the run carries no token variable. `scripts/rstest/rstest.config.ts` is what lays it, and a run that does not has nothing to name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";
import { TEST_GH_GUARD_ENV } from "../../test-host/test-run-gh.ts";

const runRoot = process.env[RUN_ROOT_ENV];
const UNDER_CONFIG = runRoot ? false : "not run by scripts/rstest/rstest.config.ts (no private TMPDIR run root), which is what lays the guard";

test("in this run, `command -v gh` in a child process is the shim of the directory the guard names", { skip: UNDER_CONFIG }, () => {
  const directory = process.env[TEST_GH_GUARD_ENV];
  assert.ok(directory, `${TEST_GH_GUARD_ENV} is not set: scripts/rstest/rstest.config.ts lays the guard, and a run that skips it has none`);
  const result = spawnSync("/bin/sh", ["-c", "command -v gh"], { env: process.env, encoding: "utf8" });
  assert.equal(result.stdout.trim(), join(directory, "gh"));
});
