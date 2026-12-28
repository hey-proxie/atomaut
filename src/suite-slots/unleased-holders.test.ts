/** Whether a slot's holder has a lease, decided over a made-up `/proc` (HEY-546): no lock and no process, so it runs where neither is shown. */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { Holder } from "./suite-slot-record.types.ts";
import { unleasedHolder } from "./unleased-holders.ts";

const HOLDER: Holder = { slot: 1, pid: 7, since: 1000, label: "suite" };
const FOUND = { slot: 1, label: "suite", heldMs: 500 };
const NOW = 1500;

const UNREAD = { ...FOUND, isUnread: true };
const MARKER = "ATOMAUT_BUDGET_RUN=42:check:changed";

const environText = (...entries: string[]): string => entries.map((entry) => `${entry}\0`).join("");

/** The text of a `/proc/<pid>/stat` whose 22nd field, the start time, is `startTime`. */
const statText = (pid: number, startTime: number): string => `${pid} (node) ${"0 ".repeat(19)}${startTime} 0`;

/** A `/proc` whose process 7 was started with `entries`, and whose processes 7 and 42 are alive. */
function procWith(...entries: string[]): string {
  const proc = temporaryDirectory("unleased-proc-");
  for (const pid of ["7", "42"]) mkdirSync(join(proc, pid));
  writeFileSync(join(proc, "7", "environ"), environText(...entries));
  for (const pid of [7, 42]) writeFileSync(join(proc, String(pid), "stat"), statText(pid, 100));
  return proc;
}

/** The made `/proc` in `directory`, whose pause waits for no time: `meanwhile` changes the files in it, and `pauses` counts the calls. */
function madeProc(directory: string, meanwhile = (): void => {}): { directory: string; pause: () => void; pauses: () => number } {
  let count = 0;
  const pause = (): void => {
    count += 1;
    meanwhile();
  };
  return { directory, pause, pauses: () => count };
}

test("a holder started inside a live budget run has a lease", () => {
  assert.deepEqual(unleasedHolder(HOLDER, NOW, madeProc(procWith("A=1", MARKER))), []);
});

test("a holder with no marker, or one of a budget run that has ended, has none", () => {
  assert.deepEqual(unleasedHolder(HOLDER, NOW, madeProc(procWith("A=1"))), [FOUND]);
  assert.deepEqual(unleasedHolder(HOLDER, NOW, madeProc(procWith("ATOMAUT_BUDGET_RUN=43:check:changed"))), [FOUND]);
});

test("a holder whose process cannot be read, or that recorded none, is unread", () => {
  const proc = madeProc(procWith("A=1"));
  for (const pid of [8, null]) assert.deepEqual(unleasedHolder({ ...HOLDER, pid }, NOW, proc), [UNREAD]);
});

test("a holder that recorded no time has been held for no known time", () => {
  assert.deepEqual(unleasedHolder({ ...HOLDER, since: null }, NOW, madeProc(procWith("A=1"))), [{ ...FOUND, heldMs: null }]);
});

test("an environ that is empty on the first read and filled on the next is judged by the next (HEY-547)", () => {
  for (const [entry, expected] of [[MARKER, []], ["A=1", [FOUND]]] as const) {
    const directory = procWith();
    const proc = madeProc(directory, () => writeFileSync(join(directory, "7", "environ"), environText(entry)));
    assert.deepEqual(unleasedHolder(HOLDER, NOW, proc), expected);
    assert.equal(proc.pauses(), 1);
  }
});

test("an environ that stays empty is read a bounded number of times, and then said to be unread", () => {
  const proc = madeProc(procWith());
  assert.deepEqual(unleasedHolder(HOLDER, NOW, proc), [UNREAD]);
  assert.equal(proc.pauses(), 199);
});

test("a process that is gone, is another one or refuses the read is unread at once", () => {
  const reused = procWith();
  const another = madeProc(reused, () => writeFileSync(join(reused, "7", "stat"), statText(7, 200)));
  assert.deepEqual(unleasedHolder(HOLDER, NOW, another), [UNREAD]);
  assert.equal(another.pauses(), 1);

  const gone = procWith();
  rmSync(join(gone, "7", "stat"));
  const noProcess = madeProc(gone);
  assert.deepEqual(unleasedHolder(HOLDER, NOW, noProcess), [UNREAD]);
  assert.equal(noProcess.pauses(), 0);

  // A directory named `environ` cannot be read by any user, root included.
  const refusing = procWith();
  rmSync(join(refusing, "7", "environ"));
  mkdirSync(join(refusing, "7", "environ"));
  const refused = madeProc(refusing);
  assert.deepEqual(unleasedHolder(HOLDER, NOW, refused), [UNREAD]);
  assert.equal(refused.pauses(), 0);
});

test("an environ filled during the pause by another process of the same pid is not judged (HEY-547)", () => {
  const directory = procWith();
  const proc = madeProc(directory, () => {
    writeFileSync(join(directory, "7", "environ"), environText("A=1"));
    writeFileSync(join(directory, "7", "stat"), statText(7, 200));
  });
  assert.deepEqual(unleasedHolder(HOLDER, NOW, proc), [UNREAD]);
});
