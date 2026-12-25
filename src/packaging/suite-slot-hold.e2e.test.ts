/**
 * no-token: none -- starts only `node`, `sh` and `flock` on slot directories this file makes; nothing reaches `gh`, `herdr` or the network
 *
 * EVERY TEST RUN TAKES A SUITE SLOT, FROM ITS OWN CONFIG (HEY-55): the cases that need real `flock` locks held between real processes. What is only decided is in `suite-slot-hold.test.ts`.
 * Each case uses a private slot directory, never the host's. A "run" here is a `node` process that does what an rstest config does (`holdSuiteSlot` at its top level) and then lives until the test
 * lets it go. The command line (`low`, `report`) is in `suite-slot-hold-cli.e2e.test.ts`. A run costs about four programs and a file may start 50, so the cases share the two runs of one full host (`fullHost`).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { allSlotsHeld, slotReport } from "../suite-slots/suite-slot-hold.ts";
import { HOLDER_NAME, RUNS_LOG } from "../suite-slots/suite-slot-record.ts";
import { NICE_LEVEL, runUnderSlot, SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots.ts";
import { flockProbe } from "./flock-probe.test.support.ts";
import { whileStopped } from "./suite-slot-hold-stopped.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SELF = join(REPO, "src", "suite-slots/suite-slot-hold.ts");
const MAX_NICE = 19;
const RELEASE_LIMIT_MS = 3000;
/** How often a waiting stub tries the slots again: each try starts a shell for each slot. */
const POLL_MS = 200;
const scratch = mkdtempSync(join(tmpdir(), "suite-slot-hold-e2e-"));
const started: ChildProcess[] = [];
const probe = flockProbe();
after(() => {
  for (const child of started) child.kill("SIGKILL");
  probe.end();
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
await holdSuiteSlot({ label: "stub", pollMs: ${POLL_MS} });
const [proceeded, release] = process.argv.slice(2).filter((arg) => arg !== "list");
writeFileSync(proceeded + ".tmp", process.env.${SLOT_ENV} ?? "none");
renameSync(proceeded + ".tmp", proceeded);
while (!existsSync(release)) await new Promise((done) => setTimeout(done, 10));
`);

/** The environment of a ticket's run on this host that shares the slot directory `dir`, with `extra` over it. */
const env = (dir: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv =>
  ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: dir, ...extra });

const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, holds: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> => {
  const stop = Date.now() + ms;
  while (!(await holds())) {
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
const isFree = (dir: string, index: number): Promise<boolean> => probe.isFree(join(dir, `slot-${index}.lock`));

const gone = (pid: number): boolean => /^$|\) Z /.test(procText(pid, "stat"));

/** Whether `/proc/locks` shows a lock taken as a slot is: a sandbox with a pid namespace of its own is shown none. */
const locksAreListed = (): boolean => {
  const script = 'exec 9>>"$0"; flock -n 9; grep -q ":$(stat -c %i "$0") " /proc/locks';
  return spawnSync("sh", ["-c", script, join(fresh("probe"), "lock")]).status === 0;
};

const records = (dir: string): string[][] => readFileSync(join(dir, RUNS_LOG), "utf8").trim().split("\n").map((line) => line.split("\t"));

/** A host whose two slots are held by two runs, and what was read while it filled. */
interface FullHost { dir: string; runs: Run[]; oneOfTwo: boolean; second: Run; recorded: string[][]; report: string; firstPid: number }

let filled: Promise<FullHost> | undefined;

/** The one full host of this file: `runs` are the two that hold its slots now, and a case that ends one puts its waiter in its place. */
const fullHost = (): Promise<FullHost> => (filled ??= fillHost());

/** The two runs that fill the slots of one directory, with one `runUnderSlot` between them: the first reads of it are taken as it fills. */
async function fillHost(): Promise<FullHost> {
  const dir = fresh("slots");
  const first = await holding(dir);
  const oneOfTwo = allSlotsHeld(env(dir));
  await runUnderSlot({ command: "true", dir, env: env(dir), label: "under", output: "ignore" });
  const [recorded, report] = [records(dir), slotReport({ dir, hours: 1 })];
  const second = await holding(dir);
  return { dir, runs: [first, second], oneOfTwo, second, recorded, report, firstPid: first.child.pid as number };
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

describe("a run that cannot get a slot waits, and names the holder's ticket", () => {
  test("with BOTH slots held a third run does not proceed, says who holds them, and proceeds when one is released", async () => {
    const host = await fullHost();
    const third = startRun(host.dir, { extra: { ATOMAUT_TICKET: "HEY-LATE" } });
    await until("the waiting message", () => third.said().includes("slot 1:"));
    await pause(500);
    assert.equal(third.proceeded(), false);
    assert.match(third.said(), /all 2 slots/);
    assert.match(third.said(), /slot 0: pid \d+, `ticket HEY-TEST · stub`/);
    assert.match(third.said(), /slot 1: pid \d+, `ticket HEY-TEST · stub`/);
    const [first, second] = host.runs;
    first.release();
    await until("the third run to proceed", third.proceeded);
    host.runs = [second, third];
  });

  test("CONTROL: with ONE slot held a second run proceeds at once and says nothing", async () => {
    const { second } = await fullHost();
    assert.equal(second.said(), "");
  });
});

describe("what a run that cannot take a slot is told", () => {
  test("all slots are held only when both are, and a run inside one would not wait", async () => {
    const host = await fullHost();
    assert.equal(host.oneOfTwo, false, "CONTROL: one of two");
    assert.equal(allSlotsHeld(env(host.dir)), locksAreListed());
    assert.equal(allSlotsHeld(env(host.dir, { [SLOT_ENV]: "0" })), false);
  });
});

describe("the slot is released when the run ends, however it ends", () => {
  test("a normal exit frees it at once, without waiting for the holder to notice", async () => {
    const dir = fresh("exit");
    const run = await holding(dir);
    const holder = holderOf(run.child.pid as number);
    assert.equal(await isFree(dir, 0), false, "CONTROL: held while the run lives");
    await whileStopped(holder, async () => {
      await finish(run);
      await until("the slot to be free", () => isFree(dir, 0), RELEASE_LIMIT_MS);
    });
  });

  test("a run that has died and is not reaped does not keep its slot", async () => {
    const dir = fresh("zombie");
    const { pid, parent } = await unreapedRun(dir);
    assert.equal(await isFree(dir, 0), false, "CONTROL: held while the run lives");
    process.kill(pid, "SIGKILL");
    await until("the slot to be free", () => isFree(dir, 0), RELEASE_LIMIT_MS);
    assert.match(procText(pid, "stat"), /\) Z /, "CONTROL: it is still there, unreaped");
    parent.kill("SIGKILL");
  });

  test("what the holder starts while it waits has no hold of the lock, so killing the holder frees it", async () => {
    const { dir, runs: [run] } = await fullHost();
    const holder = holderOf(run.child.pid as number);
    await until("the holder to be asleep", () => childrenOf(holder).some((child) => procText(child, "comm") === "sleep\n"));
    const [sleeper] = childrenOf(holder);
    assert.ok(openFiles(holder).some((file) => file.startsWith(join(dir, "slot-"))), "CONTROL: the holder itself has the lock file open");
    assert.equal(openFiles(sleeper).some((file) => file.startsWith(join(dir, "slot-"))), false);
  });

  test("a run KILLED with SIGKILL frees its slot for a waiter within 3 s, and its holder does not outlive it", async () => {
    const host = await fullHost();
    const [first, second] = host.runs;
    const holder = holderOf(first.child.pid as number);
    const third = startRun(host.dir);
    await until("the waiting message", () => third.said().includes("all 2 slots"));
    assert.equal(third.proceeded(), false, "CONTROL: waiting while the run to be killed holds its slot");
    first.child.kill("SIGKILL");
    await until("the waiter to proceed", third.proceeded, RELEASE_LIMIT_MS);
    await until("the holder to end", () => gone(holder), RELEASE_LIMIT_MS);
    host.runs = [second, third];
  });
});

describe("a slotted run is behind the board and the sessions", () => {
  test("every thread of the run holding a slot is NICE_LEVEL further back than its caller, in the idle I/O class", async () => {
    const { runs: [run] } = await fullHost();
    const pid = run.child.pid as number;
    const threads = readdirSync(`/proc/${pid}/task`);
    const niceness = threads.map((thread) => niceOf(readFileSync(`/proc/${pid}/task/${thread}/stat`, "utf8")));
    assert.ok(threads.length > 1, "a node process has more than its main thread");
    assert.deepEqual(niceness.filter((nice) => nice < lowered()), []);
    const classes = spawnSync("ionice", ["-p", ...threads], { encoding: "utf8" }).stdout.trim().split("\n");
    assert.equal(classes.length, threads.length);
    for (const line of classes) assert.match(line, /^idle/);
  });
});

describe("every acquire is recorded, and `report` reads it", () => {
  test("one line per acquire, from a held slot and from `runUnderSlot`, with the slots held then and the ticket", async () => {
    const { recorded, report, firstPid } = await fullHost();
    const [held, under, ...more] = recorded;
    assert.deepEqual(more, []);
    assert.deepEqual([held[1], held[2], held[3], held[5]], ["0", String(firstPid), "1", "ticket HEY-TEST · stub"]);
    const both = locksAreListed() ? "2" : "1";
    assert.deepEqual([under[1], under[3], under[5]], ["1", both, "ticket HEY-TEST · under"]);
    assert.match(report, new RegExp(`slotted runs: 2\\nmost slots held at one moment: ${both}\\n`));
  });
});

describe("the runs that hold no slot", () => {
  test("a real run holding a slot never shows it in its environment, and has a holder to be known by", async () => {
    const { runs: [run] } = await fullHost();
    const pid = run.child.pid as number;
    assert.equal(readFileSync(`/proc/${pid}/environ`, "utf8").includes(`${SLOT_ENV}=`), false, "the run set the variable itself, after it started");
    assert.match(run.slot(), /^[01]$/);
    assert.ok(holderOf(pid) > 0);
  });
});
