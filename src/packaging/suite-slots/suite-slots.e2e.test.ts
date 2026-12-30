/**
 * The cases of the slot wrapper that need the real `flock` in a temp directory: a fake lock would prove the wrapper and not the limit. What is only decided is in `suite-slots.test.ts`.
 * The wait must never probe a slot lock, because a probe takes a free lock for an instant and a holder that tries in that instant loses and exits.
 * The plain holders in the kernel-lock test exec `sleep`, so killing one frees its lock.
 * The `comm` field of `/proc/<pid>/stat` may hold spaces, so the stat line is split after its last `)`.
 * The slot directory must not move with a sandbox's variables, because a private directory is a private limit.
 * The entry points (the command line, `SLOT_ENV`, the default directory from a sandbox) and the priority a command gets, are in `suite-slots-entry.e2e.test.ts`.
 * A file may start 50 programs: a slot run here is two (its holder and the watcher behind it); a run that waits to start starts none.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { labelWithTicket } from "../../suite-slots/suite-slot-record.ts";
import { runUnderSlot, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import { waitsFor } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { isLockFree } from "../slot-ceiling/slot-lock.test.support.ts";
import { noBoard, servedBoard } from "./suite-board.test.support.ts";
import type { Condition } from "./suite-slot-hold.types.ts";

const SKIP = { skip: needsProc() };

const scratch = mkdtempSync(join(tmpdir(), "suite-slots-e2e-"));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
/** How often a waiter looks again. */
const WAIT_POLL = 300;
/** The poll of the case that asserts a waiter speaks once, so that it polls more than once while that case looks. */
const ONCE_POLL = 150;
const fresh = (() => {
  let counter = 0;
  return (name: string): string => { counter += 1; const directory = join(scratch, `${name}-${counter}`); mkdirSync(directory, { recursive: true }); return directory; };
})();
const quick = { pollMs: WAIT_POLL, write: () => {}, output: "ignore" as const };
/**
 * The environment of a run on this host: no `CI`, and not already inside a slot (the suite entry sets `SLOT_ENV` for the tests it runs).
 * @param extra the variables set over the host's, where a value of undefined removes one
 */
const environment = (extra: Record<string, string | undefined> = {}) => ({ ...process.env, ...noBoard(), CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: undefined, ...extra });
const until = async (what: string, isHeld: Condition): Promise<void> => {
  const stop = Date.now() + 5000;
  while (!isHeld()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

/** A command that runs until `release` exists and leaves `started` behind: a holder (or a contender) a test can let go of. */
const holdsUntil = (release: string, started: string) => ({ command: "sh", args: ["-c", `touch "$1"; ${waitsFor("$0")}`, release, started] });

/**
 * Holds one slot of `directory` through the module itself, and resolves once it is held.
 * @param directory the slot directory the holder takes a slot in
 * @param name the label of the holder, and the prefix of its release and started files
 * @param extra the variables set over its environment
 */
async function hold(directory: string, name: string, extra: Record<string, string | undefined> = {}) {
  const release = join(directory, `${name}.release`);
  const started = join(directory, `${name}.started`);
  const done = runUnderSlot({ ...holdsUntil(release, started), dir: directory, env: environment(extra), ...quick, label: name });
  await until(`${name} to hold a slot`, () => existsSync(started));
  return { done, release: () => writeFileSync(release, ""), name };
}

describe("done-when 4: a suite that may not start waits (the control first)", () => {
  test("CONTROL: with room, a second suite starts at once and waits for nothing", async () => {
    const directory = fresh("control");
    const first = await hold(directory, "first");
    const messages: string[] = [];
    const status = await runUnderSlot({ command: "true", dir: directory, env: environment(), ...quick, write: (text) => { messages.push(text); } });
    assert.equal(status, 0);
    assert.deepEqual(messages, [], "a free slot is taken without a word");
    first.release();
    await first.done;
  });

  test("while the board gives no room a third does NOT start, says why, and then runs and returns its own exit code", SKIP, async () => {
    const directory = fresh("queue");
    const board = await servedBoard();
    const [holderA, holderB] = [await hold(directory, "a", board.env), await hold(directory, "b", board.env)];
    board.block();
    const started = join(directory, "third.started");
    const messages: string[] = [];
    const third = runUnderSlot({ command: "sh", args: ["-c", 'touch "$0"; exit 7', started], dir: directory, env: environment(board.env), ...quick, pollMs: ONCE_POLL, write: (text) => { messages.push(text); } });
    await until("the first waiting message", () => messages.length > 0);
    await new Promise((done) => setTimeout(done, 350));
    assert.equal(existsSync(started), false, "the third suite has not started while the board gives no room");
    assert.equal(messages.length, 1, "it said so ONCE at the start, not on every poll");
    assert.match(messages[0], /waits to start/);
    assert.match(messages[0], new RegExp(`slot 0: pid \\d+, \`${labelWithTicket("a", {})}\``));
    assert.match(messages[0], new RegExp(`slot 1: pid \\d+, \`${labelWithTicket("b", {})}\``));
    board.open();
    assert.equal(await third, 7, "the waiter ran and the command's own status came back");
    assert.equal(existsSync(started), true);
    holderA.release();
    holderB.release();
    await Promise.all([holderA.done, holderB.done]);
    await board.close();
  });

  test("a holder KILLED mid-run (SIGKILL, no clean-up) frees its slot for the next run", async () => {
    const directory = fresh("killed");
    const holder = await hold(directory, "a");
    const [pid] = readFileSync(join(directory, "slot-0.lock"), "utf8").trim().split("\t", 1);
    process.kill(Number(pid), "SIGKILL");
    assert.equal(await holder.done, 137, "the killed holder's own status is 128 + 9");
    await until("the kernel to free the killed holder's slot", () => isLockFree(join(directory, "slot-0.lock")));
    const out = join(directory, "out");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", `echo "$${SLOT_ENV}" > "$0"`, out], dir: directory, env: environment(), ...quick }), 0);
    assert.equal(readFileSync(out, "utf8"), "0\n", "the slot the killed holder never released by hand");
  });

  test("a run passes the slots that plain `flock -n` holders hold, with no record of their own, and takes the lowest free one", async () => {
    const directory = fresh("kernel");
    const held = (index: number) => join(directory, `slot-${index}.held`);
    const holders = [0, 1].map((index) => spawn("sh", ["-c", 'exec 9>>"$0"; flock -n 9 && { touch "$1"; exec sleep 30; }', join(directory, `slot-${index}.lock`), held(index)], { stdio: "ignore" }));
    await until("both plain holders to hold", () => [0, 1].every((index) => existsSync(held(index))));
    for (const index of [0, 1]) assert.equal(isLockFree(join(directory, `slot-${index}.lock`)), false, `slot ${index} is held by the plain holder`);
    const out = join(directory, "out");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", `echo "$${SLOT_ENV}" > "$0"`, out], dir: directory, env: environment(), ...quick }), 0);
    assert.equal(readFileSync(out, "utf8"), "2\n");
    for (const holder of holders) holder.kill("SIGKILL");
  });
});

describe("done-when 3: a runner (CI set) takes no slot and is not reniced", () => {
  test("with other suites running, a run with CI set starts at once and never touches the slot directory", async () => {
    const directory = fresh("ci");
    const [holderA, holderB] = [await hold(directory, "a"), await hold(directory, "b")];
    const out = join(directory, "ci.out");
    const status = await runUnderSlot({ command: "sh", args: ["-c", `echo "slot=\${${SLOT_ENV}-none}" > "$0"`, out], dir: directory, env: environment({ CI: "true" }), ...quick });
    assert.equal(status, 0);
    assert.equal(readFileSync(out, "utf8").trim(), "slot=none");
    holderA.release();
    holderB.release();
    await Promise.all([holderA.done, holderB.done]);
  });
});
