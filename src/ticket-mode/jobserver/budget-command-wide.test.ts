/** HEY-528: which `budget run` starts wide, and what its scope and its command are told */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import type { CanaryShell } from "../../lib/stand-ins/canary-run-fixture.types.ts";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { heldJobs } from "../../break-check/share.ts";
import { CORES_ENV, JOBS_ENV, SHARE_ENV } from "./budget-arguments.ts";
import { command, GB } from "./budget-command.test.support.ts";
import type { Host, Run } from "./budget-command.test.support.types.ts";
import { main } from "./budget-command.ts";

/** `budget run` with `flags` of `running`, on a host where 1 core is free beside another lease, with `over` in place of it. */
async function ranOn(flags: readonly string[], running: readonly string[], over: Host = {}) {
  const made = await command(over);
  made.desk.hold({ pid: 2, name: "other", jobs: 11, memoryBytes: GB, at: 0 });
  const code = await main(["run", "--name=suite", ...flags, "--", ...running], made.deps);
  return { ...made, code, started: made.ran[0] as Run | undefined };
}

const quotaOf = (started: Run | undefined): string[] => started!.argv.filter((argument) => argument.startsWith("CPU"));

test("HEY-528: a test run on 1 free core starts all its workers, with a quota of one core each and its memory", async () => {
  const { started, err } = await ranOn([], ["pnpm", "test"]);
  assert.deepEqual(quotaOf(started), ["CPUQuota=800%", "CPUWeight=25"]);
  assert.deepEqual([started!.env[JOBS_ENV], started!.env.PYTHON_CPU_COUNT, started!.env[SHARE_ENV]], ["8", "8", undefined]);
  assert.equal(err[0], "budget: 1 core now of 8, 4.0 GB for suite (no --memory named: may use 8.0 GB, stopped past 12.0 GB; what it does not use goes back) (starts 8 jobs; the board gives it more cores as they come free)");
});

test("HEY-528: MemoryMax comes from all the workers, not the cores", async () => {
  const { started } = await ranOn(["--jobs=6", "--min-jobs=1", "--memory=6G"], ["pnpm", "test"]);
  assert.ok(started!.argv.includes(`MemoryMax=${9 * GB}`), started!.argv.join(" "));
  assert.equal(started!.env[JOBS_ENV], "6");
});

test("HEY-528: a named total with no --jobs is booked and capped whole, and no worker count lowers it", async () => {
  const made = await command();
  await main(["run", "--name=suite", "--memory=8G", "--", "pnpm", "test"], made.deps);
  const [{ argv, env }] = made.ran as [Run];
  assert.ok(argv.includes(`MemoryMax=${12 * GB}`), argv.join(" "));
  assert.equal(env.ATOMAUT_BUDGET_MEMORY, String(8 * GB));
});

test("HEY-528: a wide run is told the cores it holds beside its workers, which break-check shares out", async () => {
  const { started } = await ranOn([], ["pnpm", "test"]);
  assert.deepEqual([started!.env[CORES_ENV], heldJobs(started!.env)], ["1", 1]);
});

test("HEY-528: --wide starts a script's suite wide", async () => {
  const { started } = await ranOn(["--wide"], ["sh", "suite.sh"]);
  assert.deepEqual(quotaOf(started), ["CPUQuota=800%", "CPUWeight=25"]);
});

test("HEY-528: another command, an elastic or one-process one, one that asks for all its jobs or none, and a break check, do not start wide", async () => {
  for (const [flags, running] of [[[], ["make"]], [["--elastic"], ["pnpm", "test"]], [["--single"], ["pnpm", "test"]], [["--jobs=1", "--min-jobs=1"], ["pnpm", "test"]], [[], ["atomaut", "break-check"]]] as const) {
    const { started } = await ranOn(flags, running);
    assert.deepEqual([started!.env[JOBS_ENV], started!.env[CORES_ENV]], ["1", undefined], `${flags.join(" ")} ${running.join(" ")}`);
  }
});

test("HEY-528: a run with no scope does not start wide", async () => {
  const { started } = await ranOn([], ["pnpm", "test"], { env: { [RUN_UNIT_ENV]: "" } });
  assert.equal(started!.env[JOBS_ENV], "1");
});

test("HEY-528: --wide with --single or --elastic, and acquire --wide, are usage errors", async () => {
  for (const flag of ["--single", "--elastic"]) {
    const { code } = await ranOn(["--wide", flag], ["make"]);
    assert.equal(code, 2, flag);
  }
  const { deps, err } = await command();
  assert.equal(await main(["acquire", "--name=suite", "--wide"], deps), 2);
  assert.match(err[0]!, /acquire takes no --wide/);
});

test("HEY-528: a board that names no workers, as an older one does, starts the run as before", async () => {
  const made = await command();
  const acquire = made.desk.acquire.bind(made.desk);
  made.desk.acquire = (ask, reply) => acquire({ ...ask, wide: false }, reply);
  await main(["run", "--name=suite", "--jobs=3", "--", "pnpm", "test"], made.deps);
  assert.deepEqual(quotaOf(made.ran[0]), ["CPUQuota=300%", "CPUWeight=25"]);
  assert.equal(made.ran[0]!.env[JOBS_ENV], "3");
});

test("HEY-528: the words say how many were asked when memory fits fewer workers, and not when all fit", async () => {
  const cut = await ranOn(["--jobs=40", "--min-jobs=1"], ["pnpm", "test"]);
  assert.match(cut.err[0]!, /\(starts \d+ jobs of 40 asked, as many as memory fits; /);
  const all = await ranOn(["--jobs=6", "--min-jobs=1", "--memory=6G"], ["pnpm", "test"]);
  assert.match(all.err[0]!, /6\.0 GB for suite.*\(starts 6 jobs; /);
});

test("HEY-528: --help says --wide and what it is for", async () => {
  const { deps, out } = await command();
  await main(["run", "--help"], deps);
  assert.match(out.join("\n"), /--single \| --elastic \| --wide/);
  assert.match(out.join("\n"), /--wide is for a test suite that a script or a shell starts/);
});

test("HEY-528: a clash of --wide says which flags", async () => {
  const { err } = await ranOn(["--wide", "--single"], ["make"]);
  assert.match(err.join("\n"), /--wide goes with neither --elastic nor --single/);
});

test("HEY-528: a shell takes --wide as a flag of budget's own", () => {
  const cli = fileURLToPath(new URL("../../commands/ticket-mode/jobserver/budget-cli.ts", import.meta.url));
  const { status, output } = runNode({ env: process.env } as CanaryShell, process.cwd(), [cli, "run", "--wide"]);
  assert.equal(status, 2);
  assert.match(output, /run needs --name/);
});
