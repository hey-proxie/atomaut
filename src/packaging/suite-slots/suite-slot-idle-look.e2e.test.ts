/**
 * WHAT ONE LOOK OF THE IDLE RULE READS OF A PROCESS (HEY-506): the watch's own `sh` functions over a made-up `/proc`, since no test can put a thread into a disk wait or
 * freeze its own cgroup.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { IDLE_FUNCTIONS } from "../../suite-slots/idle-holder.ts";

const scratch = temporaryDirectoryForFile("suite-look-");

const statOf = (state: string): string => `5 (a) b) ${state} 1 1 1 0 -1 0 0 0 0 0 10 20 3 4 20 0 2 0 100 0 0\n`;

/** `busy` and `sum` after one look at process 5 in the folder `name`, whose second thread is in `state` and whose cgroup says `frozen`. */
function look(name: string, state: string, frozen: number): string {
  const root = join(scratch, name);
  const files = {
    "proc/5/stat": statOf("S"), "proc/5/task/5/stat": statOf("S"), "proc/5/task/6/stat": statOf(state), "proc/5/cgroup": "0::/g\n",
    "cgroups/g/cgroup.events": `populated 1\nfrozen ${frozen}\n`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const script = `${IDLE_FUNCTIONS}\nproc="$1/proc"; cgroups="$1/cgroups"; dir="$1"; sum=0; busy=0; look_at 5; echo "$busy $sum"`;
  return spawnSync("/bin/sh", ["-c", script, "look", root], { encoding: "utf8" }).stdout;
}

test("a process is at work when any of its threads runs or waits for the disk, or its cgroup is frozen, and its CPU is its own and its ended children's", () => {
  assert.equal(look("sleeping", "S", 0), "0 37\n");
  assert.equal(look("disk", "D", 0), "1 37\n");
  assert.equal(look("running", "R", 0), "1 37\n");
  assert.equal(look("frozen", "S", 1), "1 37\n");
});
