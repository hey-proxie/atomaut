/** HEY-244: the waiter and holder records against real processes and the kernel's lock. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { holdersIn, waitersIn } from "../../suite-slots/suite-slot-record.ts";
import { WAITING_PREFIX } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { runUnderSlot, SLOT_DIR_ENV, SLOT_ENV, waitReport } from "../../suite-slots/suite-slots-program.ts";
import { heldHost } from "./suite-board.test.support.ts";
import type { Condition } from "./suite-slot-hold.types.ts";

const SKIP = { skip: needsProc() };

const scratch = temporaryDirectoryForFile("suite-waiting-");
const started: ChildProcess[] = [];
after(() => { for (const child of started) child.kill("SIGKILL"); });
/** A process that holds the lock of `file` itself (`exec` keeps the descriptor), so that killing it frees the slot. */
const holdLock = (file: string): ChildProcess => spawn("sh", ["-c", 'exec 9>>"$0"; flock --nonblock 9 && exec sleep 60', file], { stdio: "ignore" });
const fresh = (() => {
  let counter = 0;
  return (): string => {
    counter += 1;
    const directory = join(scratch, `d-${counter}`);
    mkdirSync(directory, { recursive: true });
    return directory;
  };
})();
const waitingFiles = (directory: string): string[] => readdirSync(directory).filter((name) => name.startsWith(WAITING_PREFIX));
const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, isHeld: Condition): Promise<void> => {
  const stop = Date.now() + 10_000;
  while (!isHeld()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};

test("a record of a waiter that is gone is skipped, and the next waiter deletes it; so is one whose pid a later process took", SKIP, async () => {
  const directory = fresh();
  const gone = spawn("true", [], { stdio: "ignore" });
  await new Promise((done) => gone.on("close", done));
  writeFileSync(join(directory, `${WAITING_PREFIX}${gone.pid}`), "1\t77\tticket HEY-1 · x\n");
  writeFileSync(join(directory, `${WAITING_PREFIX}${process.pid}`), "1\t0\tticket HEY-2 · reused pid\n");
  assert.deepEqual(waitersIn(directory), [], "neither is read");
  waitReport({ slotDir: directory, write: () => {}, reportMs: 60_000, now: () => 5, label: "ticket HEY-3 · y" }).say("waits: made up");
  assert.deepEqual(waitingFiles(directory), [`${WAITING_PREFIX}${process.pid}`], "the dead waiter's record is deleted, and this process's is its own");
  assert.deepEqual(waitersIn(directory).map(({ label }) => label), ["ticket HEY-3 · y"]);
});

test("a run of runUnderSlot that waits to start is listed as a waiter while it waits, and not once it has run", SKIP, async () => {
  const directory = fresh();
  const held = heldHost();
  const environment = { ...process.env, ...held.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-235", [SLOT_DIR_ENV]: directory };
  const run = runUnderSlot({ command: "true", dir: directory, env: environment, look: held.look, pollMs: 15, reportMs: 0, write: () => {}, output: "ignore" });
  await until("the waiter's record", () => waitersIn(directory).length === 1);
  assert.match(waitersIn(directory)[0].label, /^ticket HEY-235 · true$/);
  held.open();
  assert.equal(await run, 0);
  assert.deepEqual(waitersIn(directory), []);
});

test("a holder counts only while its lock is held: a record in an unlocked slot is no holder", SKIP, async () => {
  const directory = fresh();
  writeFileSync(join(directory, "slot-0.lock"), "4242\t1000\tticket HEY-227 · check:changed\n");
  assert.deepEqual(holdersIn(directory), []);
  const locked = holdLock(join(directory, "slot-0.lock"));
  started.push(locked);
  await until("the lock", () => holdersIn(directory).length === 1);
  assert.deepEqual(holdersIn(directory), [{ slot: 0, pid: 4242, since: 1000, label: "ticket HEY-227 · check:changed" }]);
});

test("what a waiting run prints says what ends an idle suite, which suites run, and that one is its own run", SKIP, async () => {
  const directory = fresh();
  const lock = join(directory, "slot-0.lock");
  const holder = holdLock(lock);
  started.push(holder);
  writeFileSync(lock, `${holder.pid}\t1000\tticket HEY-505 · break-check\n`);
  await until("the lock", () => holdersIn(directory).length === 1);
  const said: string[] = [];
  const report = waitReport({ slotDir: directory, write: (text) => { said.push(text); }, reportMs: 1000, now: () => 1000, label: "ticket HEY-505 · check:changed" });
  report.say("waits: made up");
  report.taken();
  assert.match(said.join(""), /waits to start \(waited 0m00s\): waits: made up\nA suite that does nothing for 3 minutes is ended\. 1 suite runs now:\n {2}slot 0: pid \d+, `ticket HEY-505 · break-check`, running 0m00s: this is your own run\n$/);
});
