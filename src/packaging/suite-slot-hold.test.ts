/**
 * no-token: none -- starts only `node`, `sh` and `flock` on slot directories this file makes; nothing reaches `gh`, `herdr` or the network
 *
 * EVERY TEST RUN TAKES A SUITE SLOT, FROM ITS OWN CONFIG (HEY-55). Each case uses a private slot directory, never the host's. A "run" here is a `node` process that does what an
 * rstest config does (`holdSuiteSlot` at its top level) and then lives until the test lets it go.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { allSlotsHeld, holdSuiteSlot, runLow, slotReport } from "../suite-slot-hold.ts";
import { HOLDER_NAME, labelWithTicket, OVERRUNS_LOG, RUNS_LOG, runsOutsideSlot, WAITS_LOG } from "../suite-slot-record.ts";
import { describeSlot, NICE_LEVEL, runUnderSlot, SLOT_DIR_ENV, SLOT_ENV, SuiteSlotRefusal } from "../suite-slots.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SELF = join(REPO, "src", "suite-slot-hold.ts");
const CONFIGS = ["scripts/rstest/rstest.config.ts", "ui/rstest.config.ts"];
const MAX_NICE = 19;
const RELEASE_LIMIT_MS = 3000;
/**
 * How long a holder the file stopped stays stopped when the run of the file is killed: a resumer outside the run's
 * process group sends it `SIGCONT` then. Far above `RELEASE_LIMIT_MS`, so a resume cannot free a slot the case is
 * still measuring.
 */
const RESUME_AFTER_S = 60;
/**
 * Test-only: when set to a number of milliseconds, the `exit` case stays in its stopped section that long before it
 * lets the stub exit. It gives an outside process (the acceptance of HEY-235) a window of seconds, not milliseconds,
 * in which to kill this run while its holder is stopped. Unset, the case does not wait.
 */
const STOP_HOLD_ENV = "SUITE_SLOT_HOLD_TEST_STOP_MS";

/**
 * Start a process that outlives this run, in a session of its own, and have it send `SIGCONT` to `pid` after
 * `RESUME_AFTER_S`. A killed run executes no `finally` and no `after`, so this is the only bound on a stop.
 * Returns its pid, which is also its process group (negate it to signal the shell and its `sleep` together).
 */
const startResumer = (pid: number): number => {
  const resumer = spawn("sh", ["-c", 'sleep "$1"; kill -CONT "$0" 2>/dev/null', String(pid), String(RESUME_AFTER_S)], {
    detached: true,
    stdio: "ignore",
  });
  resumer.unref();
  return resumer.pid as number;
};

/**
 * Run `body` with the holder `holder` stopped, and leave it resumed: the resumer is started first, so no moment has a
 * stopped holder that nothing will resume, and `finally` frees both on a pass and on a failed assertion.
 */
const whileStopped = async (holder: number, body: () => Promise<void>): Promise<void> => {
  const resumer = startResumer(holder);
  try {
    process.kill(holder, "SIGSTOP");
    await sleep(Number(process.env[STOP_HOLD_ENV] ?? 0));
    await body();
  } finally {
    signalIfAlive(holder, "SIGCONT");
    signalIfAlive(-resumer, "SIGKILL");
  }
};

/** Send `signal` to `pid`; a process that is already gone is the outcome the caller wanted. */
const signalIfAlive = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
};

const scratch = mkdtempSync(join(tmpdir(), "suite-slot-hold-"));
const started: ChildProcess[] = [];
after(() => {
  for (const child of started) child.kill("SIGKILL");
  rmSync(scratch, { recursive: true, force: true });
});
let counter = 0;
const fresh = (name: string): string => {
  counter += 1;
  const dir = join(scratch, `${name}-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/**
 * The stub config: take a slot, say which in the file it was given, and stay until the release file exists.
 * The file appears whole, by rename, so a reader that sees it never reads it empty (HEY-229: `writeFileSync`
 * creates the file before it writes the content).
 */
const STUB = join(scratch, "stub.mjs");
writeFileSync(STUB, `
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(SELF).href)};
await holdSuiteSlot({ label: "stub", pollMs: 20 });
const [proceeded, release] = process.argv.slice(2).filter((arg) => arg !== "list");
writeFileSync(proceeded + ".tmp", process.env.${SLOT_ENV} ?? "none");
renameSync(proceeded + ".tmp", proceeded);
while (!existsSync(release)) await new Promise((done) => setTimeout(done, 10));
`);

/** The environment of a ticket's run on this host that shares the slot directory `dir`, with `extra` over it. */
const env = (dir: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv =>
  ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: dir, ...extra });

const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, holds: () => boolean, ms = 10_000): Promise<void> => {
  const stop = Date.now() + ms;
  while (!holds()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};

interface Run { child: ChildProcess; proceeded: () => boolean; slot: () => string; said: () => string; release: () => void; exited: Promise<number | null> }

/** A run on `dir` whose parent is a `sleep`, which reaps nothing. */
async function unreapedRun(dir: string): Promise<{ pid: number; parent: ChildProcess }> {
  const own = fresh("unreaped");
  const [proceeded, release] = [join(own, "proceeded"), join(own, "release")];
  const script = '"$0" "$1" "$2" "$3" >/dev/null 2>&1 & echo $!; exec sleep 30';
  const parent = spawn("sh", ["-c", script, process.execPath, STUB, proceeded, release], { env: env(dir), stdio: ["ignore", "pipe", "ignore"] });
  started.push(parent);
  let said = "";
  parent.stdout?.on("data", (chunk) => { said += String(chunk); });
  await until("the unreaped run to hold a slot", () => said.includes("\n") && existsSync(proceeded));
  return { pid: Number(said), parent };
}

/** Both slots of a new directory, held by two runs. */
async function fullHost(): Promise<{ dir: string; first: Run; second: Run }> {
  const dir = fresh("slots");
  return { dir, first: await holding(dir), second: await holding(dir) };
}

/** A run on `dir` that holds a slot. */
async function holding(dir: string): Promise<Run> {
  const run = startRun(dir);
  await until("a run to hold a slot", run.proceeded);
  return run;
}

/** Start a run on `dir`, with `extra` in its environment and `args` before the stub's own two. */
function startRun(dir: string, { extra = {}, args = [] }: { extra?: Record<string, string | undefined>; args?: string[] } = {}): Run {
  const own = fresh("run");
  const [proceeded, release] = [join(own, "proceeded"), join(own, "release")];
  const child = spawn(process.execPath, [STUB, ...args, proceeded, release], { env: env(dir, extra), stdio: ["ignore", "ignore", "pipe"] });
  started.push(child);
  let said = "";
  child.stderr?.on("data", (chunk) => { said += String(chunk); });
  const exited = new Promise<number | null>((done) => child.on("close", done));
  return { child, exited, said: () => said, release: () => writeFileSync(release, ""), proceeded: () => existsSync(proceeded), slot: () => readFileSync(proceeded, "utf8") };
}

async function finish(...runs: Run[]): Promise<void> {
  for (const run of runs) run.release();
  await Promise.all(runs.map((run) => run.exited));
}

/** The `nice` field (19th) of a `/proc` `stat` line; the `comm` field may hold spaces, so split after `)`. */
const niceOf = (stat: string): number => Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[16]);
const ownNice = (): number => niceOf(readFileSync("/proc/self/stat", "utf8"));
const lowered = (): number => Math.min(MAX_NICE, ownNice() + NICE_LEVEL);

/** The pid of the shell that holds the slot of the run `pid`. */
function holderOf(pid: number): number {
  const found = readdirSync("/proc").filter((name) => /^\d+$/.test(name)).find((name) => isHolderOf(Number(name), pid));
  assert.ok(found, `run ${pid} has a holder`);
  return Number(found);
}

function isHolderOf(candidate: number, pid: number): boolean {
  const stat = procText(candidate, "stat");
  const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
  return parent === pid && procText(candidate, "cmdline").split("\0")[3] === HOLDER_NAME;
}

/** The `file` that `/proc` has for `pid`, empty for a process that has ended or is another user's. */
function procText(pid: number, file: string): string {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
}

/** The pids of the processes `pid` has started that are alive. */
const childrenOf = (pid: number): number[] =>
  procText(pid, `task/${pid}/children`).split(" ").filter(Boolean).map(Number);

/** The files the process `pid` has open. */
function openFiles(pid: number): string[] {
  return readdirSync(`/proc/${pid}/fd`).map((fd) => readlinkSync(`/proc/${pid}/fd/${fd}`));
}

/** Whether slot `index` of `dir` can be locked now: asked only when no run is waiting for it. */
const isFree = (dir: string, index: number): boolean => spawnSync("flock", ["--nonblock", join(dir, `slot-${index}.lock`), "true"]).status === 0;

const gone = (pid: number): boolean => /^$|\) Z /.test(procText(pid, "stat"));

/** Whether `/proc/locks` shows a lock taken as a slot is: a sandbox with a pid namespace of its own is shown none. */
const locksAreListed = (): boolean => {
  const script = 'exec 9>>"$0"; flock -n 9; grep -q ":$(stat -c %i "$0") " /proc/locks';
  return spawnSync("sh", ["-c", script, join(fresh("probe"), "lock")]).status === 0;
};

describe("a run that cannot get a slot waits, and names the holder's ticket", () => {
  test("with BOTH slots held a third run does not proceed, says who holds them, and proceeds when one is released", async () => {
    const { dir, first, second } = await fullHost();
    const third = startRun(dir, { extra: { ATOMAUT_TICKET: "HEY-LATE" } });
    await until("the waiting message", () => third.said().includes("slot 1:"));
    await pause(300);
    assert.equal(third.proceeded(), false);
    assert.match(third.said(), /all 2 slots/);
    assert.match(third.said(), /slot 0: pid \d+, `ticket HEY-TEST · stub`/);
    assert.match(third.said(), /slot 1: pid \d+, `ticket HEY-TEST · stub`/);
    first.release();
    await until("the third run to proceed", third.proceeded);
    await finish(second, third);
  });

  test("CONTROL: with ONE slot held a second run proceeds at once and says nothing", async () => {
    const dir = fresh("control");
    const first = await holding(dir);
    const second = await holding(dir);
    assert.equal(second.said(), "");
    await finish(first, second);
  });
});

describe("what takes no slot", () => {
  for (const [name, options, slot] of [
    ["a run already inside one", { extra: { [SLOT_ENV]: "0" } }, "0"],
    ["a runner (`CI` set)", { extra: { CI: "true" } }, "none"],
    ["`rstest list`", { args: ["list"] }, "none"],
  ] as const) {
    test(`${name} proceeds with both slots held`, async () => {
      const { dir, first, second } = await fullHost();
      const third = startRun(dir, { ...options, args: "args" in options ? [...options.args] : [] });
      await until("it to proceed", third.proceeded);
      assert.equal(third.slot(), slot);
      assert.equal(third.said(), "");
      await finish(first, second, third);
    });
  }

  test("off Linux it says so and holds nothing", async () => {
    const said: string[] = [];
    const environment: Record<string, string | undefined> = {};
    await holdSuiteSlot({ label: "mac", env: environment, platform: "darwin", write: (text) => said.push(text) });
    assert.deepEqual([said.length, environment[SLOT_ENV]], [1, undefined]);
    assert.match(said[0], /not on Linux, so no host suite slot is taken/);
  });

  test("a missing tool is a refusal that names it", async () => {
    const refusal = holdSuiteSlot({ label: "no tools", env: { PATH: fresh("empty-path") }, dir: fresh("refused") });
    await assert.rejects(refusal, (error: Error) => error instanceof SuiteSlotRefusal && error.message.includes("`flock`"));
  });
});

describe("what a run that cannot take a slot is told", () => {
  test("a slot directory that cannot be made is a refusal that names it", async () => {
    const file = join(fresh("not-a-directory"), "file");
    writeFileSync(file, "");
    const refusal = holdSuiteSlot({ label: "blocked", env: { PATH: process.env.PATH }, dir: join(file, "slots") });
    await assert.rejects(refusal, (error: Error) => error instanceof SuiteSlotRefusal && error.message.includes(join(file, "slots")));
  });

  test("a holder whose process cannot be seen from here (another pid namespace) is still named by its ticket", () => {
    const dir = fresh("unseen");
    writeFileSync(join(dir, "slot-0.lock"), "999999999\t0\tticket HEY-FAR · rstest\n");
    assert.match(describeSlot(dir, 0, 61_000), /^slot 0: held, last recorded 1m01s ago for `ticket HEY-FAR · rstest` \(pid 999999999 is not visible from here\)$/);
    assert.equal(describeSlot(dir, 1, 0), "slot 1: held (no live record of by whom)");
  });

  test("all slots are held only when both are, and a run inside one would not wait", async () => {
    const dir = fresh("all-held");
    const first = await holding(dir);
    assert.equal(allSlotsHeld(env(dir)), false, "CONTROL: one of two");
    const second = await holding(dir);
    assert.equal(allSlotsHeld(env(dir)), locksAreListed());
    assert.equal(allSlotsHeld(env(dir, { [SLOT_ENV]: "0" })), false);
    await finish(first, second);
  });
});

describe("the slot is released when the run ends, however it ends", () => {
  test("a normal exit frees it at once, without waiting for the holder to notice", async () => {
    const dir = fresh("exit");
    const run = await holding(dir);
    const holder = holderOf(run.child.pid as number);
    assert.equal(isFree(dir, 0), false, "CONTROL: held while the run lives");
    await whileStopped(holder, async () => {
      await finish(run);
      await until("the slot to be free", () => isFree(dir, 0), RELEASE_LIMIT_MS);
    });
  });

  test("a run that has died and is not reaped does not keep its slot", async () => {
    const dir = fresh("zombie");
    const { pid, parent } = await unreapedRun(dir);
    assert.equal(isFree(dir, 0), false, "CONTROL: held while the run lives");
    process.kill(pid, "SIGKILL");
    await until("the slot to be free", () => isFree(dir, 0), RELEASE_LIMIT_MS);
    assert.match(procText(pid, "stat"), /\) Z /, "CONTROL: it is still there, unreaped");
    parent.kill("SIGKILL");
  });

  test("what the holder starts while it waits has no hold of the lock, so killing the holder frees it", async () => {
    const dir = fresh("holder-child");
    const run = await holding(dir);
    const holder = holderOf(run.child.pid as number);
    await until("the holder to be asleep", () => childrenOf(holder).some((child) => procText(child, "comm") === "sleep\n"));
    const [sleeper] = childrenOf(holder);
    assert.ok(openFiles(holder).includes(join(dir, "slot-0.lock")), "CONTROL: the holder itself has the lock file open");
    assert.equal(openFiles(sleeper).includes(join(dir, "slot-0.lock")), false);
    await finish(run);
  });

  test("a run KILLED with SIGKILL frees its slot for a waiter within 3 s, and its holder does not outlive it", async () => {
    const { dir, first, second } = await fullHost();
    const holder = holderOf(first.child.pid as number);
    const third = startRun(dir);
    await until("the waiting message", () => third.said().includes("all 2 slots"));
    assert.equal(third.proceeded(), false, "CONTROL: waiting while the run to be killed holds its slot");
    first.child.kill("SIGKILL");
    await until("the waiter to proceed", third.proceeded, RELEASE_LIMIT_MS);
    await until("the holder to end", () => gone(holder), RELEASE_LIMIT_MS);
    await finish(second, third);
  });
});

describe("a slotted run is behind the board and the sessions", () => {
  test("every thread of the run holding a slot is NICE_LEVEL further back than its caller, in the idle I/O class", async () => {
    const run = await holding(fresh("nice"));
    const pid = run.child.pid as number;
    const threads = readdirSync(`/proc/${pid}/task`);
    const niceness = threads.map((thread) => niceOf(readFileSync(`/proc/${pid}/task/${thread}/stat`, "utf8")));
    assert.ok(threads.length > 1, "a node process has more than its main thread");
    assert.deepEqual(niceness.filter((nice) => nice < lowered()), []);
    for (const thread of threads) assert.match(spawnSync("ionice", ["-p", thread], { encoding: "utf8" }).stdout, /^idle/);
    await finish(run);
  });
});

describe("the typecheck runs at low priority and takes no slot", () => {
  const low = (command: string, extra: Record<string, string | undefined> = {}) =>
    spawnSync(process.execPath, [SELF, "low", "--", "sh", "-c", command], { env: env(fresh("low"), extra), encoding: "utf8" });

  test("both `typecheck` scripts go through `suite-slot-hold.ts low`", () => {
    const script = (manifest: string): string => JSON.parse(readFileSync(join(REPO, manifest), "utf8")).scripts.typecheck;
    assert.match(script("package.json"), /^node src\/suite-slot-hold\.ts low -- tsc --noEmit /);
    if (existsSync(join(REPO, "ui/package.json"))) assert.match(script("ui/package.json"), /^node \.\.\/src\/suite-slot-hold\.ts low -- sh -c 'astro check && tsc --noEmit /);
  });

  test("its command runs niced and in the idle I/O class, in no slot, and its status comes back", () => {
    const { stdout, status } = low(`cat /proc/$$/stat; ionice -p $$; echo "slot=\${${SLOT_ENV}-none}"; exit 7`);
    const [stat, io, slot] = stdout.split("\n");
    assert.equal(status, 7);
    assert.equal(niceOf(stat), lowered());
    assert.match(io, /^idle/);
    assert.equal(slot, "slot=none");
  });

  test("on a runner, or inside a slot, which already has the priority, it runs as it is", () => {
    for (const extra of [{ CI: "true" }, { [SLOT_ENV]: "0" }]) assert.equal(niceOf(low("cat /proc/$$/stat", extra).stdout), ownNice(), JSON.stringify(extra));
  });

  test("off Linux it runs as it is", async () => {
    const seen = join(fresh("low-mac"), "stat");
    const args = ["-c", 'cat /proc/$$/stat > "$0"', seen];
    assert.equal(await runLow({ command: "sh", args, env: env(fresh("low")), platform: "darwin" }), 0);
    assert.equal(niceOf(readFileSync(seen, "utf8")), ownNice());
  });

  test("a signal sent to it reaches the command, which does not outlive it", async () => {
    const pidFile = join(fresh("low-signal"), "pid");
    const script = 'echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; exec sleep 30';
    const wrapper = spawn(process.execPath, [SELF, "low", "--", "sh", "-c", script, pidFile], { env: env(fresh("low")), stdio: "ignore" });
    started.push(wrapper);
    await until("the command to start", () => existsSync(pidFile));
    const command = Number(readFileSync(pidFile, "utf8"));
    assert.equal(gone(command), false, "CONTROL: it is running");
    wrapper.kill("SIGTERM");
    await until("the command to end", () => gone(command), RELEASE_LIMIT_MS);
  });
});

describe("every acquire is recorded, and `report` reads it", () => {
  const records = (dir: string): string[][] => readFileSync(join(dir, RUNS_LOG), "utf8").trim().split("\n").map((line) => line.split("\t"));

  test("one line per acquire, from a held slot and from `runUnderSlot`, with the slots held then and the ticket", async () => {
    const dir = fresh("recorded");
    const first = await holding(dir);
    await runUnderSlot({ command: "true", dir, env: env(dir), label: "under", output: "ignore" });
    const [held, under, ...more] = records(dir);
    assert.deepEqual(more, []);
    assert.deepEqual([held[1], held[2], held[3], held[5]], ["0", String(first.child.pid), "1", "ticket HEY-TEST · stub"]);
    const both = locksAreListed() ? "2" : "1";
    assert.deepEqual([under[1], under[3], under[5]], ["1", both, "ticket HEY-TEST · under"]);
    assert.match(slotReport({ dir, hours: 1 }), new RegExp(`slotted runs: 2\\nmost slots held at one moment: ${both}\\n`));
    await finish(first);
  });

  test("the report reads only its window, and counts a suite that ran outside a slot into the most at one moment", () => {
    const dir = fresh("report");
    const at = (hoursAgo: number): string => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
    writeFileSync(join(dir, RUNS_LOG), `${at(30)}\t0\t1\t2\t5\told\n${at(2)}\t0\t2\t2\t1\ta\n${at(1)}\t1\t3\t1\t0\tb\n`);
    writeFileSync(join(dir, WAITS_LOG), `${at(30)}\t1\t/w\t999000\t0\told\n${at(1)}\t3\t/w\t65000\t1\tb\n`);
    const report = slotReport({ dir, hours: 24 });
    assert.match(report, /slotted runs: 2\nmost slots held at one moment: 2\nmost suites at one moment, with those outside a slot: 3 /);
    assert.match(report, /runs that waited: 1, the longest 1m05s\n/);
  });

  test("the report counts and lists the runs ended at the ceiling in its window", () => {
    const dir = fresh("ended-report");
    const at = (hoursAgo: number): string => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
    const recent = at(1);
    writeFileSync(join(dir, OVERRUNS_LOG), `${at(30)}\t1\t3600000\t0\told\n${recent}\t42\t3600000\t1\tticket HEY-1 · rstest\n`);
    const report = slotReport({ dir, hours: 24 });
    assert.ok(report.includes(`runs ended at the ceiling: 1\nended at the ceiling: ${recent}, pid 42, slot 1, \`ticket HEY-1 · rstest\`\n`), report);
  });

  test("a directory nothing was recorded in reports no runs, and the CLI refuses what it does not know", () => {
    const dir = fresh("empty-report");
    const cli = (...args: string[]) => spawnSync(process.execPath, [SELF, ...args], { env: env(dir), encoding: "utf8" });
    assert.match(cli("report", "--hours", "1").stdout, /slotted runs: 0\nmost slots held at one moment: 0\n/);
    assert.equal(cli("report", "--hours", "x").status, 2);
    assert.match(cli("nothing").stderr, /usage:/);
  });
});

describe("the runs that hold no slot", () => {
  const WORKER = ["/usr/bin/node", "/x/dist/worker.js"];
  const HOLDER = ["/bin/sh", "-c", "script", HOLDER_NAME];
  const RSTEST = ["node", "/x/node_modules/@rstest/core/bin/rstest.js", "run"];

  type FakeProcess = [pid: number, ppid: number, argv: string[], environ?: string];

  const outside = (processes: FakeProcess[]): number[] => runsOutsideSlot(procOf(processes)).map(({ pid }) => pid);

  function procOf(processes: FakeProcess[]): string {
    const dir = fresh("proc");
    for (const fake of processes) addProcess(dir, fake);
    return dir;
  }

  function addProcess(dir: string, [pid, ppid, argv, environ = "PATH=/bin"]: FakeProcess): void {
    const entry = join(dir, String(pid));
    mkdirSync(entry);
    writeFileSync(join(entry, "stat"), `${pid} (a b) S ${ppid} ${"0 ".repeat(14)}5`);
    writeFileSync(join(entry, "cmdline"), `${argv.join("\0")}\0`);
    writeFileSync(join(entry, "environ"), `${environ}\0`);
  }

  test("an rstest run with workers and no slot is one, with its niceness", () => {
    const [run, ...more] = runsOutsideSlot(procOf([[10, 1, RSTEST], [11, 10, WORKER]]));
    assert.deepEqual([run.pid, run.nice, run.kind, more.length], [10, 5, "rstest", 0]);
  });

  test("a run that holds a slot is not: its environment never shows it, and its holder does", () => {
    assert.deepEqual(outside([[10, 1, RSTEST], [11, 10, WORKER], [12, 10, HOLDER]]), []);
  });

  test("a run started inside a slot is not", () => {
    assert.deepEqual(outside([[10, 1, RSTEST, `${SLOT_ENV}=1`], [11, 10, WORKER]]), []);
  });

  test("a run still waiting for a slot has no worker yet, and `rstest list` runs no test", () => {
    assert.deepEqual(outside([[10, 1, RSTEST], [20, 1, [...RSTEST.slice(0, 2), "list"]], [21, 20, WORKER]]), []);
  });

  test("a run a suite starts is part of that suite's count", () => {
    assert.deepEqual(outside([[10, 1, RSTEST], [11, 10, WORKER], [12, 11, RSTEST], [13, 12, WORKER]]), [10]);
  });

  test("a typecheck with no slot is listed too", () => {
    assert.deepEqual(outside([[10, 1, ["node", "/x/node_modules/.bin/../typescript/bin/tsc", "--noEmit"]]]), [10]);
  });

  test("a real run holding a slot never shows it in its environment, and has a holder to be known by", async () => {
    const run = await holding(fresh("real"));
    const pid = run.child.pid as number;
    assert.equal(readFileSync(`/proc/${pid}/environ`, "utf8").includes(`${SLOT_ENV}=`), false, "the run set the variable itself, after it started");
    assert.equal(run.slot(), "0");
    assert.ok(holderOf(pid) > 0);
    await finish(run);
  });
});

describe("where the slot is taken", () => {
  test("the label names the ticket, or says there is none", () => {
    assert.equal(labelWithTicket("rstest", { ATOMAUT_TICKET: "HEY-1" }), "ticket HEY-1 · rstest");
    assert.equal(labelWithTicket("rstest", {}), "no ticket · rstest");
  });

  for (const config of CONFIGS) {
    const path = join(REPO, config);
    test(`${config} holds a slot before its config is read`, { skip: !existsSync(path) }, () => {
      assert.match(readFileSync(path, "utf8"), /^await holdSuiteSlot\(\{ label: `rstest \(\$\{root\}\)` \}\);$/m);
    });
  }
});
