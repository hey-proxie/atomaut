// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- starts only `node`, `sh` and `flock` on slot directories this file makes; nothing here prompts or clears a session
/**
 * NO COMMAND HOLDS A SUITE SLOT FOR MORE THAN ITS CEILING (HEY-147): the timer of a command started in a slot (`runUnderSlot`), with the watcher behind it. Each case uses a private slot directory, never the
 * host's, and a ceiling of seconds. HEY-244: the teardown sends `SIGKILL` to every process of this file's slot directories. The process that holds a slot for itself is in `suite-slot-ceiling.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";
import { OVERRUNS_LOG } from "../suite-slots/suite-slot-record.ts";
import { MAX_HOLD_MS, runUnderSlot } from "../suite-slots/suite-slots.ts";
import { environment, freed, freshIn, isGone, killAll, LOOP, overruns, pause, pidIn, procText, slotLock, until } from "./slot-ceiling.test.support.ts";
import { isGone as gone } from "./slot-ceiling.test.support.ts";
import { isLockFree } from "./slot-lock.test.support.ts";


const SLOTS = fileURLToPath(new URL("../suite-slots/suite-slots.ts", import.meta.url));
/** A grace period longer than a case waits: what is gone sooner was not left for the timer, which a CLI that exits with the command's status never reaches. */
const LONG_GRACE_MS = 30_000;
const CEILING = { maxHoldMs: 1500, graceMs: 1000 };

const scratch = temporaryDirectoryForFile("suite-ceiling-command-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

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

/** A run of `runUnderSlot` on `directory`, with what it says kept in `messages`. */
function underSlot(directory: string, messages: string[] = []) {
  return { dir: directory, env: environment(directory), pollMs: 15, output: "ignore" as const, ...CEILING, label: "hung", write: (text: string) => { messages.push(text); } };
}

describe("a command that holds its slot past the ceiling is ended, with what it started", () => {
  for (const [name, then, status, graceMs] of [
    ["one that dies of the SIGTERM", "wait", 143, LONG_GRACE_MS],
    ["one that ignores the SIGTERM", `trap "" TERM; ${LOOP}`, 137, CEILING.graceMs],
    ["one that exits 0 on the SIGTERM, which did not pass", `trap "exit 0" TERM; ${LOOP}`, 143, LONG_GRACE_MS],
  ] as const) {
    test(`${name}: status ${status}, nothing of it left, the slot free, and a record`, async () => {
      const directory = fresh("command");
      const childFile = join(directory, "child");
      const messages: string[] = [];
      assert.equal(await runUnderSlot({ ...withChild(childFile, then), ...underSlot(directory, messages), graceMs }), status);
      await until("the child to be gone", () => isGone(pidIn(childFile)));
      await freed(directory);
      assert.deepEqual(overruns(directory).map((record) => [record[3], record[4]]), [["0", "ticket HEY-TEST · hung"]]);
      assert.deepEqual(messages, ["suite-slots: this run has held slot 0 for 0m01s, the most a run may (HEY-147), and is being ended: ticket HEY-TEST · hung\n"]);
    });
  }

  test("a record that cannot be written is said, and the command is still ended", async () => {
    const directory = fresh("unwritable");
    mkdirSync(join(directory, OVERRUNS_LOG));
    const messages: string[] = [];
    assert.equal(await runUnderSlot({ command: "sleep", args: ["30"], ...underSlot(directory, messages) }), 143);
    assert.match(messages.join(""), /could not record this run in .+overruns\.log/);
  });

  test("a command that ends on its own before the ceiling keeps its status and leaves no record", async () => {
    const directory = fresh("command-in-time");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", "exit 7"], ...underSlot(directory) }), 7);
    await pause(CEILING.maxHoldMs + 3 * CEILING.graceMs);
    assert.deepEqual(overruns(directory), []);
  });
});

/** A command that runs until `release` exists, leaving its pid in `file`. */
const untilReleased = (file: string, release: string) => ({ command: "sh", args: ["-c", 'echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; until [ -e "$1" ]; do sleep 0.02; done', file, release] });

/** A process that calls `runUnderSlot` on `directory` for a `sleep`, once its command and the watcher behind it run. */
async function caller(directory: string) {
  const commandFile = join(directory, "command");
  const script = join(directory, "caller.mjs");
  writeFileSync(script, `
import { runUnderSlot } from ${JSON.stringify(pathToFileURL(SLOTS).href)};
const [dir, commandFile] = process.argv.slice(2);
await runUnderSlot({ command: "sh", args: ["-c", 'echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; exec sleep 30', commandFile], dir, maxHoldMs: 1500, graceMs: 500, label: "orphan" });
`);
  const run = spawn(process.execPath, [script, directory, commandFile], { env: environment(directory), stdio: ["ignore", "ignore", "pipe"] });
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
    const directory = fresh("orphan");
    const orphan = await caller(directory);
    orphan.run.kill("SIGKILL");
    assert.equal(isLockFree(slotLock(directory)), false, "CONTROL: the command holds the slot without its caller");
    await until("the command to be gone", () => isGone(orphan.command));
    await freed(directory);
    assert.equal(overruns(directory).length, 1);
    await until("the reason on the run's stderr", () => orphan.said().includes("HEY-147"));
  });

  test("it is ended with the command, so that nothing of the run holds its caller's stderr", async () => {
    const directory = fresh("watcher");
    const [file, release] = [join(directory, "command"), join(directory, "release")];
    const done = runUnderSlot({ ...untilReleased(file, release), ...underSlot(directory), maxHoldMs: MAX_HOLD_MS });
    await until("the command to start", () => existsSync(file));
    await until("the watcher", () => watcherOf(pidIn(file)) !== undefined);
    const watcher = watcherOf(pidIn(file)) as number;
    process.kill(watcher, "SIGSTOP");
    writeFileSync(release, "");
    assert.equal(await done, 0);
    await until("the watcher to be gone", () => isGone(watcher));
  });
});
