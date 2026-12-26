// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- starts only `node`, `sh`, `sleep`, `mkfifo`, `dd` and `flock` on slot directories this file makes; nothing here prompts or clears a session
/**
 * NO RUN HOLDS A SUITE SLOT FOR MORE THAN ITS CEILING (HEY-147). Each case uses a private slot directory, never the host's, and a ceiling of seconds. HEY-244: a child that ignores `SIGTERM` outlived this
 * file when its pid file was overwritten or its parent was gone, so the teardown sends `SIGKILL` to every process of this file's slot directories, and the loops that ignore `SIGTERM` end by themselves after a minute. Here the holder is the shell that holds a slot for the process that asked (`holdSuiteSlot`).
 * Every case is about real processes, so the file is end to end and may start 50 programs: the cases of a command run in a slot are in `suite-slot-ceiling-command.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { END_GRACE_MS, MAX_HOLD_MS, WATCH_SCRIPT, watchArguments } from "../../suite-slots/suite-slots-program.ts";
import { environment, freed, freshIn, isGone, killAll, overruns, pause, pidIn, procText, slotLock, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { isLockFree } from "../slot-ceiling/slot-lock.test.support.ts";


const HOLD = fileURLToPath(new URL("../../suite-slots/suite-slot-hold-program.ts", import.meta.url));
const scratch = temporaryDirectoryForFile("suite-ceiling-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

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

/** A {@link HUNG} run on `directory` that does `onTerm` on `SIGTERM`, once it holds a slot and its child ignores `SIGTERM`. */
async function hungRun(directory: string, onTerm: string) {
  const childFile = join(fresh("hung"), "child");
  const run = spawn(process.execPath, [HUNG, childFile, onTerm], { env: environment(directory), stdio: ["ignore", "ignore", "pipe"] });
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
 * answer drains the pipe. `directory` is the slot directory, and the lock is its slot 0.
 */
function onFullBlockingPipe(directory: string, watched: number) {
  const fifo = join(directory, "stderr");
  const own = ["mkfifo \"$FIFO\"", "exec 8<>\"$FIFO\"", "dd if=/dev/zero of=\"$FIFO\" bs=4096 count=1000 oflag=nonblock 2>/dev/null", "exec 2>&8 8>&-",
    "exec 9>>\"$LOCK\"", "flock --nonblock 9", WATCH_SCRIPT];
  const run = { pid: watched, slot: 0, slotDir: directory, label: "stopped reader", since: Date.now(), maxHoldMs: 1000, graceMs: 1000 };
  const watcher = spawn("/bin/sh", ["-c", own.join("\n"), "suite-slot-watch", ...watchArguments(run)], { env: { ...environment(directory), FIFO: fifo, LOCK: join(directory, "slot-0.lock") }, stdio: "ignore" });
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
      const directory = fresh("ceiling");
      const hung = await hungRun(directory, onTerm);
      assert.equal(isLockFree(slotLock(directory)), false, "CONTROL: held while the run is under its ceiling");
      assert.equal(isGone(hung.child), false, "CONTROL: the child runs");
      assert.deepEqual(await hung.ended, ending);
      await until("the child to be gone", () => isGone(hung.child));
      await freed(directory);
      const [[at, pid, heldMs, slot, label], ...more] = overruns(directory);
      assert.deepEqual([more.length, pid, slot, label], [0, String(hung.run.pid), "0", "ticket HEY-TEST · hung"]);
      assert.ok(Number(heldMs) >= 2000 && !Number.isNaN(Date.parse(at)), `${at}, held ${heldMs} ms`);
      assert.match(hung.said(), /^suite-slots: this run has held slot 0 for 0m02s, the most a run may \(HEY-147\), and is being ended: ticket HEY-TEST · hung$/m);
    });
  }

  test("a reader of the run that has gone away does not stop the ending", async () => {
    const directory = fresh("no-reader");
    const hung = await hungRun(directory, "dies");
    hung.run.stderr?.destroy();
    await until("the run to be gone", () => isGone(hung.run.pid as number));
    await until("the child to be gone", () => isGone(hung.child));
    assert.equal(overruns(directory).length, 1);
  });

  test("a reader of the run that has stopped reading does not keep the slot", async () => {
    const directory = fresh("full-reader");
    const caller = spawn("sleep", ["60"], { stdio: "ignore" });
    started.push(caller);
    const drain = onFullBlockingPipe(directory, caller.pid as number);
    await until("the caller to be ended", () => isGone(caller.pid as number));
    await freed(directory);
    drain();
    assert.equal(overruns(directory).length, 1);
  });

  test("a run that ends on its own before the ceiling is not recorded as ended", async () => {
    const directory = fresh("in-time");
    const run = spawnSync(process.execPath, [HUNG, "unused", "ends"], { env: environment(directory), encoding: "utf8" });
    await pause(3500);
    assert.deepEqual([run.status, run.stderr, overruns(directory)], [0, "", []]);
  });

  test("a config's run is held to 60 minutes, with 30 s between the signals", async () => {
    assert.deepEqual([MAX_HOLD_MS, END_GRACE_MS], [3_600_000, 30_000]);
    const directory = fresh("default-ceiling");
    const script = `import(${JSON.stringify(pathToFileURL(HOLD).href)}).then((m) => m.holdSuiteSlot({ label: "plain" })).then(() => process.stdin.resume())`;
    const run = spawn(process.execPath, ["-e", script], { env: environment(directory), stdio: ["pipe", "ignore", "ignore"] });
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
