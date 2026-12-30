/** HEY-610: what the board ends a cut-off sandbox with on this machine: the text of a file, and SIGKILL */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { liveCutOffSeams } from "./cut-off-sandboxes.ts";

test("HEY-610: the live reads give a file's text, and the live kill is SIGKILL", async () => {
  const directory = temporaryDirectory("cut-off-");
  writeFileSync(join(directory, "cgroup.procs"), "7\n");
  const seams = liveCutOffSeams(async () => directory, () => {});
  assert.equal(await seams.sliceDir(), directory);
  assert.equal(await seams.read(join(directory, "cgroup.procs")), "7\n");
  const child = spawn("sleep", ["60"]);
  const exited = once(child, "exit");
  await once(child, "spawn");
  seams.kill(child.pid as number);
  const [, signal] = await exited;
  assert.equal(signal, "SIGKILL");
});
