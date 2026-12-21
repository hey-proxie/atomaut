// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a socket in a throwaway folder over a desk in memory; the command to run is never started
/** HEY-143: `atomaut budget` prints what may be used, takes and gives back leases, and runs a command under one; a board that does not answer never blocks it */
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { test } from "node:test";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { parseSize } from "./budget-args.ts";
import { JOBS_ENV, main, MEMORY_ENV, RUN_ENV } from "./budget-command.ts";
import type { CommandDeps } from "./budget-host.ts";
import { NOT_ANSWERING } from "./budget-share.ts";
import { connectJobserver } from "./client.ts";
import { FLOOR, hostSample } from "../host-pressure/samples.test.support.ts";
import { closedAfter, madeUpDesk, socketPath, UNIT_A, until } from "./desk.test.support.ts";
import { serveJobserver } from "./socket.ts";

const GB = 1024 ** 3;

type Run = Readonly<{ argv: readonly string[]; env: NodeJS.ProcessEnv; held: number }>;

/** What differs from a board that answers, a `systemd-run` that works and a command that succeeds. */
type Host = Readonly<{ served?: boolean; scopes?: boolean; env?: NodeJS.ProcessEnv; exit?: number }>;

/** The command's dependencies over a made-up desk on a real socket, on the host `over` describes. */
async function command(over: Host = {}) {
  const path = socketPath();
  const made = madeUpDesk();
  if (over.served !== false) await serveOn(path, made);
  const said = { out: [] as string[], err: [] as string[], ran: [] as Run[] };
  return { ...made, ...said, deps: depsOf(over, { ...said, path, held: () => made.desk.leases().length }) };
}

/** Serve the desk of `made` on `path` until the test ends. */
async function serveOn(path: string, made: ReturnType<typeof madeUpDesk>): Promise<void> {
  const server = await serveJobserver(path, made.desk);
  closedAfter(() => server.close());
}

/** What the command writes to and reads from, in one test. */
type Seen = Readonly<{ out: string[]; err: string[]; ran: Run[]; path: string; held: () => number }>;

/** The dependencies of the command on a host with `env`, whether it makes `scopes` and the `exit` its command ends with, writing to `seen`. */
function depsOf({ env = {}, scopes = true, exit = 0 }: Host, seen: Seen): CommandDeps {
  return {
    env: { [RUN_UNIT_ENV]: UNIT_A, ...env },
    out: (line) => seen.out.push(line),
    err: (line) => seen.err.push(line),
    connect: () => connectJobserver(seen.path),
    local: async () => ({ jobs: 4, memoryBytes: 3 * GB, state: "calm", reason: "this machine" }),
    canScope: async () => scopes,
    run: async (argv, runEnv) => {
      seen.ran.push({ argv, env: runEnv, held: seen.held() });
      return exit;
    },
    pid: 1,
    now: () => 77,
  };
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
  assert.equal(err[0], `budget: ${NOT_ANSWERING}`);
  assert.equal(await main(["release", "local"], deps), 0);
  assert.equal(await main(["release", "abc"], deps), 0);
});

test("HEY-143: a board that takes the connection and does not answer is left, the connection closed and the share local", async () => {
  const { deps, out, err } = await command({ served: false });
  const path = socketPath();
  const open = new Set<Socket>();
  const silent = createServer((socket) => void open.add(socket.on("close", () => open.delete(socket)).resume()));
  await new Promise<void>((done) => silent.listen(path, done));
  closedAfter(() => {
    for (const socket of open) socket.destroy();
    silent.close();
  });
  assert.equal(await main(["acquire", "--name=suite"], { ...deps, connect: () => connectJobserver(path, 50) }), 0);
  assert.deepEqual([out, err[0]], [["local"], `budget: ${NOT_ANSWERING}`]);
  await until(() => open.size === 0);
});

test("HEY-143: run holds a lease around the command, names its scope after the run and tells it its share", async () => {
  const { deps, desk, ran } = await command({ exit: 3 });
  assert.equal(await main(["run", "--name=suite", "--jobs=4", "--memory=2G", "--", "npm", "test", "--jobs=9"], deps), 3);
  const [{ argv, env, held }] = ran as [Run];
  const scope = `${UNIT_A}-cmd-771.scope`;
  assert.deepEqual(argv, ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${scope}`, "-p", "PartOf=atomaut-herdr.service", "--", "npm", "test", "--jobs=9"]);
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
  assert.equal(err[0], `budget: ${NOT_ANSWERING}`);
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
  assert.equal(err[0], `budget: ${NOT_ANSWERING}`);
  assert.match(err[1]!, /^budget: 4 jobs, 8\.0 GB for replay \(12 asked; memory fits 4 at 2\.0 GB each/);
});

test("HEY-246: atomaut budget reports no more jobs than a gigabyte of its memory each, and at least one", async () => {
  const { deps, out } = await command({ served: false });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 16, memoryBytes: 5 * GB, state: "calm", reason: "" }) });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 16, memoryBytes: GB / 4, state: "calm", reason: "" }) });
  assert.deepEqual(out.map((line) => (JSON.parse(line) as { jobs: number }).jobs), [5, 1]);
});

test("HEY-246: atomaut budget under pressure still says no jobs", async () => {
  const { deps, out } = await command({ served: false });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 0, memoryBytes: 0, state: "pressure", reason: "" }) });
  assert.equal((JSON.parse(out[0]!) as { jobs: number }).jobs, 0);
});

const SHORT = { jobs: 0, memoryBytes: 0, state: "calm", reason: "waits for memory: the host is short", short: true } as const;

test("HEY-249: with no board on a short host, run waits and goes on when the host is no longer short", async () => {
  const { deps, ran, err } = await command({ served: false });
  const local = [SHORT, SHORT, { jobs: 4, memoryBytes: 3 * GB, state: "calm", reason: "this machine" } as const];
  const pauses: number[] = [];
  const code = await main(["run", "--name=suite", "--", "true"], { ...deps, local: async () => local.shift()!, pause: async (ms) => void pauses.push(ms) });
  assert.deepEqual([code, pauses, ran.length], [0, [5000, 5000], 1]);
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
