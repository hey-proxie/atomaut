// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- starts only `node`, `sh` and `sleep` on slot directories this file makes; nothing here prompts or clears a session
/**
 * A SIGNALLED SLOT RUN ENDS ITS WHOLE TREE, FREES ITS SLOT AND NEVER STARTS AGAIN (HEY-244). `check:changed`'s outer process is `runUnderSlot`'s wrapper, and on 2026-12-21 a SIGTERM to it left
 * every process its command had started running under `systemd --user`, outside the slot limit. Each case uses a private slot directory, never the host's.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { freshIn } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { RUNS_LOG } from "../../suite-slots/suite-slot-record.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import type { Condition } from "./suite-slot-hold.types.ts";

const SLOTS = fileURLToPath(new URL("../../suite-slots/suite-slots-program.ts", import.meta.url));
const LIMIT_MS = 10_000;
/** A loop that ends by itself after about a minute, so that a case that fails leaves nothing for long. Its `sleep 0.1` inherits the slot's lock and can outlive the killed shell by that long, so a case waits for the slot to be free. */
const LOOP = "n=0; while [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done";

const scratch = temporaryDirectoryForFile("suite-signal-");
const started: ChildProcess[] = [];
const pids: number[] = [];
after(() => {
  for (const child of started) child.kill("SIGKILL");
  for (const pid of pids) killIfThere(pid);
});

/** Send `SIGKILL` to `pid`, which the cases want gone already. */
function killIfThere(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    return;
  }
}
/** A process that holds the lock of `file` itself (`exec` keeps the descriptor), so that killing it frees the slot. */
const holdLock = (file: string): ChildProcess => spawn("sh", ["-c", 'exec 9>>"$0"; flock 9 && exec sleep 60', file], { stdio: "ignore" });
const fresh = freshIn(scratch);
const environment = (directory: string): NodeJS.ProcessEnv => ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: directory });
const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, isMet: Condition): Promise<void> => {
  const stop = Date.now() + LIMIT_MS;
  while (!isMet()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};
const procText = (pid: number, file: string): string => {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
};
/** The pid of the process that stands behind the timer of the command `pid`, or undefined when there is none. */
const watcherOf = (pid: number): number | undefined => {
  const found = readdirSync("/proc").find((name) => {
    const argv = procText(Number(name), "cmdline").split("\0");
    return argv[3] === "suite-slot-watch" && argv[4] === String(pid);
  });
  return found === undefined ? undefined : Number(found);
};
const isGone = (pid: number): boolean => /^$|\) Z /.test(procText(pid, "stat"));
const isFree = (directory: string, slot = 0): boolean => spawnSync("flock", ["--nonblock", join(directory, `slot-${slot}.lock`), "true"]).status === 0;
const runsLog = (directory: string): string[] => (existsSync(join(directory, RUNS_LOG)) ? readFileSync(join(directory, RUNS_LOG), "utf8").trim().split("\n") : []);

/**
 * A wrapper process in the slot directory `directory`, `runUnderSlot` of `sh` with `arguments_`, that reports how it ended in a file as `<status>`. A FILE, and `exit` and not `close`: a pipe is held open by every process the command left
 * behind, so a case would then wait for exactly what it checks to be gone.
 */
function wrapper(directory: string, arguments_: string[]) {
  const script = join(directory, "wrapper.mjs");
  writeFileSync(script, `
import { runUnderSlot } from ${JSON.stringify(pathToFileURL(SLOTS).href)};
const [dir, command, ...args] = process.argv.slice(2);
const status = await runUnderSlot({ command, args, dir, pollMs: 20, label: "signalled" });
process.stdout.write(String(status));
process.exitCode = status;
`);
  const out = join(directory, "status");
  const run = spawn(process.execPath, [script, directory, "sh", ...arguments_], { env: environment(directory), stdio: ["ignore", openSync(out, "w"), "ignore"] });
  started.push(run);
  const exited = new Promise<[number | null, NodeJS.Signals | null]>((done) => run.on("exit", (code, signal) => done([code, signal])));
  const timedOut = new Promise<never>((_, reject) => { setTimeout(() => reject(new Error("the wrapper did not exit: a timer of the run is still pending")), LIMIT_MS).unref(); });
  const ended = Promise.race([exited, timedOut]);
  return { run, ended, said: () => readFileSync(out, "utf8") };
}

/** A command with a child, a grandchild and a child that ignores `SIGTERM`, whose pids it leaves in `file`, one a line. */
const TREE = `sh -c '${LOOP}' & child=$!
sh -c 'sleep 60 & echo $! >> "$0"; ${LOOP}' "$0" & mid=$!
sh -c 'trap "" TERM; echo $$ >> "$0"; ${LOOP}' "$0" &
echo $child >> "$0"; echo $mid >> "$0"
${LOOP}`;

describe("a slot run that is sent SIGTERM", () => {
  test("ends the command, everything it started and the child that ignores SIGTERM, frees the slot, and never reports 0", async () => {
    const directory = fresh("tree");
    const file = join(directory, "pids");
    const run = wrapper(directory, ["-c", TREE, file]);
    await until("the whole tree to start", () => existsSync(file) && readFileSync(file, "utf8").trim().split("\n").length >= 4);
    const tree = readFileSync(file, "utf8").trim().split("\n").map(Number);
    pids.push(...tree);
    assert.equal(isFree(directory), false, "CONTROL: the slot is held while the tree runs");
    const command = Number(readFileSync(join(directory, "slot-0.lock"), "utf8").split("\t", 1)[0]);
    await until("the watcher behind the command's timer", () => watcherOf(command) !== undefined);
    assert.ok(tree.every((pid) => !isGone(pid)), "CONTROL: every process of the tree runs");
    run.run.kill("SIGTERM");
    const [code] = await run.ended;
    assert.notEqual(code, 0);
    assert.equal(run.said(), "143");
    await until("the whole tree to be gone", () => tree.every(isGone));
    await until("the slot to be free", () => isFree(directory));
    assert.equal(runsLog(directory).length, 1, "the command was started once");
    await until("the watcher behind the command's timer to be gone", () => watcherOf(command) === undefined);
    assert.equal(existsSync(join(directory, "overruns.log")), false, "a stopped run is not an overrun");
  });

  test("while it waits for a slot, ends the wait and starts no command", async () => {
    const directory = fresh("waiting");
    const holders = [0, 1].map((slot) => {
      const holder = holdLock(join(directory, `slot-${slot}.lock`));
      started.push(holder);
      return holder;
    });
    await until("both slots to be held", () => !isFree(directory, 0) && !isFree(directory, 1));
    const marks = join(directory, "marks");
    const run = wrapper(directory, ["-c", 'echo ran >> "$0"', marks]);
    await pause(300);
    run.run.kill("SIGTERM");
    const [code] = await run.ended;
    assert.notEqual(code, 0);
    assert.equal(existsSync(marks), false, "no command started");
    assert.deepEqual(runsLog(directory), []);
    for (const holder of holders) holder.kill("SIGKILL");
  });

  test("never reports 0 for a command that exits 0 when it is told to end", async () => {
    const directory = fresh("trapped");
    const ready = join(directory, "ready");
    const run = wrapper(directory, ["-c", "trap 'exit 0' TERM; sleep 30 & echo $! > \"$0.tmp\"; mv \"$0.tmp\" \"$0\"; wait", ready]);
    await until("the command to set its trap", () => existsSync(ready));
    pids.push(Number(readFileSync(ready, "utf8")));
    run.run.kill("SIGTERM");
    await run.ended;
    assert.equal(run.said(), "143");
  });
});
