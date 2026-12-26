// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the sweep runs as a subprocess with a fake `gh` first on PATH; nothing reaches the real `gh` or the network
/** The one real start of the sweep (`close-rows-sweep-retry-process.test.ts` runs its entry in process): the program, its exit code, and the refusal it reads off a real `gh`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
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
