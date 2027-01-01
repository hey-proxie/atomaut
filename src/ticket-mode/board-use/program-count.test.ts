/** HEY-677: the programs the board starts are counted by name */
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { test } from "node:test";

import type { MadeChild } from "./board-use.types.ts";
import { countProgramsOfThisThread, countProgramStart, MAX_PROGRAMS, OTHER, programName, programStarts } from "./program-count.ts";

test("a program is counted under its file's name, and git under its subcommand", () => {
  assert.equal(programName("/usr/bin/gh", ["api", "x"]), "gh");
  assert.equal(programName("git", ["-C", "/repo", "-c", "a=b", "--no-optional-locks", "ls-tree", "HEAD"]), "git ls-tree");
  assert.equal(programName("git", ["--git-dir=/repo/.git", "--work-tree", "/repo", "log"]), "git log");
  assert.equal(programName("git", ["--version"]), "git");
});

test("a start the channel tells of is counted once its file is set", async () => {
  countProgramsOfThisThread();
  const child: MadeChild = {};
  channel("child_process").publish({ process: child });
  Object.assign(child, { spawnfile: "/usr/bin/git", spawnargs: ["/usr/bin/git", "-C", "/repo", "rev-parse", "HEAD"] });
  channel("child_process").publish({ process: {} });
  await Promise.resolve();
  assert.deepEqual(programStarts(), { "git rev-parse": 1 });
});

test("past the most names kept, a new one is counted as other and a kept one still under its own", () => {
  for (let index = 0; index <= MAX_PROGRAMS; index += 1) countProgramStart(`program-${index}`, []);
  countProgramStart("program-0", []);
  const counted = programStarts();
  assert.equal(Object.keys(counted).filter((name) => name !== OTHER).length, MAX_PROGRAMS);
  assert.deepEqual([counted["program-0"], counted[OTHER]], [2, 2]);
});
