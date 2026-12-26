// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- starts only `flock`, `sleep`, `true` and `sh` on slot directories this file makes; nothing here prompts or clears a session
/** HEY-244: the waiter and holder records against real processes and the kernel's lock. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { holdersIn, waitersIn, WAITING_PREFIX } from "../../suite-slots/suite-slot-record.ts";
import { runUnderSlot, SLOT_ENV, SLOT_DIR_ENV, waitReport } from "../../suite-slots/suite-slots-program.ts";
import type { Condition } from "./suite-slot-hold.types.ts";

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

test("a record of a waiter that is gone is skipped, and the next waiter deletes it; so is one whose pid a later process took", async () => {
  const directory = fresh();
  const gone = spawn("true", [], { stdio: "ignore" });
  await new Promise((done) => gone.on("close", done));
  writeFileSync(join(directory, `${WAITING_PREFIX}${gone.pid}`), "1\t77\tticket HEY-1 · x\n");
  writeFileSync(join(directory, `${WAITING_PREFIX}${process.pid}`), "1\t0\tticket HEY-2 · reused pid\n");
  assert.deepEqual(waitersIn(directory), [], "neither is read");
  waitReport({ slotDir: directory, slots: 2, write: () => {}, reportMs: 60_000, now: () => 5, label: "ticket HEY-3 · y" }).say();
  assert.deepEqual(waitingFiles(directory), [`${WAITING_PREFIX}${process.pid}`], "the dead waiter's record is deleted, and this process's is its own");
  assert.deepEqual(waitersIn(directory).map(({ label }) => label), ["ticket HEY-3 · y"]);
});

test("a run of runUnderSlot that waits for both slots is listed as a waiter while it waits, and not once it has run", async () => {
  const directory = fresh();
  const environment = { ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-235", [SLOT_DIR_ENV]: directory };
  for (const slot of [0, 1]) {
    const holder = holdLock(join(directory, `slot-${slot}.lock`));
    started.push(holder);
  }
  await until("both slots to be held", () => holdersIn(directory, 2).length === 2);
  const run = runUnderSlot({ command: "true", dir: directory, env: environment, pollMs: 15, reportMs: 0, write: () => {}, output: "ignore" });
  await until("the waiter's record", () => waitersIn(directory).length === 1);
  assert.match(waitersIn(directory)[0].label, /^ticket HEY-235 · true$/);
  for (const child of started) child.kill("SIGKILL");
  assert.equal(await run, 0);
  assert.deepEqual(waitersIn(directory), []);
});

test("a holder counts only while its lock is held: a record in an unlocked slot is no holder", async () => {
  const directory = fresh();
  writeFileSync(join(directory, "slot-0.lock"), "4242\t1000\tticket HEY-227 · check:changed\n");
  assert.deepEqual(holdersIn(directory, 2), []);
  const locked = holdLock(join(directory, "slot-0.lock"));
  started.push(locked);
  await until("the lock", () => holdersIn(directory, 2).length === 1);
  assert.deepEqual(holdersIn(directory, 2), [{ slot: 0, pid: 4242, since: 1000, label: "ticket HEY-227 · check:changed" }]);
});
