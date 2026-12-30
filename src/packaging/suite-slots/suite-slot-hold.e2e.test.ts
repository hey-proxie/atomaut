/**
 * EVERY TEST RUN TAKES A SUITE SLOT, FROM ITS OWN CONFIG (HEY-55): the cases that need real `flock` locks held between real processes. What is only decided is in `suite-slot-hold.test.ts`.
 * Each case uses a private slot directory, never the host's. A "run" here is a `node` process that does what an rstest config does (`holdSuiteSlot` at its top level) and then lives until the test
 * lets it go. The command line (`low`, `report`) is in `suite-slot-hold-cli.e2e.test.ts`. A run costs about four programs and a file may start 50, so the cases share the two runs of one full host (`fullHost`).
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { slotReport } from "../../suite-slots/suite-slot-hold-program/slot-report.ts";
import { HOLDER_NAME, RUNS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { runUnderSlot, SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import { NICE_LEVEL } from "../../suite-slots/suite-slots-program/holder-terms.ts";
import { isLockFree, lockFreedWithin, locksAreListed } from "../slot-ceiling/slot-lock.test.support.ts";
import { noBoard, servedBoard } from "./suite-board.test.support.ts";
import type { Condition, FullHost, FullHostMemo, Run, StartRunOptions, UnreapedRun } from "./suite-slot-hold.types.ts";
import { whileStopped } from "./suite-slot-hold-stopped.ts";

const SKIP = { skip: needsProc() };

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const SELF = join(REPO, "src", "suite-slots/suite-slot-hold-program.ts");
const MAX_NICE = 19;
const RELEASE_LIMIT_MS = 3000;
/** How often a waiting stub looks again. */
const POLL_MS = 500;
/** How long a stub waits for its release at most, which is far longer than a case takes. */
const STUB_LIMIT_MS = 60_000;
const scratch = temporaryDirectoryForFile("suite-slot-hold-e2e-");
const started: ChildProcess[] = [];
after(() => {
  for (const child of started) child.kill("SIGKILL");
  rmSync(scratch, { recursive: true, force: true });
});
const freshCount = { made: 0 };
const fresh = (name: string): string => {
  freshCount.made += 1;
  const directory = join(scratch, `${name}-${freshCount.made}`);
  mkdirSync(directory, { recursive: true });
  return directory;
};

/**
 * The stub config: take a slot, say which in the file it was given, and stay until the release file exists, or for {@link STUB_LIMIT_MS}: the test that would write it may be gone.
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
const stopAt = Date.now() + ${STUB_LIMIT_MS};
while (!existsSync(release) && Date.now() < stopAt) await new Promise((done) => setTimeout(done, 10));
if (!existsSync(release)) process.exitCode = 1;
`);

/** The environment of a ticket's run on this host that shares the slot directory `directory`, with `extra` over it. */
const environment = (directory: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv =>
  ({ ...process.env, ...noBoard(), CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: directory, ...extra });

const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, isSatisfied: Condition, ms = 10_000): Promise<void> => {
  const stop = Date.now() + ms;
  while (!isSatisfied()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};

/** A run on `directory` whose parent is a `sleep`, which reaps nothing. */
async function unreapedRun(directory: string): Promise<UnreapedRun> {
  const own = fresh("unreaped");
  const [proceeded, release] = [join(own, "proceeded"), join(own, "release")];
  const script = '"$0" "$1" "$2" "$3" >/dev/null 2>&1 & echo $!; exec sleep 30';
  const parent = spawn("sh", ["-c", script, process.execPath, STUB, proceeded, release], { env: environment(directory), stdio: ["ignore", "pipe", "ignore"] });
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
const niceOf = (stat: string): number => Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ", 17)[16]);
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
  const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ", 2)[1]);
  return parent === pid && procText(candidate, "cmdline").split("\0", 4)[3] === HOLDER_NAME;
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

/**
 * The files the process `pid` has open. A program that is starting opens and closes its libraries, so one of the files listed may be closed before it is read: the list is then read again.
 * THROWS for a process that has ended, whose folder is gone, so that no case passes on an empty list.
 */
function openFiles(pid: number): string[] {
  const names = readdirSync(`/proc/${pid}/fd`);
  try {
    return names.map((fd) => readlinkSync(`/proc/${pid}/fd/${fd}`));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return openFiles(pid);
  }
}

/** The lock file of slot 0 of `directory`. */
const slotLock = (directory: string): string => join(directory, "slot-0.lock");

function gone(pid: number): boolean {
  return /^$|\) Z /.test(procText(pid, "stat"));
}

const records = (directory: string): string[][] => readFileSync(join(directory, RUNS_LOG), "utf8").trim().split("\n").map((line) => line.split("\t"));

const fullHostMemo: FullHostMemo = {};

/** The one full host of this file: `runs` are the two that hold its slots now, and a case that ends one puts its waiter in its place. */
const fullHost = (): Promise<FullHost> => (fullHostMemo.filled ??= fillHost());

/** Two runs in one directory, on a board of their own, with one `runUnderSlot` between them: the first reads of it are taken as they start. */
async function fillHost(): Promise<FullHost> {
  const directory = fresh("slots");
  const board = await servedBoard();
  after(board.close);
  const first = await holding(directory, board.env);
  await runUnderSlot({ command: "true", dir: directory, env: environment(directory, board.env), label: "under", output: "ignore" });
  const [recorded, report] = [records(directory), slotReport({ dir: directory, hours: 1 })];
  const second = await holding(directory, board.env);
  return { dir: directory, board, runs: [first, second], second, recorded, report, firstPid: first.child.pid as number };
}

/** A run on `directory` that holds a slot, with `extra` in its environment. */
async function holding(directory: string, extra: Record<string, string | undefined> = {}): Promise<Run> {
  const run = startRun(directory, { extra });
  await until("a run to hold a slot", run.proceeded);
  return run;
}

/** Start a run on `directory`, with `extra` in its environment. */
function startRun(directory: string, { extra = {} }: StartRunOptions = {}): Run {
  const own = fresh("run");
  const [proceeded, release] = [join(own, "proceeded"), join(own, "release")];
  const child = spawn(process.execPath, [STUB, proceeded, release], { env: environment(directory, extra), stdio: ["ignore", "ignore", "pipe"] });
  started.push(child);
  let said = "";
  child.stderr?.on("data", (chunk) => { said += String(chunk); });
  const exited = new Promise<number | null>((done) => child.on("close", done));
  return { child, exited, said: () => said, release: () => writeFileSync(release, ""), proceeded: () => existsSync(proceeded), slot: () => readFileSync(proceeded, "utf8") };
}

describe("a run that may not start yet waits, and names who runs", () => {
  test("while the board gives no room a third run does not proceed, says why and who runs, and proceeds when there is room", SKIP, async () => {
    const host = await fullHost();
    host.board.block();
    const third = startRun(host.dir, { extra: { ...host.board.env, ATOMAUT_TICKET: "HEY-LATE" } });
    await until("the waiting message", () => third.said().includes("slot 1:"));
    await pause(700);
    assert.equal(third.proceeded(), false);
    assert.match(third.said(), /this test suite waits to start/);
    assert.match(third.said(), /slot 0: pid \d+, `ticket HEY-TEST · stub`/);
    assert.match(third.said(), /slot 1: pid \d+, `ticket HEY-TEST · stub`/);
    host.board.open();
    await until("the third run to proceed", third.proceeded);
    assert.equal(third.slot(), "2", "the lowest free slot, past the two held");
    await finish(third);
  });

  test("CONTROL: with room a second run proceeds at once and says nothing", SKIP, async () => {
    const { second } = await fullHost();
    assert.equal(second.said(), "");
  });
});

describe("the slot is released when the run ends, however it ends", () => {
  test("a normal exit frees it at once, without waiting for the holder to notice", SKIP, async () => {
    const directory = fresh("exit");
    const run = await holding(directory);
    const holder = holderOf(run.child.pid as number);
    assert.equal(isLockFree(slotLock(directory)), false, "CONTROL: held while the run lives");
    await whileStopped(holder, async () => {
      await finish(run);
      assert.ok(await lockFreedWithin(slotLock(directory), RELEASE_LIMIT_MS / 1000), "timed out waiting for the slot to be free");
    });
  });

  test("a run that has died and is not reaped does not keep its slot", SKIP, async () => {
    const directory = fresh("zombie");
    const { pid, parent } = await unreapedRun(directory);
    assert.equal(isLockFree(slotLock(directory)), false, "CONTROL: held while the run lives");
    process.kill(pid, "SIGKILL");
    assert.ok(await lockFreedWithin(slotLock(directory), RELEASE_LIMIT_MS / 1000), "timed out waiting for the slot to be free");
    assert.match(procText(pid, "stat"), /\) Z /, "CONTROL: it is still there, unreaped");
    parent.kill("SIGKILL");
  });

  test("what the holder starts while it waits has no hold of the lock, so killing the holder frees it", SKIP, async () => {
    const { dir: directory, runs } = await fullHost();
    const [run] = runs;
    const holder = holderOf(run.child.pid as number);
    await until("the holder to be asleep", () => childrenOf(holder).some((child) => procText(child, "comm") === "sleep\n"));
    const [sleeper] = childrenOf(holder);
    assert.ok(openFiles(holder).some((file) => file.startsWith(join(directory, "slot-"))), "CONTROL: the holder itself has the lock file open");
    assert.equal(openFiles(sleeper).some((file) => file.startsWith(join(directory, "slot-"))), false);
  });

  test("a run KILLED with SIGKILL frees its slot within 3 s, and its holder does not outlive it", SKIP, async () => {
    const directory = fresh("killed");
    const run = await holding(directory);
    const holder = holderOf(run.child.pid as number);
    assert.equal(isLockFree(slotLock(directory)), false, "CONTROL: held while the run lives");
    run.child.kill("SIGKILL");
    assert.ok(await lockFreedWithin(slotLock(directory), RELEASE_LIMIT_MS / 1000), "timed out waiting for the slot to be free");
    await until("the holder to end", () => gone(holder), RELEASE_LIMIT_MS);
  });
});

describe("a slotted run is behind the board and the sessions", () => {
  test("every thread of the run holding a slot is NICE_LEVEL further back than its caller, in the idle I/O class", SKIP, async () => {
    const { runs } = await fullHost();
    const [run] = runs;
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
  test("one line per acquire, from a held slot and from `runUnderSlot`, with the slots held then and the ticket", SKIP, async () => {
    const { recorded, report, firstPid } = await fullHost();
    const [held, under, ...more] = recorded;
    assert.deepEqual(more, []);
    assert.deepEqual([held[1], held[2], held[3], held[5]], ["0", String(firstPid), "1", "ticket HEY-TEST · stub"]);
    const both = locksAreListed(fresh("probe")) ? "2" : "1";
    assert.deepEqual([under[1], under[3], under[5]], ["1", both, "ticket HEY-TEST · under"]);
    assert.match(report, new RegExp(String.raw`slotted runs: 2\nmost slots held at one moment: ${both}\n`));
  });
});

describe("the runs that hold no slot", () => {
  test("a real run holding a slot never shows it in its environment, and has a holder to be known by", SKIP, async () => {
    const { runs } = await fullHost();
    const [run] = runs;
    const pid = run.child.pid as number;
    assert.equal(readFileSync(`/proc/${pid}/environ`, "utf8").includes(`${SLOT_ENV}=`), false, "the run set the variable itself, after it started");
    assert.match(run.slot(), /^\d+$/);
    assert.ok(holderOf(pid) > 0);
  });
});
