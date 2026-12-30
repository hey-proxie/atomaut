/**
 * HEY-244: a run that waits for a slot says so in the slot directory (`waiting-<pid>`), so that the board can name the holder of a slot that someone has waited on for too long. A record of a dead waiter is skipped, and
 * a record of a holder counts only while the kernel's lock is held.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { startTimeOf, waitersIn } from "../../suite-slots/suite-slot-record.ts";
import { WAITING_PREFIX } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { waitReport } from "../../suite-slots/suite-slots-program.ts";

const scratch = temporaryDirectoryForFile("suite-waiting-");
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
test("a wait writes waiting-<pid> at its first report, with when it began and its label, and deletes it when the slot is taken", () => {
  const directory = fresh();
  let at = 1_000_000;
  const wait = waitReport({ slotDir: directory, write: () => {}, reportMs: 60_000, now: () => at, label: "ticket HEY-235 · check:changed" });
  assert.deepEqual(waitingFiles(directory), [], "nothing before the first report");
  wait.say("waits: made up");
  at += 5000;
  assert.deepEqual(waitersIn(directory), [{ pid: process.pid, began: 1_000_000, startTime: startTimeOf(process.pid), label: "ticket HEY-235 · check:changed" }]);
  wait.taken();
  assert.deepEqual([waitingFiles(directory), waitersIn(directory)], [[], []]);
});

test("a record that cannot be written is said once and the wait goes on", () => {
  const directory = join(fresh(), "missing", "deeper");
  const said: string[] = [];
  const wait = waitReport({ slotDir: directory, write: (text) => { said.push(text); }, reportMs: 60_000, now: () => 1, label: "x" });
  wait.say("waits: made up");
  wait.say("waits: made up");
  assert.equal(said.filter((text) => text.includes("could not record this wait")).length, 1);
  assert.equal(existsSync(directory), false);
});

test("a wait can be recorded before anything is said of it, which gives a run its turn, and is deleted all the same", () => {
  const directory = fresh();
  const said: string[] = [];
  const wait = waitReport({ slotDir: directory, write: (text) => { said.push(text); }, reportMs: 60_000, now: () => 7, label: "x" });
  wait.record();
  assert.deepEqual([waitersIn(directory).map(({ began }) => began), said, wait.waited()], [[7], [], null]);
  wait.taken();
  assert.deepEqual(waitingFiles(directory), []);
});
