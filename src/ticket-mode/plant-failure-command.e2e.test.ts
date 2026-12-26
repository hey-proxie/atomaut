// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs /bin/sh over a temporary directory; no unit is started
/** HEY-412: the planted unit's script, run as systemd runs it: a first run, then the restart. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { failsOnce } from "./plant-failure-command.ts";

const run = (script: string): number | null => spawnSync("/bin/sh", ["-c", script]).status;

test("HEY-412: the planted script exits 1 once, then 0 on the restart, and leaves no mark", { skip: process.platform !== "linux" }, () => {
  const marker = join(temporaryDirectory("planted-"), "atomaut-planted-failure-abc.service");
  assert.equal(run(failsOnce(marker)), 1);
  assert.equal(run(failsOnce(marker)), 0);
  assert.equal(existsSync(marker), false);
});

test("HEY-412: a planted script that cannot make its mark succeeds, so it is never restarted for ever", { skip: process.platform !== "linux" }, () => {
  const marker = join(temporaryDirectory("planted-"), "no-such-folder", "mark");
  assert.equal(run(failsOnce(marker)), 0);
});
