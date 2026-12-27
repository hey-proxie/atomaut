/** HEY-474: the runner's preparation makes units with the live board's names, so it refuses to run anywhere but GitHub Actions. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../../../scripts/host-tests/prepare-runner.sh", import.meta.url));

/** No program can be found, so a script that lost its refusal still does nothing. */
const NOTHING_TO_FIND = { PATH: "/nonexistent" };

test("outside GitHub Actions it refuses before it does anything", () => {
  const run = spawnSync("/bin/bash", [SCRIPT, "memory"], { env: NOTHING_TO_FIND, encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^prepare-runner: refused outside GitHub Actions/);
});
