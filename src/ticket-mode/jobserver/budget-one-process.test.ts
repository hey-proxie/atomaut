// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a socket in a throwaway folder over a desk in memory; the command to run is never started
/** HEY-434: `budget run` of a command known to run one process takes one core unless the flags say otherwise, `--single` is one core, and `--help` prints the usage */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { JOBS_ENV } from "./budget-arguments.ts";
import { main } from "./budget-command.ts";
import { command } from "./budget-command.test.support.ts";
import type { Host } from "./budget-command.test.support.types.ts";
import type { CommandDependencies } from "./index.types.ts";

/** What a `run` of `argv` holds while its command runs on the host `over` describes, its command's `ATOMAUT_BUDGET_JOBS`, and what was said. */
async function ranUnder(argv: readonly string[], over: Host = {}) {
  const made = await command(over);
  let held: (readonly [number, boolean, boolean])[] = [];
  const run: CommandDependencies["run"] = async (ran, environment) => {
    held = made.desk.leases().map(({ jobs, single, elastic }) => [jobs, single === true, elastic !== undefined] as const);
    return made.deps.run(ran, environment);
  };
  const code = await main(["run", "--name=x", ...argv], { ...made.deps, run });
  return { code, held, jobs: made.ran[0]?.env[JOBS_ENV], err: made.err, ran: made.ran };
}

const ONE_CORE = "(python3 -m unittest runs one process at a time, so it has one core: pass --jobs=<n> for more)";

test("HEY-434: a run of a command known to run one process holds one job, and says why and what asks for more", async () => {
  const { held, jobs, err } = await ranUnder(["--", "timeout", "900", "python3", "-m", "unittest", "discover"]);
  assert.deepEqual([held, jobs], [[[1, true, false]], "1"]);
  assert.equal(err[0], `budget: 1 jobs, 2.0 GB for x ${ONE_CORE}`);
});

test("HEY-434: a command that is not known is given what is free, and no reason is said", async () => {
  const { held, err } = await ranUnder(["--", "make"]);
  assert.deepEqual(held, [[12, false, false]]);
  assert.equal(err[0], "budget: 12 jobs, 12.0 GB for x");
});

const WINNING_FLAGS = [
  [["--jobs=4"], [4, false, false]],
  [["--jobs=4", "--min-jobs=2"], [4, false, false]],
  [["--elastic"], [12, false, true]],
  [["--single"], [1, true, false]],
] as const;

for (const [flags, expected] of WINNING_FLAGS) {
  test(`HEY-434: ${flags.join(" ")} wins over the reading of the command`, async () => {
    const { held, err } = await ranUnder([...flags, "--", "python3", "-m", "unittest"]);
    assert.deepEqual(held, [expected]);
    assert.ok(!err.join("\n").includes("runs one process"), err.join("\n"));
  });
}

test("HEY-434: --min-jobs keeps its least for a known command", async () => {
  const made = await command();
  made.desk.acquire({ pid: 2, name: "other", jobs: 8 }, () => {});
  await main(["run", "--name=x", "--jobs=8", "--min-jobs=2", "--", "tsc"], made.deps);
  assert.equal(made.ran[0]!.env[JOBS_ENV], "4");
});

test("HEY-434: --memory alone leaves the reading on, and is the one process's total", async () => {
  const { held, err } = await ranUnder(["--memory=6G", "--", "tsc"]);
  assert.deepEqual(held, [[1, true, false]]);
  assert.match(err[0]!, /^budget: 1 jobs, 6\.0 GB for x \(tsc runs one process/);
});

test("HEY-434: run --single with no --memory holds one job, with the board and without it", async () => {
  const served = await ranUnder(["--single", "--", "true"]);
  assert.deepEqual([served.held, served.jobs], [[[1, true, false]], "1"]);
  const local = await ranUnder(["--single", "--", "true"], { served: false });
  assert.equal(local.jobs, "1");
  assert.ok(local.err.includes(`budget: 1 jobs, 2.0 GB for x`), local.err.join("\n"));
});

for (const argv of [["--help"], ["-h"], ["run", "--help"], ["run", "-h"], ["run", "--name=x", "--help", "--", "make"], ["acquire", "--help"]]) {
  test(`HEY-434: budget ${argv.join(" ")} prints the usage on stdout, exits 0 and takes no lease`, async () => {
    const { deps, desk, out, err, ran } = await command();
    assert.equal(await main(argv, deps), 0);
    assert.match(out[0]!, /^usage: atomaut budget/);
    assert.deepEqual([err, ran, desk.leases()], [[], [], []]);
  });
}

test("HEY-434: a --help after -- is the command's own", async () => {
  const { code, ran } = await ranUnder(["--", "make", "--help"], { env: { [RUN_UNIT_ENV]: "" } });
  assert.deepEqual([code, ran[0]!.argv], [0, ["make", "--help"]]);
});

test("HEY-434: a -h of a command given to run with no -- is not read as a call for help, so nothing reports success", async () => {
  const { deps, out, ran } = await command();
  assert.equal(await main(["run", "--name=x", "grep", "-h", "foo"], deps), 2);
  assert.deepEqual([out, ran], [[], []]);
});
