/** HEY-143: `atomaut budget` prints what may be used, takes and gives back leases, and runs a command under one; a board that does not answer never blocks it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, hostSample } from "../host-pressure/samples.test.support.ts";
import { JOBS_ENV, MEMORY_ENV, parseSize,RUN_ENV, SHARE_ENV } from "./budget-arguments.ts";
import { command,GB } from "./budget-command.test.support.ts";
import type { Run } from "./budget-command.test.support.types.ts";
import { main } from "./budget-command.ts";
import type { OnRaise } from "./budget-command.types.ts";
import { BOOKED_PEAKS, calmDown, capped, HEY436, LOCAL, onBusyHost, SHORT, UNDER, withFourFree } from "./budget-command/budget-hosts.test.support.ts";
import { UNIT_A, until } from "./desk.test.support.ts";
import type { CommandDependencies } from "./index.types.ts";
import { HOLD_RETRY_MS } from "./share/share-hold.ts";

/** A command that asks its share on a host that calmed, under an elastic lease of 3 jobs, its cap at `cap` and each raise of it ending as `onRaise` does; answers what was said, in the order it was said. */
async function grownShare(cap: number, onRaise: OnRaise = () => {}): Promise<string[]> {
  const made = await onBusyHost();
  const said: string[] = [];
  const dependencies = { ...made.deps, systemctl: capped({ cap, said, onRaise }), out: (line: string) => { said.push(line); } };
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    await main(["share", "--running=2", "--jobs=40"], { ...dependencies, env: environment });
    calmDown(made);
    return main(["share", "--running=2", "--jobs=40"], { ...dependencies, env: environment });
  };
  await main(["run", "--elastic", "--name=replay", "--jobs=14", "--memory=14G", "--", "make"], { ...dependencies, run });
  return said;
}

test("HEY-143: run holds a lease around the command, names its scope after the run and tells it its share", async () => {
  const { deps, desk, ran } = await command({ exit: 3 });
  assert.equal(await main(["run", "--name=suite", "--jobs=4", "--memory=2G", "--", "npm", "test", "--jobs=9"], deps), 3);
  const [{ argv, env, held }] = ran as [Run];
  const scope = `${UNIT_A}-cmd-771.scope`;
  assert.deepEqual(argv, ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${scope}`, "--expand-environment=no", "-p", "PartOf=atomaut-herdr.service", "-p", `MemoryMax=${4 * GB}`, "-p", "MemorySwapMax=0", "-p", "OOMPolicy=kill", "-p", "CPUQuota=400%", "-p", "CPUWeight=25", "--", "npm", "test", "--jobs=9"]);
  assert.deepEqual([env[JOBS_ENV], env[MEMORY_ENV], env[RUN_ENV], held], ["4", String(2 * GB), "1:suite", 1]);
  await until(() => desk.leases().length === 0);
});

test("HEY-143: with no board, run still runs the command, with at least one job and a gigabyte", async () => {
  const { deps, ran, err } = await command({ served: false });
  assert.equal(await main(["run", "--name=suite", "--", "make"], deps), 0);
  assert.deepEqual([ran[0].env[JOBS_ENV], ran[0].env[MEMORY_ENV]], ["3", String(3 * GB)]);
  assert.match(err[0], LOCAL);
  await main(["run", "--name=suite", "--", "make"], { ...deps, local: async () => ({ jobs: 0, memoryBytes: 0, state: "pressure", reason: "" }) });
  assert.deepEqual([ran[1].env[JOBS_ENV], ran[1].env[MEMORY_ENV]], ["1", String(GB)]);
});

test("HEY-143: wrong arguments print the usage and exit 2, taking nothing", async () => {
  const { deps, err, desk, ran } = await command();
  const wrong = [["nope"], ["acquire"], ["release"], ["release", "a", "b"], ["run", "--name=x"], ["run", "--", "make"], ["--jobs=0"], ["acquire", "--name=x", "--memory=lots"]];
  for (const argv of wrong) assert.equal(await main(argv, deps), 2, argv.join(" "));
  assert.ok(err.every((line) => line.includes("usage: atomaut budget")));
  assert.deepEqual([desk.leases().length, ran.length], [0, 0]);
});

test("HEY-143: a size is bytes, or a number of K, M, G or T", () => {
  assert.deepEqual(["512", "1K", "2m", "1.5GB", "1GiB", " 3 g ", "1T"].map(parseSize), [512, 1024, 2 * 1024 ** 2, 1.5 * GB, GB, 3 * GB, 1024 ** 4]);
  assert.deepEqual(["", "G", "-1", "1Gx"].map(parseSize), [null, null, null, null]);
});

test("HEY-246: a run that declares 12 jobs at 2 GB each on a host with 10 GB free is told it may use 4, on stderr and in its environment", async () => {
  const { deps, world, ran, err } = await command();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  assert.equal(await main(["run", "--name=replay", "--jobs=12", "--memory=24G", "--", "make"], deps), 0);
  assert.deepEqual([ran[0].env[JOBS_ENV], ran[0].env[MEMORY_ENV]], ["4", String(8 * GB)]);
  assert.equal(err[0], "budget: 4 jobs, 8.0 GB for replay (12 asked; memory fits 4 at 2.0 GB each: start at most $ATOMAUT_BUDGET_JOBS)");
});

test("HEY-246: a board that does not answer cuts the declared jobs to its local estimate of the memory", async () => {
  const { deps, ran, err } = await command({ served: false });
  const local = { ...deps, local: async () => ({ jobs: 16, memoryBytes: 8 * GB, state: "calm" as const, reason: "this machine" }) };
  assert.equal(await main(["run", "--name=replay", "--jobs=12", "--memory=24G", "--", "make"], local), 0);
  assert.deepEqual([ran[0].env[JOBS_ENV], ran[0].env[MEMORY_ENV]], ["4", String(8 * GB)]);
  assert.match(err[0], LOCAL);
  assert.match(err[1], /^budget: 4 jobs, 8\.0 GB for replay \(12 asked; memory fits 4 at 2\.0 GB each/);
});

test("HEY-249: with no board on a short host, run waits and goes on when the host is no longer short", async () => {
  const { deps, ran, err } = await command({ served: false });
  const local = [SHORT, SHORT, { jobs: 4, memoryBytes: 3 * GB, state: "calm", reason: "this machine" } as const];
  const pauses: number[] = [];
  const code = await main(["run", "--name=suite", "--", "true"], { ...deps, local: async () => present(local.shift(), "the next local reading of the host"), pause: async (ms) => void pauses.push(ms) });
  assert.deepEqual([code, pauses.filter((ms) => ms !== HOLD_RETRY_MS), ran.length], [0, [...Array.from({ length: 10 }, () => 1000), 5000, 5000], 1]);
  assert.equal(err.filter((line) => line.includes("waiting")).length, 1, "said once");
});

test("HEY-249: --single holds one token and the whole total, and waits for it though nobody holds a lease", async () => {
  const { deps, desk, world, err } = await command();
  world.sample = hostSample({ availableBytes: 8 * GB + FLOOR });
  await main(["run", "--name=weekly", "--single", "--memory=4G", "--", "true"], { ...deps, run: async () => { assert.deepEqual(desk.leases().map(({ jobs, memoryBytes }) => [jobs, memoryBytes]), [[1, 4 * GB]]); return 0; } });
  world.sample = hostSample({ availableBytes: 3 * GB + FLOOR });
  const waiting = main(["run", "--name=weekly", "--single", "--memory=4G", "--", "true"], deps);
  await until(() => err.some((line) => line.includes("waits for memory: needs about 4.0 GB")));
  world.sample = hostSample();
  desk.sweep();
  assert.equal(await waiting, 0);
});

test("HEY-291: an elastic run starts with what is free, and its command sees the number rise when it asks on a calm host", async () => {
  const made = await onBusyHost();
  const { deps, err, out } = made;
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    assert.equal(environment[JOBS_ENV], "3");
    await main(["share", "--running=2", "--jobs=40"], { ...deps, env: environment });
    calmDown(made);
    return main(["share", "--running=2", "--jobs=40"], { ...deps, env: environment });
  };
  assert.equal(await main(["run", "--elastic", "--name=replay", "--jobs=14", "--memory=14G", "--", "make"], { ...deps, run }), 0);
  assert.deepEqual(out, ["3", "12"]);
  assert.equal(err[0], "budget: 3 jobs, 3.0 GB for replay (elastic: ask again with atomaut budget share --running=<n>)");
});

test("HEY-291: a run without --elastic gets no share to ask with, keeps its fixed lease, and is told so by share", async () => {
  const made = await command({ env: { [SHARE_ENV]: "inherited" } });
  const { deps, desk, out, err } = made;
  made.desk.acquire({ pid: 2, name: "other", jobs: 6 }, () => {});
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    assert.equal(environment[SHARE_ENV], undefined);
    calmDown(made);
    const code = await main(["share", "--running=0"], { ...deps, env: environment });
    assert.deepEqual(desk.leases().map((lease) => lease.jobs), [4]);
    return code;
  };
  assert.equal(await main(["run", "--name=suite", "--jobs=4", "--", "make"], { ...deps, run }), 0);
  assert.deepEqual(out, ["4"]);
  assert.match(present(err.at(-1), "the last error line of the run"), /this lease is fixed/);
});

test("HEY-291: share with no --running or a wrong one, --elastic with --single, and acquire --elastic exit 2", async () => {
  const { deps, desk, ran, out } = await command({ env: UNDER });
  const wrong = [["share"], ["share", "--running=two"], ["share", "--running=-1"], ["acquire", "--name=x", "--elastic"]];
  for (const argv of wrong) assert.equal(await main(argv, deps), 2, argv.join(" "));
  assert.equal(await main(["run", "--name=x", "--elastic", "--single", "--", "make"], { ...deps, env: {} }), 2);
  assert.deepEqual([out, desk.leases(), ran], [[], [], []]);
});

test("HEY-291: with no board, an elastic run starts with what the estimate has free, not all of --jobs", async () => {
  const { deps, ran } = await command({ served: false });
  const local = { ...deps, local: async () => ({ jobs: 4, memoryBytes: 30 * GB, state: "calm" as const, reason: "" }) };
  await main(["run", "--elastic", "--name=replay", "--jobs=14", "--memory=14G", "--", "make"], local);
  assert.deepEqual([ran[0].env[JOBS_ENV], ran[0].env[MEMORY_ENV]], ["4", String(4 * GB)]);
  const told = JSON.parse(present(ran[0].env[SHARE_ENV], "the share variable of the first run"));
  assert.deepEqual([told.startedJobs, told.perJobBytes], [4, GB]);
});

test("HEY-294: the cap rises to the answer's memory and headroom before the larger number is printed", async () => {
  const scope = `${UNIT_A}-cmd-771.scope`;
  assert.deepEqual(await grownShare(5 * GB), ["3", `set-property --runtime ${scope} MemoryMax=${16 * GB}`, "12"]);
});

test("HEY-294: a cap above the lease's is not lowered", async () => {
  assert.deepEqual(await grownShare(30 * GB), ["3", "12"]);
});

test("HEY-294: when the cap cannot rise, the command is told the jobs it started with", async () => {
  const said = await grownShare(5 * GB, () => { throw new Error("no"); });
  assert.deepEqual([said[0], said.at(-1)], ["3", "3"]);
});

test("HEY-306: run --min-jobs=4 with 4 cores free starts at once, and the command is told 4 in its environment and on stderr", async () => {
  const { deps, ran, err } = await withFourFree();
  assert.equal(await main(["run", "--name=replay", "--jobs=6", "--min-jobs=4", "--", "make"], deps), 0);
  assert.equal(ran[0].env[JOBS_ENV], "4");
  assert.equal(err[0], "budget: 4 jobs, 2.0 GB for replay (no --memory named: may use 4.0 GB, stopped past 6.0 GB; what it does not use goes back) (6 asked; 4 cores free: start at most $ATOMAUT_BUDGET_JOBS)");
});

test("HEY-306: a --min-jobs that is wrong, has no --jobs or goes with --single exits 2, taking nothing", async () => {
  const { deps, desk, ran } = await command();
  const run = ["run", "--name=x"];
  const wrong = [[...run, "--min-jobs=2"], [...run, "--jobs=2", "--min-jobs=3"], [...run, "--jobs=2", "--min-jobs=0"], [...run, "--jobs=2", "--min-jobs=1", "--single"]];
  for (const argv of wrong) assert.equal(await main([...argv, "--", "make"], deps), 2, argv.join(" "));
  assert.deepEqual([desk.leases().length, ran.length], [0, 0]);
});

test("HEY-395: the first line of a run that queues says what would let it start", async () => {
  const { deps, desk, world, err } = await command();
  world.runs = 4;
  world.sample = hostSample({ services: ["a", "b"].map((service) => ({ service, bytes: 2 * GB, recentBytes: 2 * GB })) });
  const waiting = main(["run", "--name=replay", "--jobs=13", "--min-jobs=13", "--", "true"], deps);
  await until(() => err.length > 0);
  assert.equal(err[0], "budget: 13 jobs need 5 of the 6 cores that live runs and services hold; 8 can start now; this cannot start while the runs use what they use now: ask for 8 or fewer, or use --elastic; waiting");
  world.runs = 1;
  world.sample = hostSample();
  desk.sweep();
  assert.equal(await waiting, 0);
});

test("HEY-446: a run booked at its measured peak is capped at what it named, is told that figure, and is told both on stderr", async () => {
  const { deps, world, desk, ran, err } = await command();
  world.peaks = BOOKED_PEAKS;
  let booked: unknown;
  const run: CommandDependencies["run"] = async (argv, environment) => {
    booked = desk.leases().map((lease) => [lease.memoryBytes, lease.allowedBytes]);
    return deps.run(argv, environment);
  };
  assert.equal(await main(["run", ...HEY436, "--", "make"], { ...deps, run }), 0);
  assert.deepEqual(booked, [[6 * GB, 16 * GB]]);
  assert.ok(ran[0].argv.includes(`MemoryMax=${20 * GB}`), ran[0].argv.join(" "));
  assert.equal(ran[0].env[MEMORY_ENV], String(16 * GB));
  assert.equal(err[0], "budget: 8 jobs, 6.0 GB for hey436 (16.0 GB named; booked at its measured peak, stopped past 20.0 GB)");
});

test("HEY-446: an elastic run booked at its peak raises its cap by what each job is allowed", async () => {
  const made = await command();
  made.world.peaks = { "cmd:replay": [2, 2, 2].map((gigabytes, at) => ({ memoryBytes: gigabytes * GB, cores: 1, at, jobs: 4 })) };
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  made.desk.acquire({ pid: 2, name: "other", jobs: 6 }, () => {});
  const said: string[] = [];
  const dependencies = { ...made.deps, systemctl: capped({ cap: 5 * GB, said, onRaise: () => {} }), out: (line: string) => { said.push(line); } };
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    await main(["share", "--running=2", "--jobs=40"], { ...dependencies, env: environment });
    calmDown(made);
    return main(["share", "--running=2", "--jobs=40"], { ...dependencies, env: environment });
  };
  await main(["run", "--elastic", "--name=replay", "--jobs=14", "--memory=14G", "--", "make"], { ...dependencies, run });
  assert.deepEqual(said, ["3", `set-property --runtime ${UNIT_A}-cmd-771.scope MemoryMax=${16 * GB}`, "12"]);
});

test("HEY-616: the command of an elastic lease whose --jobs are atomaut's own is told to say so at each share", async () => {
  const { deps, ran } = await command();
  await main(["run", "--elastic", "--own-jobs", "--jobs=8", "--name=break-check", "--", "check"], deps);
  await main(["run", "--elastic", "--jobs=2", "--name=replay", "--", "check"], deps);
  assert.deepEqual(ran.map(({ env }) => JSON.parse(present(env[SHARE_ENV], "the share variable")).ownJobs), [true, undefined]);
});
