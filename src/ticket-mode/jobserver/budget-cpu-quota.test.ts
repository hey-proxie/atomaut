/** HEY-477: `atomaut budget run` starts a fixed command's scope with a CPU quota of one core a job */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { command } from "./budget-command.test.support.ts";
import type { Host, Run } from "./budget-command.test.support.types.ts";
import { main } from "./budget-command.ts";
import type { CommandDependencies } from "./index.types.ts";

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

/** The CPU weight arguments of the scope that `budget run` with `flags` starts `running` in. */
async function weightOf(flags: readonly string[], running: readonly string[]) {
  const { deps, ran } = await command();
  await main(["run", "--name=suite", ...flags, "--", ...running], deps);
  const [{ argv }] = ran as [Run];
  return argv.filter((argument) => argument.startsWith("CPUWeight"));
}

test("HEY-501: the scope of a test run starts with a low CPU weight, and that of another or an elastic command with none", async () => {
  assert.deepEqual(await weightOf(["--jobs=3"], ["pnpm", "test"]), ["CPUWeight=25"]);
  assert.deepEqual(await weightOf(["--single"], ["pnpm", "test"]), ["CPUWeight=25"]);
  assert.deepEqual(await weightOf(["--jobs=3"], ["make"]), []);
  assert.deepEqual(await weightOf(["--elastic", "--jobs=3"], ["pnpm", "test"]), []);
});

/** The flag `budget run` starts a shell script with its own variable with, where `systemd-run` takes what `probe` says. */
async function scriptStarted(probe: CommandDependencies["canScope"]): Promise<readonly string[]> {
  const { deps, ran } = await command();
  await main(["run", "--name=suite", "--", "sh", "-c", "echo ${x}"], { ...deps, canScope: probe });
  const [{ argv }] = ran as [Run];
  assert.deepEqual([argv[0], ...argv.slice(-4)], ["systemd-run", "--", "sh", "-c", "echo ${x}"]);
  return argv.filter((argument) => argument.startsWith("--expand-environment"));
}

test("HEY-501: a command's words are kept as given where systemd-run takes the flag for it, and it gets a scope where it does not", async () => {
  assert.deepEqual(await scriptStarted(async () => true), ["--expand-environment=no"]);
  assert.deepEqual(await scriptStarted(async (properties) => !properties.includes("--expand-environment=no")), []);
});
