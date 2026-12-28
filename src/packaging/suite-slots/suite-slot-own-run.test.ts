/**
 * A WAITER BEHIND ITS OWN RUN IS TOLD SO (HEY-506): the holder has a name, the ticket from the run's cgroup where the environment has none, and a waiter of the same run reads that.
 * Each case uses a private slot directory and a made-up `/proc`; the holder recorded is this process's parent, which is there to be seen.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { labelWithTicket, lockFileOf, recordWaiting, startTimeOf } from "../../suite-slots/suite-slot-record.ts";
import { ownRunMark, waitReport } from "../../suite-slots/suite-slot-wait-report.ts";

const scratch = temporaryDirectoryForFile("suite-own-run-");
const made = { count: 0 };

/** The holder of every case: a process that is there. */
const HOLDER = process.ppid;

/** A slot directory whose slot 0 is recorded as held by {@link HOLDER} as `label`. */
function heldSlot(label: string): string {
  made.count += 1;
  const directory = join(scratch, `slots-${made.count}`);
  mkdirSync(directory);
  writeFileSync(lockFileOf(directory, 0), `${HOLDER}\t0\t${label}\n`);
  return directory;
}

/** A made-up `/proc` in which the holder and this process are in the cgroup `scope`. */
function procWith(scope: string): string {
  made.count += 1;
  const directory = join(scratch, `proc-${made.count}`);
  for (const pid of [HOLDER, process.pid]) writeCgroup(join(directory, String(pid)), scope);
  return directory;
}

function writeCgroup(folder: string, scope: string): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "cgroup"), `0::/user.slice/agent-org-runs.slice/${scope}\n`);
}

const told = ": this is your own run";

test("a waiter in the holder's run unit is told it is its own run, a command's scope of that run included", () => {
  const directory = heldSlot("no ticket · break-check");
  const procDirectory = procWith("agent-org-run-HEY_505-cmd-123456.scope");
  assert.equal(ownRunMark(directory, 0, { label: "no ticket · check:changed", unit: "agent-org-run-HEY_505", procDirectory }), told);
});

test("a waiter of another unit is not told so, whatever the labels say", () => {
  const directory = heldSlot("ticket HEY-505 · break-check");
  const procDirectory = procWith("agent-org-run-HEY_503-1798400156753.scope");
  assert.equal(ownRunMark(directory, 0, { label: "ticket HEY-505 · check:changed", unit: "agent-org-run-HEY_505", procDirectory }), "");
});

test("where no cgroup can be read the ticket of the labels decides, and two runs of no ticket are never the same", () => {
  const procDirectory = join(scratch, "no-proc");
  const waiter = (label: string) => ({ label, unit: null, procDirectory });
  assert.equal(ownRunMark(heldSlot("ticket HEY-505 · break-check"), 0, waiter("ticket HEY-505 · check:changed")), told);
  assert.equal(ownRunMark(heldSlot("ticket HEY-505 · break-check"), 0, waiter("ticket HEY-50 · check:changed")), "");
  assert.equal(ownRunMark(heldSlot("no ticket · break-check"), 0, waiter("no ticket · break-check")), "");
});

test("a label made without ATOMAUT_TICKET takes the ticket from the run's cgroup", () => {
  assert.equal(labelWithTicket("break-check", {}, procWith("agent-org-run-HEY_505-1798402819321.scope")), "ticket HEY-505 · break-check");
  assert.equal(labelWithTicket("break-check", { ATOMAUT_TICKET: "HEY-1" }, procWith("agent-org-run-HEY_505-1.scope")), "ticket HEY-1 · break-check");
  assert.equal(labelWithTicket("break-check", {}, procWith("agent-org-run-publish-1.scope")), "no ticket · break-check");
});

test("what a waiting run prints says what ends an idle holder, and that the holder is its own run", () => {
  const directory = heldSlot("ticket HEY-505 · break-check");
  const said: string[] = [];
  const report = waitReport({ slotDir: directory, slots: 1, write: (text) => { said.push(text); }, reportMs: 1000, now: () => 1000, label: "ticket HEY-505 · check:changed" });
  report.say();
  report.taken();
  assert.match(said.join(""), /waiting for one \(waited 0m00s\)\. A holder that does nothing for 3 minutes is ended\.\n {2}slot 0: pid \d+, `ticket HEY-505 · break-check`, running 0m01s: this is your own run\n$/);
});

test("the next waiter deletes the lease-wait record of a process that is gone, and keeps one of a process that is there", () => {
  const directory = heldSlot("no ticket · x");
  const [gone, there] = [join(directory, "on-lease-999999999"), join(directory, `on-lease-${HOLDER}`)];
  writeFileSync(gone, "1\n");
  writeFileSync(there, `${startTimeOf(HOLDER)}\n`);
  recordWaiting({ dir: directory, pid: process.pid, began: 0, label: "w", write: () => {} });
  assert.deepEqual([existsSync(gone), existsSync(there)], [false, true]);
});
