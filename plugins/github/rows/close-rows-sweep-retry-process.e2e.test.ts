/** The one real start of the sweep (`close-rows-sweep-retry-process.test.ts` runs its entry in process): the program, its exit code, and the refusal it reads off a real `gh`. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";

const SWEEP = fileURLToPath(new URL("../../../src/commands/close-rows-sweep-cli.ts", import.meta.url));

test("the 4xx clause, end to end: a 404 exits CANNOT ASK after one read, switch ON, and is not retried", () => {
  const directory = temporaryDirectory("close-rows-sweep-retry-");
  const calls = join(directory, "calls.log");
  appendFileSync(calls, "");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\ncase "$*" in *"pullRequests("*) echo list >> "${calls}"; echo 'gh: HTTP 404' >&2 ;; esac\nexit 1\n`);
  chmodSync(join(directory, "gh"), 0o755);
  const run = spawnSync(process.execPath, [SWEEP], { cwd: directory, encoding: "utf8", env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, GITHUB_REPOSITORY: "a11ign/agent-org", SWEEP_RETRY_TRANSIENT: "1" } });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(readFileSync(calls, "utf8"), "list\n", "one read");
});
