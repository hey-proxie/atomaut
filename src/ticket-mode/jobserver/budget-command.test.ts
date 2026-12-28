/** HEY-143: `atomaut budget` prints what may be used, takes and gives back leases, and runs a command under one; a board that does not answer never blocks it */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { JOBS_ENV, MEMORY_ENV, parseSize, RUN_ENV, SHARE_ENV } from "./budget-arguments.ts";
import { main } from "./budget-command.ts";
import type { CommandDependencies } from "./index.types.ts";
import { NOT_ANSWERING } from "./budget-share.ts";
import { connectJobserver } from "./client.ts";
import { command, GB, silentBoard } from "./budget-command.test.support.ts";
import type { CappedOptions, CouldHoldLease, JobsAnswer, Made, OnRaise } from "./budget-command.types.ts";
import type { Host, Run } from "./budget-command.test.support.types.ts";
import { HOLD_RETRY_MS } from "./share-hold.ts";
import { FLOOR, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { asked, UNIT_A, until } from "./desk.test.support.ts";

const LOCAL = new RegExp(String.raw`^budget: ${NOT_ANSWERING} \(.+\)$`);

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

/** A `systemctl` over a scope capped at `cap`, which puts each change into `said` and ends it as `onRaise` does. */
function capped({ cap, said, onRaise }: CappedOptions): CommandDependencies["systemctl"] {
  return async (commandArguments) => {
    if (commandArguments[0] === "show") return `MemoryMax=${cap}\n`;
    said.push(commandArguments.join(" "));
    onRaise();
    return "";
  };
}

/** A command whose host is busy, with a fixed lease of 6 beside it, so an elastic run of it starts with 3. */
async function onBusyHost() {
  const made = await command();
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  made.desk.acquire({ pid: 2, name: "other", jobs: 6 }, () => {});
  return made;
}

test("HEY-143: budget prints jobs, memory and state, then why", async () => {
  const { deps, out } = await command();
  assert.equal(await main([], deps), 0);
  assert.deepEqual(out, ["jobs=12 memory=22.0GB state=calm\ncalm: all that is free but 2 cores and 2.0 GB kept for short work (12 of 16 cores, 22.0 GB)"]);
});

test("HEY-143: budget --json prints the budget as JSON", async () => {
  const { deps, out } = await command();
  await main(["--json"], deps);
  assert.deepEqual(JSON.parse(out[0]!), { jobs: 12, memoryBytes: 22 * GB, state: "calm", reason: "calm: all that is free but 2 cores and 2.0 GB kept for short work (12 of 16 cores, 22.0 GB)" });
});

test("HEY-143: with no board, budget prints the local estimate and says so", async () => {
  const { deps, out } = await command({ served: false });
  assert.equal(await main([], deps), 0);
  assert.equal(out[0], `jobs=3 memory=3.0GB state=calm\nthis machine\n${NOT_ANSWERING}`);
  await main(["--json"], deps);
  assert.equal(JSON.parse(out[1]!).note, NOT_ANSWERING);
});

test("HEY-143: acquire prints a lease that stays, and release gives it back", async () => {
  const { deps, desk, out } = await command();
  assert.equal(await main(["acquire", "--name=suite", "--jobs=3", "--memory=2G"], deps), 0);
  assert.deepEqual(out, ["lease-1"]);
  assert.deepEqual(desk.leases().map(({ name, jobs, memoryBytes, detached }) => [name, jobs, memoryBytes, detached]), [["suite", 3, 2 * GB, true]]);
  assert.equal(await main(["release", "lease-1"], deps), 0);
  assert.equal(desk.leases().length, 0);
  assert.equal(await main(["release", "lease-1"], deps), 1);
});

test("HEY-143: a refused acquire prints why and exits 1", async () => {
  const { deps, desk, world, out, err } = await command();
  world.state = { state: "pressure", why: "io full 11.0%", quiet: 0 };
  assert.equal(await main(["acquire", "--name=suite"], deps), 1);
  assert.deepEqual([out, desk.leases().length], [[], 0]);
  assert.match(err[0]!, /waits while the host is under pressure \(io full 11\.0%\)/);
});

test("HEY-143: with no board, acquire grants a local lease and release is nothing", async () => {
  const { deps, out, err } = await command({ served: false });
  assert.equal(await main(["acquire", "--name=suite"], deps), 0);
  assert.deepEqual(out, ["local"]);
  assert.match(err[0]!, LOCAL);
  assert.equal(await main(["release", "local"], deps), 0);
  assert.equal(await main(["release", "abc"], deps), 0);
});

test("HEY-143: a board that takes the connection and does not answer is left, the connection closed and the share local", async () => {
  const { deps, out, err } = await command({ served: false });
  const { path, open } = await silentBoard();
  assert.equal(await main(["acquire", "--name=suite"], { ...deps, connect: () => connectJobserver(path, 50) }), 0);
  assert.deepEqual(out, ["local"]);
  assert.match(err[0]!, LOCAL);
  await until(() => open.size === 0);
});

test("HEY-143: run holds a lease around the command, names its scope after the run and tells it its share", async () => {
  const { deps, desk, ran } = await command({ exit: 3 });
  assert.equal(await main(["run", "--name=suite", "--jobs=4", "--memory=2G", "--", "npm", "test", "--jobs=9"], deps), 3);
  const [{ argv, env, held }] = ran as [Run];
  const scope = `${UNIT_A}-cmd-771.scope`;
  assert.deepEqual(argv, ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${scope}`, "--expand-environment=no", "-p", "PartOf=atomaut-herdr.service", "-p", `MemoryMax=${4 * GB}`, "-p", "MemorySwapMax=0", "-p", "OOMPolicy=kill", "-p", "CPUQuota=400%", "-p", "CPUWeight=25", "--", "npm", "test", "--jobs=9"]);
  assert.deepEqual([env[JOBS_ENV], env[MEMORY_ENV], env[RUN_ENV], held], ["4", String(2 * GB), "1:suite", 1]);
  await until(() => desk.leases().length === 0);
});

test("HEY-143: outside a run the command is run as it is, in no scope, so herdr never stops a person's command", async () => {
  const { deps, ran } = await command({ env: { [RUN_UNIT_ENV]: "" } });
  await main(["run", "--name=suite", "--", "make"], deps);
  assert.deepEqual(ran[0]!.argv, ["make"]);
});

test("HEY-143: where systemd-run does not work the command is run as it is, and the lease has no scope", async () => {
  const { deps, ran } = await command({ scopes: false });
  await main(["run", "--name=suite", "--", "make"], deps);
  assert.deepEqual(ran[0]!.argv, ["make"]);
  assert.equal(ran[0]!.env[JOBS_ENV], "12");
});

test("HEY-223: a run inside a run is refused, takes no lease and runs nothing", async () => {
  const { deps, desk, err, ran } = await command({ env: { [RUN_ENV]: "41:outer", [JOBS_ENV]: "4" } });
  assert.equal(await main(["run", "--name=inner", "--", "make"], deps), 1);
  assert.deepEqual(err, ["budget run: already inside budget run outer (pid 41); the child must not re-launch itself"]);
  assert.deepEqual([ran, desk.leases()], [[], []]);
});

test("HEY-223: a run inside a run of an earlier release, which set only the jobs, is refused the same way", async () => {
  const { deps, desk, err, ran } = await command({ env: { [JOBS_ENV]: "4" } });
  assert.equal(await main(["run", "--name=inner", "--", "make"], deps), 1);
  assert.deepEqual(err, ["budget run: already inside budget run (ATOMAUT_BUDGET_JOBS is set); the child must not re-launch itself"]);
  assert.deepEqual([ran, desk.leases()], [[], []]);
});

test("HEY-143: with no board, run still runs the command, with at least one job and a gigabyte", async () => {
  const { deps, ran, err } = await command({ served: false });
  assert.equal(await main(["run", "--name=suite", "--", "make"], deps), 0);
  assert.deepEqual([ran[0]!.env[JOBS_ENV], ran[0]!.env[MEMORY_ENV]], ["3", String(3 * GB)]);
  assert.match(err[0]!, LOCAL);
  await main(["run", "--name=suite", "--", "make"], { ...deps, local: async () => ({ jobs: 0, memoryBytes: 0, state: "pressure", reason: "" }) });
  assert.deepEqual([ran[1]!.env[JOBS_ENV], ran[1]!.env[MEMORY_ENV]], ["1", String(GB)]);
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
  assert.deepEqual([ran[0]!.env[JOBS_ENV], ran[0]!.env[MEMORY_ENV]], ["4", String(8 * GB)]);
  assert.equal(err[0], "budget: 4 jobs, 8.0 GB for replay (12 asked; memory fits 4 at 2.0 GB each: start at most $ATOMAUT_BUDGET_JOBS)");
});

test("HEY-246: a board that does not answer cuts the declared jobs to its local estimate of the memory", async () => {
  const { deps, ran, err } = await command({ served: false });
  const local = { ...deps, local: async () => ({ jobs: 16, memoryBytes: 8 * GB, state: "calm" as const, reason: "this machine" }) };
  assert.equal(await main(["run", "--name=replay", "--jobs=12", "--memory=24G", "--", "make"], local), 0);
  assert.deepEqual([ran[0]!.env[JOBS_ENV], ran[0]!.env[MEMORY_ENV]], ["4", String(8 * GB)]);
  assert.match(err[0]!, LOCAL);
  assert.match(err[1]!, /^budget: 4 jobs, 8\.0 GB for replay \(12 asked; memory fits 4 at 2\.0 GB each/);
});

test("HEY-246: atomaut budget reports no more jobs than a gigabyte of its memory each, and at least one", async () => {
  const { deps, out } = await command({ served: false });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 16, memoryBytes: 5 * GB, state: "calm", reason: "" }) });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 16, memoryBytes: GB / 4, state: "calm", reason: "" }) });
  assert.deepEqual(out.map((line) => (JSON.parse(line) as JobsAnswer).jobs), [5, 1]);
});

test("HEY-246: atomaut budget under pressure still says no jobs", async () => {
  const { deps, out } = await command({ served: false });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 0, memoryBytes: 0, state: "pressure", reason: "" }) });
  assert.equal((JSON.parse(out[0]!) as JobsAnswer).jobs, 0);
});

const SHORT = { jobs: 0, memoryBytes: 0, state: "calm", reason: "waits for memory: the host is short", short: true } as const;

test("HEY-249: with no board on a short host, run waits and goes on when the host is no longer short", async () => {
  const { deps, ran, err } = await command({ served: false });
  const local = [SHORT, SHORT, { jobs: 4, memoryBytes: 3 * GB, state: "calm", reason: "this machine" } as const];
  const pauses: number[] = [];
  const code = await main(["run", "--name=suite", "--", "true"], { ...deps, local: async () => local.shift()!, pause: async (ms) => void pauses.push(ms) });
  assert.deepEqual([code, pauses.filter((ms) => ms !== HOLD_RETRY_MS), ran.length], [0, [...Array.from({ length: 10 }, () => 1000), 5000, 5000], 1]);
  assert.equal(err.filter((line) => line.includes("waiting")).length, 1, "said once");
});

test("HEY-249: with no board on a short host, an ask that does not wait is refused", async () => {
  const { deps, out, err } = await command({ served: false });
  assert.equal(await main(["acquire", "--name=suite"], { ...deps, local: async () => SHORT }), 1);
  assert.deepEqual(out, []);
  assert.equal(err.at(-1), `budget: ${NOT_ANSWERING}; ${SHORT.reason}`);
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

/** Turn the host of `made` calm, free of the fixed lease, for a minute. */
function calmDown(made: Made): void {
  made.desk.release("lease-1");
  Object.assign(made.world, { state: { state: "calm", why: "", quiet: 0 } });
  made.desk.sweep();
  Object.assign(made.world, { now: made.world.now + 60_000 });
}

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
  assert.match(err.at(-1)!, /this lease is fixed/);
});

const TOLD = JSON.stringify({ pid: 1, name: "replay", at: 0, startedJobs: 3, perJobBytes: GB });
const UNDER = { [RUN_ENV]: "1:replay", [JOBS_ENV]: "3", [SHARE_ENV]: TOLD };

test("HEY-291: with no board, share says the jobs the command started with", async () => {
  const { deps, out, err } = await command({ served: false, env: UNDER });
  assert.equal(await main(["share", "--running=2"], deps), 0);
  assert.deepEqual([out, err], [["3"], ["budget: board not answering: the 3 you started with"]]);
});

test("HEY-291: a board that refuses leaves the command the jobs it started with", async () => {
  const { deps, out, err, world } = await command({ env: UNDER });
  world.dead.add(1);
  assert.equal(await main(["share", "--running=2"], deps), 0);
  assert.deepEqual([out, err], [["3"], ["budget: board refused: no process 1: the 3 you started with"]]);
});

test("HEY-291: share outside any budget run exits 1 and prints nothing", async () => {
  const { deps, out, err } = await command();
  assert.equal(await main(["share", "--running=1"], deps), 1);
  assert.deepEqual([out, err], [[], ["budget: share is asked by a command inside budget run, and this is none"]]);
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
  assert.deepEqual([ran[0]!.env[JOBS_ENV], ran[0]!.env[MEMORY_ENV]], ["4", String(4 * GB)]);
  const told = JSON.parse(ran[0]!.env[SHARE_ENV]!);
  assert.deepEqual([told.startedJobs, told.perJobBytes], [4, GB]);
});

test("HEY-291: budget names a lease that has long held far less than it could, and --json lists it", async () => {
  const made = await onBusyHost();
  const { deps, desk, world, out } = made;
  desk.acquire({ pid: 1, name: "replay", elastic: true }, () => {});
  await main([], deps);
  assert.doesNotMatch(out[0]!, /could hold/);
  calmDown(made);
  world.now += 45 * 60_000;
  await main([], deps);
  assert.equal(out[1]!.split("\n", 3)[2], `replay (${UNIT_A}) has held 3 jobs for 46 min and could hold 12`);
  await main(["--json"], deps);
  assert.deepEqual(JSON.parse(out[2]!).small.map((lease: CouldHoldLease) => lease.couldHold), [12]);
});

const BUS = "DBUS_SESSION_BUS_ADDRESS";
const OWN_BUS = "unix:path=/run/user/7/bus";

/** Run `make` on the host `over` describes, and answer the command as it was started, and what was said. */
async function ranOn(over: Host) {
  const made = await command(over);
  await main(["run", "--name=suite", "--", "make"], made.deps);
  return { argv: made.ran[0]!.argv, env: made.ran[0]!.env, err: made.err };
}

test("HEY-294: in a run the command gets no session bus, and a person's command keeps its own", async () => {
  const inRun = await ranOn({ env: { [BUS]: OWN_BUS } });
  assert.equal(inRun.env[BUS], "disabled:");
  const where = await ranOn({ env: { [BUS]: OWN_BUS }, scopes: false });
  assert.equal(where.env[BUS], "disabled:");
  const person = await ranOn({ env: { [BUS]: OWN_BUS, [RUN_UNIT_ENV]: "" } });
  assert.equal(person.env[BUS], OWN_BUS);
});

test("HEY-294: a run whose pane names no unit is known by its cgroup, and an empty name or another cgroup is no run", async () => {
  const cgroup = "/user.slice/agent-org-runs.slice/agent-org-run-reviewer_7-123.scope";
  const bare = { [RUN_UNIT_ENV]: undefined, [BUS]: OWN_BUS };
  const found = await ranOn({ env: bare, cgroup });
  assert.ok(found.argv.includes("--unit=agent-org-run-reviewer_7-cmd-771.scope"), found.argv.join(" "));
  assert.equal(found.env[BUS], "disabled:");
  for (const over of [{ env: bare, cgroup: "/user.slice/app.slice/app-term.scope" }, { env: bare }, { env: { [RUN_UNIT_ENV]: "" }, cgroup }]) {
    const { argv } = await ranOn(over);
    assert.deepEqual(argv, ["make"]);
  }
});

test("HEY-294: a run's command that gets no scope is said to run without a cap", async () => {
  const unscoped = await ranOn({ scopes: false });
  assert.ok(unscoped.err.includes("budget: suite gets no scope here, so it runs without a memory cap"));
  const personal = await ranOn({ env: { [RUN_UNIT_ENV]: "" } });
  assert.ok(personal.err.every((line) => !line.includes("cap")));
});

test("HEY-294: a command that ends with 137 past its cap is told why, and keeps its exit code", async () => {
  const shown = `ActiveState=failed\nResult=oom-kill\nMemoryPeak=${4 * GB}\nMemoryMax=${4 * GB}\n`;
  const { deps, err } = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? shown : "") });
  assert.equal(await main(["run", "--name=probe", "--jobs=2", "--memory=2G", "--", "make"], deps), 137);
  assert.match(err.at(-1)!, /^budget: probe was stopped: it grew past 4\.0 GB \(2\.0 GB leased and 2\.0 GB of headroom\)/);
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

test("HEY-294: where systemd makes a scope but refuses a cap on it, the command keeps its scope, runs uncapped and is said to", async () => {
  const made = await command();
  const dependencies: CommandDependencies = { ...made.deps, canScope: async (properties) => properties.length === 0 };
  assert.equal(await main(["run", "--name=suite", "--", "make"], dependencies), 0);
  assert.deepEqual(made.ran[0]!.argv.filter((argument) => argument.startsWith("--unit=") || argument.startsWith("Memory") || argument.startsWith("OOMPolicy")), [`--unit=${UNIT_A}-cmd-771.scope`]);
  assert.ok(made.err.includes("budget: suite gets no memory cap here: systemd-run refuses one"));
});

/** A command whose process 2 holds 8 of the 12 cores a lease can take, so 4 are free. */
async function withFourFree() {
  const made = await command();
  made.desk.acquire({ pid: 2, name: "other", jobs: 8 }, () => {});
  return made;
}

test("HEY-306: run --min-jobs=4 with 4 cores free starts at once, and the command is told 4 in its environment and on stderr", async () => {
  const { deps, ran, err } = await withFourFree();
  assert.equal(await main(["run", "--name=replay", "--jobs=6", "--min-jobs=4", "--", "make"], deps), 0);
  assert.equal(ran[0]!.env[JOBS_ENV], "4");
  assert.equal(err[0], "budget: 4 jobs, 2.0 GB for replay (no --memory named: may use 4.0 GB, stopped past 6.0 GB; what it does not use goes back) (6 asked; 4 cores free: start at most $ATOMAUT_BUDGET_JOBS)");
});

test("HEY-306: a --min-jobs that is wrong, has no --jobs or goes with --single or --elastic exits 2, taking nothing", async () => {
  const { deps, desk, ran } = await command();
  const run = ["run", "--name=x"];
  const wrong = [[...run, "--min-jobs=2"], [...run, "--jobs=2", "--min-jobs=3"], [...run, "--jobs=2", "--min-jobs=0"], [...run, "--jobs=2", "--min-jobs=1", "--single"], [...run, "--jobs=2", "--min-jobs=1", "--elastic"]];
  for (const argv of wrong) assert.equal(await main([...argv, "--", "make"], deps), 2, argv.join(" "));
  assert.deepEqual([desk.leases().length, ran.length], [0, 0]);
});

test("HEY-306: budget lists who waits, in text and JSON: name, run, asked, waited and what it waits for", async () => {
  const { deps, desk, world, out } = await withFourFree();
  await main([], deps);
  await main(["--json"], deps);
  assert.ok(!out.join("\n").includes("waiting"), out.join("\n"));
  desk.acquire({ pid: 1, name: "replay", jobs: 6, wait: true }, () => {});
  world.now += 2 * 60_000;
  await main([], deps);
  await main(["--json"], deps);
  assert.equal(out[2]!.split("\n").at(-1), `waiting: replay (${UNIT_A}) asked for 6 jobs 2 min ago: 4 free`);
  assert.deepEqual(JSON.parse(out[3]!).waiting, [{ name: "replay", unit: UNIT_A, jobs: 6, since: 1000, waitedMs: 120_000, reason: "waits for CPU: asks for 6 jobs, 4 free", freeJobs: 4 }]);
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


/** Three peaks of 4 to 5 GB that 8 jobs made of the command `hey436`. */
const BOOKED_PEAKS = { "cmd:hey436": [4, 5, 4].map((gigabytes, at) => ({ memoryBytes: gigabytes * GB, cores: 4, at, jobs: 8 })) };

const HEY436 = ["--name=hey436", "--jobs=8", "--memory=16G"];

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
  assert.ok(ran[0]!.argv.includes(`MemoryMax=${20 * GB}`), ran[0]!.argv.join(" "));
  assert.equal(ran[0]!.env[MEMORY_ENV], String(16 * GB));
  assert.equal(err[0], "budget: 8 jobs, 6.0 GB for hey436 (16.0 GB named; booked at its measured peak, stopped past 20.0 GB)");
});

test("HEY-446: an acquired lease, whose holder says nothing of a cap, is booked at what it named", async () => {
  const { deps, world, desk } = await command();
  world.peaks = BOOKED_PEAKS;
  assert.equal(await main(["acquire", ...HEY436], deps), 0);
  assert.deepEqual(desk.leases().map((lease) => [lease.memoryBytes, lease.allowedBytes]), [[16 * GB, undefined]]);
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

test("HEY-501: budget names each lease its quota holds back, in words and in --json", async () => {
  const { deps, out, desk, world } = await command();
  const scope = `${UNIT_A}-cmd-9.scope`;
  asked(desk, { pid: 1, name: "break-check", jobs: 4, scope });
  world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope, bytes: GB, throttledShare: 1, quota: 4 })] });
  await main([], deps);
  await main(["--json"], deps);
  assert.ok(out[0]!.split("\n").includes(`break-check (${UNIT_A}) is held back by its CPU quota of 4 cores`), out[0]);
  assert.deepEqual(JSON.parse(out[1]!).heldBack, [{ name: "break-check", unit: UNIT_A, cores: 4 }]);
});

test("HEY-501: a board that says nothing of leases held back, as an older one, prints nothing of them", async () => {
  const { deps, out } = await command();
  await main([], deps);
  await main(["--json"], deps);
  assert.doesNotMatch(out[0]!, /held back/);
  assert.equal("heldBack" in JSON.parse(out[1]!), false);
});

test("HEY-525: a command nothing is known of is capped by what it is allowed, not by the smaller booking, and is told so", async () => {
  const { deps, ran, err } = await command();
  assert.equal(await main(["run", "--name=unknown", "--jobs=8", "--", "make"], deps), 0);
  assert.ok(ran[0]!.argv.includes(`MemoryMax=${12 * GB}`), ran[0]!.argv.join(" "));
  assert.equal(ran[0]!.env[MEMORY_ENV], String(8 * GB));
  assert.equal(err[0], "budget: 8 jobs, 4.0 GB for unknown (no --memory named: may use 8.0 GB, stopped past 12.0 GB; what it does not use goes back)");
});

test("HEY-525: an unknown command cut by memory is told what each job is allowed, which is what cut it", async () => {
  const { deps, err, world } = await command();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  await main(["run", "--name=unknown", "--jobs=12", "--", "make"], deps);
  assert.match(err[0]!, /memory fits 8 at 1\.0 GB each/);
});
