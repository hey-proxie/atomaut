// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- starts only `node`, `sh`, `sleep`, `mkfifo`, `dd` and `flock` on slot directories this file makes; nothing here prompts or clears a session
/**
 * NO RUN HOLDS A SUITE SLOT FOR MORE THAN ITS CEILING (HEY-147). Each case uses a private slot directory, never the host's, and a ceiling of seconds. HEY-244: a child that ignores `SIGTERM` outlived this
 * file when its pid file was overwritten or its parent was gone, so the teardown sends `SIGKILL` to every process of this file's slot directories, and the loops that ignore `SIGTERM` end by themselves after a minute. Both holders are here: the shell
 * that holds a slot for the process that asked (`holdSuiteSlot`), and the timer of a command started in one (`runUnderSlot`), with the watcher behind it.
 * Every case is about real processes, so the file is end to end and may start 50 programs: what asks again and again whether a slot is free asks one shell (`flockProbe`).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { tmpDirForFile } from "../lib/tmp-fixture.ts";
import { flockProbe } from "./flock-probe.test.support.ts";
import { OVERRUNS_LOG } from "../suite-slots/suite-slot-record.ts";
import { END_GRACE_MS, MAX_HOLD_MS, runUnderSlot, SLOT_DIR_ENV, SLOT_ENV, WATCH_SCRIPT, watchArguments } from "../suite-slots/suite-slots.ts";

const HOLD = fileURLToPath(new URL("../suite-slots/suite-slot-hold.ts", import.meta.url));
const SLOTS = fileURLToPath(new URL("../suite-slots/suite-slots.ts", import.meta.url));
/** How long a case waits for what should happen. */
const LIMIT_MS = 10_000;
/** A grace period longer than a case waits: what is gone sooner was not left for the timer, which a CLI that exits with the command's status never reaches. */
const LONG_GRACE_MS = 30_000;
const CEILING = { maxHoldMs: 1500, graceMs: 1000 };
/** A loop that ends by itself after about a minute (600 rounds of 0.1 s): a worker that is killed runs no `after` hook, and what it started must still end. */
const LOOP = "n=0; while [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done";

const scratch = tmpDirForFile("suite-ceiling-");
const started: ChildProcess[] = [];
const probe = flockProbe();

/** The pid of every process whose environment names a slot directory under `root`: the children of this file's runs, wherever their parents are now. */
function processesUnder(root: string): number[] {
  const entry = `${SLOT_DIR_ENV}=${root}`;
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid
    && readFileText(join("/proc", name, "environ")).split("\0").some((line) => line === entry || line.startsWith(`${entry}/`))).map(Number);
}

/** The text of `path`, or nothing for a process that has ended or is another user's. */
function readFileText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

after(() => {
  probe.end();
  for (const child of started) child.kill("SIGKILL");
  for (const pid of processesUnder(scratch)) killIfThere(pid);
});

/** Send `SIGKILL` to `pid`, which may have ended on its own since it was listed. */
function killIfThere(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    return;
  }
}

let counter = 0;

/** A new empty directory called `name` under this file's. */
const fresh = (name: string): string => {
  counter += 1;
  const dir = join(scratch, `${name}-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** The environment of a ticket's run on this host that shares the slot directory `dir`: no `CI`, and not already inside a slot. */
const env = (dir: string): NodeJS.ProcessEnv => ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: dir });

const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));

/** Wait until `holds`, and fail naming `what` when it has not after {@link LIMIT_MS}. */
const until = async (what: string, holds: () => boolean | Promise<boolean>): Promise<void> => {
  const stop = Date.now() + LIMIT_MS;
  while (!(await holds())) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};

/** The `file` that `/proc` has for `pid`, empty for a process that has ended. */
const procText = (pid: number | string, file: string): string => {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
};

const gone = (pid: number): boolean => /^$|\) Z /.test(procText(pid, "stat"));
const isFree = (dir: string): Promise<boolean> => probe.isFree(join(dir, "slot-0.lock"));
const pidIn = (file: string): number => Number(readFileSync(file, "utf8"));

/** The lines of `overruns.log` in `dir`, one array of fields each. */
function overruns(dir: string): string[][] {
  const log = join(dir, OVERRUNS_LOG);
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("\t")) : [];
}

/**
 * A run that does what HEY-147's did: it takes a slot and never ends, with a child that ignores `SIGTERM`. `onTerm` is what it does on `SIGTERM`, and `ends` has it end on its own
 * before the ceiling.
 */
const HUNG = join(scratch, "hung.mjs");
writeFileSync(HUNG, `
import { spawn } from "node:child_process";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
const [childFile, onTerm] = process.argv.slice(2);
await holdSuiteSlot({ label: "hung", pollMs: 20, maxHoldMs: 2000, graceMs: 1000 });
if (onTerm === "ends") process.exit(0);
if (onTerm === "exits") process.on("SIGTERM", () => process.exit(3));
if (onTerm === "stays") process.on("SIGTERM", () => {});
const script = 'trap "" TERM; echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; n=0; while [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done';
spawn("sh", ["-c", script, childFile], { stdio: "ignore" });
setInterval(() => {}, 1000);
`);

/** A {@link HUNG} run on `dir` that does `onTerm` on `SIGTERM`, once it holds a slot and its child ignores `SIGTERM`. */
async function hungRun(dir: string, onTerm: string) {
  const childFile = join(fresh("hung"), "child");
  const run = spawn(process.execPath, [HUNG, childFile, onTerm], { env: env(dir), stdio: ["ignore", "ignore", "pipe"] });
  started.push(run);
  let said = "";
  run.stderr?.on("data", (chunk) => { said += String(chunk); });
  const ended = new Promise<[number | null, NodeJS.Signals | null]>((done) => run.on("close", (code, signal) => done([code, signal])));
  await until("the hung run's child to start", () => existsSync(childFile));
  return { run, ended, said: () => said, child: pidIn(childFile) };
}

/**
 * `WATCH_SCRIPT` as the holder runs it, but on a stderr that BLOCKS: a pipe that is full and that nobody reads, as the shell was given it. (A Node caller's stderr is in non-blocking mode once it has
 * started a holder, so a write to it fails at once, and a run through one cannot tell a message that keeps the lock from one that does not.) `watched` is the command to end, and the
 * answer drains the pipe. `dir` is the slot directory, and the lock is its slot 0.
 */
function onFullBlockingPipe(dir: string, watched: number) {
  const fifo = join(dir, "stderr");
  const own = ["mkfifo \"$FIFO\"", "exec 8<>\"$FIFO\"", "dd if=/dev/zero of=\"$FIFO\" bs=4096 count=1000 oflag=nonblock 2>/dev/null", "exec 2>&8 8>&-",
    "exec 9>>\"$LOCK\"", "flock --nonblock 9", WATCH_SCRIPT];
  const run = { pid: watched, slot: 0, slotDir: dir, label: "stopped reader", since: Date.now(), maxHoldMs: 1000, graceMs: 1000 };
  const watcher = spawn("/bin/sh", ["-c", own.join("\n"), "suite-slot-watch", ...watchArguments(run)], { env: { ...env(dir), FIFO: fifo, LOCK: join(dir, "slot-0.lock") }, stdio: "ignore" });
  started.push(watcher);
  return () => spawnSync("dd", [`if=${fifo}`, "of=/dev/null", "iflag=nonblock"]);
}

describe("a run that holds a slot past its ceiling is ended, with what it started", () => {
  for (const [name, onTerm, ending] of [
    ["one that dies of the SIGTERM", "dies", [null, "SIGTERM"]],
    ["one that exits from its own handler, which kills its holder", "exits", [3, null]],
    ["one that ignores the SIGTERM", "stays", [null, "SIGKILL"]],
  ] as const) {
    test(`${name}: it and its child are gone, the slot is free, and the run says why`, async () => {
      const dir = fresh("ceiling");
      const hung = await hungRun(dir, onTerm);
      assert.equal(await isFree(dir), false, "CONTROL: held while the run is under its ceiling");
      assert.equal(gone(hung.child), false, "CONTROL: the child runs");
      assert.deepEqual(await hung.ended, ending);
      await until("the child to be gone", () => gone(hung.child));
      await until("the slot to be free", () => isFree(dir));
      const [[at, pid, heldMs, slot, label], ...more] = overruns(dir);
      assert.deepEqual([more.length, pid, slot, label], [0, String(hung.run.pid), "0", "ticket HEY-TEST · hung"]);
      assert.ok(Number(heldMs) >= 2000 && !Number.isNaN(Date.parse(at)), `${at}, held ${heldMs} ms`);
      assert.match(hung.said(), /^suite-slots: this run has held slot 0 for 0m02s, the most a run may \(HEY-147\), and is being ended: ticket HEY-TEST · hung$/m);
    });
  }

  test("a reader of the run that has gone away does not stop the ending", async () => {
    const dir = fresh("no-reader");
    const hung = await hungRun(dir, "dies");
    hung.run.stderr?.destroy();
    await until("the run to be gone", () => gone(hung.run.pid as number));
    await until("the child to be gone", () => gone(hung.child));
    assert.equal(overruns(dir).length, 1);
  });

  test("a reader of the run that has stopped reading does not keep the slot", async () => {
    const dir = fresh("full-reader");
    const caller = spawn("sleep", ["60"], { stdio: "ignore" });
    started.push(caller);
    const drain = onFullBlockingPipe(dir, caller.pid as number);
    await until("the caller to be ended", () => gone(caller.pid as number));
    await until("the slot to be free", () => isFree(dir));
    drain();
    assert.equal(overruns(dir).length, 1);
  });

  test("a run that ends on its own before the ceiling is not recorded as ended", async () => {
    const dir = fresh("in-time");
    const run = spawnSync(process.execPath, [HUNG, "unused", "ends"], { env: env(dir), encoding: "utf8" });
    await pause(3500);
    assert.deepEqual([run.status, run.stderr, overruns(dir)], [0, "", []]);
  });

  test("a config's run is held to 60 minutes, with 30 s between the signals", async () => {
    assert.deepEqual([MAX_HOLD_MS, END_GRACE_MS], [3_600_000, 30_000]);
    const dir = fresh("default-ceiling");
    const script = `import(${JSON.stringify(pathToFileURL(HOLD).href)}).then((m) => m.holdSuiteSlot({ label: "plain" })).then(() => process.stdin.resume())`;
    const run = spawn(process.execPath, ["-e", script], { env: env(dir), stdio: ["pipe", "ignore", "ignore"] });
    started.push(run);
    await until("the run to hold a slot", () => holderArguments(run.pid as number) !== null);
    assert.deepEqual(holderArguments(run.pid as number)?.slice(9, 11), ["3600", "30"]);
    run.kill("SIGKILL");
  });
});

/** The command line of the shell that holds a slot for the run `pid`, or null while there is none. */
function holderArguments(pid: number): string[] | null {
  const children = procText(pid, `task/${pid}/children`).split(" ").filter(Boolean);
  return children.map((child) => procText(child, "cmdline").split("\0")).find((argv) => argv[3] === "suite-slot-hold") ?? null;
}

/** The pid of the process that stands behind a caller's timer for the command `pid`, or undefined when there is none. */
const watcherOf = (pid: number): number | undefined => {
  const found = readdirSync("/proc").find((name) => {
    const argv = procText(name, "cmdline").split("\0");
    return argv[3] === "suite-slot-watch" && argv[4] === String(pid);
  });
  return found === undefined ? undefined : Number(found);
};

/** A command with a child that ignores `SIGTERM`, whose pid it leaves in `childFile`, and that then does `then`. */
const withChild = (childFile: string, then: string) => ({ command: "sh", args: ["-c", `sh -c 'trap "" TERM; ${LOOP}' & echo $! > "$0"; ${then}`, childFile] });

/** A run of `runUnderSlot` on `dir`, with what it says kept in `messages`. */
function underSlot(dir: string, messages: string[] = []) {
  return { dir, env: env(dir), pollMs: 15, output: "ignore" as const, ...CEILING, label: "hung", write: (text: string) => { messages.push(text); } };
}

describe("a command that holds its slot past the ceiling is ended, with what it started", () => {
  for (const [name, then, status, graceMs] of [
    ["one that dies of the SIGTERM", "wait", 143, LONG_GRACE_MS],
    ["one that ignores the SIGTERM", `trap "" TERM; ${LOOP}`, 137, CEILING.graceMs],
    ["one that exits 0 on the SIGTERM, which did not pass", `trap "exit 0" TERM; ${LOOP}`, 143, LONG_GRACE_MS],
  ] as const) {
    test(`${name}: status ${status}, nothing of it left, the slot free, and a record`, async () => {
      const dir = fresh("command");
      const childFile = join(dir, "child");
      const messages: string[] = [];
      assert.equal(await runUnderSlot({ ...withChild(childFile, then), ...underSlot(dir, messages), graceMs }), status);
      await until("the child to be gone", () => gone(pidIn(childFile)));
      await until("the slot to be free", () => isFree(dir));
      assert.deepEqual(overruns(dir).map(([, , , slot, label]) => [slot, label]), [["0", "ticket HEY-TEST · hung"]]);
      assert.deepEqual(messages, ["suite-slots: this run has held slot 0 for 0m01s, the most a run may (HEY-147), and is being ended: ticket HEY-TEST · hung\n"]);
    });
  }

  test("a record that cannot be written is said, and the command is still ended", async () => {
    const dir = fresh("unwritable");
    mkdirSync(join(dir, OVERRUNS_LOG));
    const messages: string[] = [];
    assert.equal(await runUnderSlot({ command: "sleep", args: ["30"], ...underSlot(dir, messages) }), 143);
    assert.match(messages.join(""), /could not record this run in .+overruns\.log/);
  });

  test("a command that ends on its own before the ceiling keeps its status and leaves no record", async () => {
    const dir = fresh("command-in-time");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", "exit 7"], ...underSlot(dir) }), 7);
    await pause(CEILING.maxHoldMs + 3 * CEILING.graceMs);
    assert.deepEqual(overruns(dir), []);
  });
});

/** A command that runs until `release` exists, leaving its pid in `file`. */
const untilReleased = (file: string, release: string) => ({ command: "sh", args: ["-c", 'echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; until [ -e "$1" ]; do sleep 0.02; done', file, release] });

/** A process that calls `runUnderSlot` on `dir` for a `sleep`, once its command and the watcher behind it run. */
async function caller(dir: string) {
  const commandFile = join(dir, "command");
  const script = join(dir, "caller.mjs");
  writeFileSync(script, `
import { runUnderSlot } from ${JSON.stringify(pathToFileURL(SLOTS).href)};
const [dir, commandFile] = process.argv.slice(2);
await runUnderSlot({ command: "sh", args: ["-c", 'echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; exec sleep 30', commandFile], dir, maxHoldMs: 1500, graceMs: 500, label: "orphan" });
`);
  const run = spawn(process.execPath, [script, dir, commandFile], { env: env(dir), stdio: ["ignore", "ignore", "pipe"] });
  started.push(run);
  let said = "";
  run.stderr?.on("data", (chunk) => { said += String(chunk); });
  await until("the command to start", () => existsSync(commandFile));
  const command = pidIn(commandFile);
  await until("the watcher behind the caller's timer", () => watcherOf(command) !== undefined);
  return { run, command, said: () => said };
}

describe("the watcher behind a caller's timer", () => {
  test("the command of a caller that was KILLED, which keeps the slot, is still ended at the ceiling", async () => {
    const dir = fresh("orphan");
    const orphan = await caller(dir);
    orphan.run.kill("SIGKILL");
    assert.equal(await isFree(dir), false, "CONTROL: the command holds the slot without its caller");
    await until("the command to be gone", () => gone(orphan.command));
    await until("the slot to be free", () => isFree(dir));
    assert.equal(overruns(dir).length, 1);
    await until("the reason on the run's stderr", () => orphan.said().includes("HEY-147"));
  });

  test("it is ended with the command, so that nothing of the run holds its caller's stderr", async () => {
    const dir = fresh("watcher");
    const [file, release] = [join(dir, "command"), join(dir, "release")];
    const done = runUnderSlot({ ...untilReleased(file, release), ...underSlot(dir), maxHoldMs: MAX_HOLD_MS });
    await until("the command to start", () => existsSync(file));
    await until("the watcher", () => watcherOf(pidIn(file)) !== undefined);
    const watcher = watcherOf(pidIn(file)) as number;
    process.kill(watcher, "SIGSTOP");
    writeFileSync(release, "");
    assert.equal(await done, 0);
    await until("the watcher to be gone", () => gone(watcher));
  });
});
