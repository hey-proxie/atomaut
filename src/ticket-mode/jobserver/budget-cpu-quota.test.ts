/** HEY-477: `atomaut budget run` starts a fixed command's scope with a CPU quota of one core a job */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { main } from "./budget-command.ts";
import { command } from "./budget-command.test.support.ts";
import type { Host, Run } from "./budget-command.test.support.types.ts";

/** What `budget run` with `flags`, on the host `over` describes, starts: its program, its quota arguments and the `PYTHON_CPU_COUNT` it is told. */
async function started(flags: readonly string[], over: Host = {}) {
  const { deps, ran } = await command(over);
  await main(["run", "--name=suite", ...flags, "--", "make"], deps);
  const [{ argv, env }] = ran as [Run];
  return [argv[0], argv.filter((argument) => argument.startsWith("CPUQuota")), env.PYTHON_CPU_COUNT];
}

test("HEY-477: a fixed and a --single command's scope start with a quota of one core a job, and Python is told as many", async () => {
  assert.deepEqual(await started(["--jobs=3"]), ["systemd-run", ["CPUQuota=300%"], "3"]);
  assert.deepEqual(await started(["--single"]), ["systemd-run", ["CPUQuota=100%"], "1"]);
});

test("HEY-477: a caller's own PYTHON_CPU_COUNT is kept", async () => {
  assert.deepEqual(await started(["--jobs=3"], { env: { PYTHON_CPU_COUNT: "7" } }), ["systemd-run", ["CPUQuota=300%"], "7"]);
});

test("HEY-477: an elastic command starts with no quota and no PYTHON_CPU_COUNT, so its pool can still grow", async () => {
  assert.deepEqual(await started(["--elastic", "--jobs=3"]), ["systemd-run", [], undefined]);
});

test("HEY-477: a command in no scope is told Python nothing", async () => {
  assert.deepEqual(await started(["--jobs=3"], { env: { [RUN_UNIT_ENV]: "" } }), ["make", [], undefined]);
});
