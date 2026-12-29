/** HEY-526: which `budget run` around a break check gives cores back, and what `atomaut budget` says of one that does */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { SHARE_ENV } from "./budget-arguments.ts";
import { command, GB } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { asked, UNIT_A } from "./desk.test.support.ts";

/** Run `words` under the name `check` with `flags`, and give what the command was started with and what was said. */
async function runCheck(flags: readonly string[], words: readonly string[]) {
  const made = await command();
  assert.equal(await main(["run", "--name=check", ...flags, "--", ...words], made.deps), 0);
  return { ...made, started: made.ran[0] };
}

const BREAK_CHECK = ["timeout", "600", "atomaut", "break-check"];

test("HEY-526: a budget run around a break check that names --min-jobs is elastic, says so, keeps its low CPU weight and has no fixed quota", async () => {
  const { started, err } = await runCheck(["--jobs=10", "--min-jobs=2"], BREAK_CHECK);
  const told = JSON.parse(present(started.env[SHARE_ENV], "the share variable in the started run"));
  assert.deepEqual([told.least, told.most], [2, 10]);
  assert.match(err[0], /\(elastic: ask again with atomaut budget share --running=<n>\)$/);
  assert.ok(started.argv.includes("CPUWeight=25"), started.argv.join(" "));
  assert.ok(started.argv.every((word) => !word.startsWith("CPUQuota=")), started.argv.join(" "));
});

test("HEY-526: a break check with no --min-jobs, and another command with one, stay fixed", async () => {
  const fixed = await runCheck(["--jobs=10"], BREAK_CHECK);
  const other = await runCheck(["--jobs=10", "--min-jobs=2"], ["make"]);
  assert.deepEqual([fixed.started.env[SHARE_ENV], other.started.env[SHARE_ENV]], [undefined, undefined]);
});

test("HEY-526: budget says which lease gives cores back, in words and in --json", async () => {
  const { deps, desk, world, out } = await command();
  asked(desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 1, elastic: true });
  desk.hold({ pid: 2, name: "other", jobs: 6, memoryBytes: GB, at: 0 });
  world.starts = [{ key: "A11-1046", jobs: 1 }];
  await main([], deps);
  await main(["--json"], deps);
  const lines = out[0].split("\n");
  assert.ok(lines.includes("break-check (HEY-1) gives back 3 cores after its running copies: A11-1046 waits"), out[0]);
  assert.deepEqual(JSON.parse(out[1]).givingBack, [{ name: "break-check", unit: UNIT_A, cores: 3, caller: "A11-1046", more: 0 }]);
});

test("HEY-526: with no board, an elastic run does not start under its --min-jobs for want of free cores", async () => {
  const { deps, ran } = await command({ served: false });
  const local = { ...deps, local: async () => ({ jobs: 1, memoryBytes: 30 * GB, state: "calm" as const, reason: "" }) };
  assert.equal(await main(["run", "--name=check", "--jobs=8", "--min-jobs=4", "--elastic", "--", "make"], local), 0);
  assert.equal(ran[0].env.ATOMAUT_BUDGET_JOBS, "4");
});

test("HEY-526: a break check asked as elastic by its caller has no low CPU weight, as other elastic runs", async () => {
  const { started } = await runCheck(["--elastic", "--jobs=10", "--min-jobs=2"], BREAK_CHECK);
  assert.ok(!started.argv.includes("CPUWeight=25"), started.argv.join(" "));
});

test("HEY-526: a command that runs one process is still given one core", async () => {
  const { started, err } = await runCheck([], ["node", "--test", "--test-concurrency=1"]);
  assert.equal(started.env.ATOMAUT_BUDGET_JOBS, "1");
  assert.match(err[0], /runs one process at a time/);
});

test("HEY-526: with no board, an elastic run with no --min-jobs starts with the 1 job that is free", async () => {
  const { deps, ran } = await command({ served: false });
  const local = { ...deps, local: async () => ({ jobs: 1, memoryBytes: 30 * GB, state: "calm" as const, reason: "" }) };
  assert.equal(await main(["run", "--name=check", "--jobs=8", "--elastic", "--", "make"], local), 0);
  assert.equal(ran[0].env.ATOMAUT_BUDGET_JOBS, "1");
});
