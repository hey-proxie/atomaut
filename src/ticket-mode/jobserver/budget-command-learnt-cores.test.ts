/** HEY-581: `budget run` of a command that named no cores is booked at what it was seen to use, says so, and `atomaut budget` says it too */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { commandKey } from "../host-pressure/resource-use/peaks.ts";
import { GB } from "../host-pressure/samples.test.support.ts";
import { CORES_ENV, JOBS_ENV } from "./budget-arguments.ts";
import { command, serveOn } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import type { RunCase } from "./budget-command-learnt-cores.test.types.ts";
import { madeUpDesk, until } from "./desk.test.support.ts";
import type { Ask, CommandDependencies } from "./index.types.ts";
import { serveJobserver } from "./socket.ts";

const NAME = "check-changed";

test("HEY-581: a run that names no cores says what it books and why, starts the workers it would have had, and its quota allows them", async () => {
  const made = await seenToUse(2.6);
  await main(["run", `--name=${NAME}`, "--", "sh", "all.sh"], made.deps);
  const { argv, env } = made.ran[0];
  const had = Number(env[JOBS_ENV]);
  assert.equal(made.asks[0].learnCores, true);
  assert.ok(had > 4, String(had));
  assert.ok(argv.includes(`CPUQuota=${had * 100}%`), argv.join(" "));
  assert.equal(env[CORES_ENV], undefined);
  assert.equal(made.err.at(-1), `budget: books 4 of ${had} free cores: used at most 2.6 in its last 3 runs`);
});

test("HEY-581: a test run that is read as a suite by itself books by use too, and is told the cores it booked", async () => {
  const made = await seenToUse(5);
  await main(["run", `--name=${NAME}`, "--", "pnpm", "test"], made.deps);
  assert.deepEqual([made.asks[0].suite, made.asks[0].learnCores], [true, true]);
  assert.equal(made.ran[0].env[CORES_ENV], "6");
  assert.match(present(made.err.at(-1), "the last line said"), /^budget: books 6 of \d+ free cores: used at most 5 in its last 3 runs$/);
});

test("HEY-581: a run that names its cores, a flag for its kind or is read as one process or a break check asks as before", async () => {
  const flags = [["--jobs=6"], ["--wide"], ["--suite"], ["--single"], ["--elastic"]];
  const commands = [["sh", "all.sh"], ["pnpm", "install"], ["atomaut", "break-check"]];
  const runs = [...flags.map((flag) => ({ flag, run: commands[0] })), ...commands.slice(1).map((run) => ({ flag: [], run }))];
  for (const each of runs) await assertAsksAsBefore(each);
  const made = await seenToUse(1);
  await main(["run", `--name=${NAME}`, "--memory=2G", "--", "sh", "all.sh"], made.deps);
  assert.equal(made.asks[0].learnCores, true, "--memory names no cores");
});

/** Assert that the run of `run` with `flag` asks to book by use in no way. */
async function assertAsksAsBefore({ flag, run }: RunCase): Promise<void> {
  const made = await seenToUse(1);
  await main(["run", `--name=${NAME}`, ...flag, "--", ...run], made.deps);
  const what = `${flag.join(" ")} ${run.join(" ")}: ${made.err.join("\n")}`;
  assert.equal(made.asks.length, 1, what);
  assert.equal(made.asks[0].learnCores, undefined, what);
  assert.doesNotMatch(made.err.join("\n"), /books \d+ of/);
}

/** A command over a desk that has seen `NAME` use `cores` in its last 3 runs, with the asks it is put. */
async function seenToUse(cores: number) {
  const made = await command();
  const peak = { memoryBytes: GB, cores, at: 0, jobs: 4, busiest: { cores, of: 11 } };
  made.world.peaks = { [commandKey(NAME)]: [peak, peak, peak] };
  const asks: Ask[] = [];
  const acquire = made.desk.acquire.bind(made.desk);
  made.desk.acquire = (ask, reply) => {
    asks.push(ask);
    return acquire(ask, reply);
  };
  return { ...made, asks };
}

test("HEY-581: `atomaut budget` says which live lease holds what its command was seen to use, over the socket", async () => {
  const { desk, deps, out } = await seenToUse(2.6);
  desk.acquire({ pid: 1, name: NAME, scope: "agent-org-run-HEY_1-cmd-1.scope", learnCores: true }, () => {});
  await main([], deps);
  assert.match(present(out.at(-1), "what budget printed"), /^check-changed \(HEY-1\) books 4 of \d+ free cores: used at most 2\.6 in its last 3 runs$/m);
});

test("HEY-581: a restarted board is told the learnt record, and that a fixed lease was fixed", async () => {
  const { deps, desk, world, path } = await command({ served: false });
  const peak = { memoryBytes: GB, cores: 2.6, at: 0, jobs: 4, busiest: { cores: 2.6, of: 11 } };
  world.peaks = { [commandKey(NAME)]: [peak, peak, peak] };
  const first = await serveJobserver(path, desk);
  const next = madeUpDesk();
  const run: CommandDependencies["run"] = async () => {
    const before = desk.leases()[0];
    await first.close();
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    const [after] = next.desk.leases();
    assert.deepEqual([after.learnt, after.coresUsed?.wasFixed], [present(before.learnt, "the learnt record"), true]);
    return 0;
  };
  assert.equal(await main(["run", `--name=${NAME}`, "--", "sh", "all.sh"], { ...deps, run, pause: async () => await new Promise((done) => setTimeout(done, 1)) }), 0);
});
