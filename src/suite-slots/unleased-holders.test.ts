/** Whether a slot's holder has a lease, decided over a made-up `/proc` (HEY-546): no lock and no process, so it runs where neither is shown. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { Holder } from "./suite-slot-record.types.ts";
import { unleasedHolder } from "./unleased-holders.ts";

const HOLDER: Holder = { slot: 1, pid: 7, since: 1000, label: "suite" };
const FOUND = { slot: 1, label: "suite", heldMs: 500 };
const NOW = 1500;

/** A `/proc` whose process 7 was started with `entries`, and whose process 42 is alive. */
function procWith(...entries: string[]): string {
  const proc = temporaryDirectory("unleased-proc-");
  for (const pid of ["7", "42"]) mkdirSync(join(proc, pid));
  writeFileSync(join(proc, "7", "environ"), entries.map((entry) => `${entry}\0`).join(""));
  writeFileSync(join(proc, "42", "stat"), `42 (node) ${"0 ".repeat(20)}`);
  return proc;
}

test("a holder started inside a live budget run has a lease", () => {
  assert.deepEqual(unleasedHolder(HOLDER, NOW, procWith("A=1", "ATOMAUT_BUDGET_RUN=42:check:changed")), []);
});

test("a holder with no marker, or one of a budget run that has ended, has none", () => {
  assert.deepEqual(unleasedHolder(HOLDER, NOW, procWith("A=1")), [FOUND]);
  assert.deepEqual(unleasedHolder(HOLDER, NOW, procWith("ATOMAUT_BUDGET_RUN=43:check:changed")), [FOUND]);
});

test("a holder whose process cannot be read, or that recorded none, is unread", () => {
  const proc = procWith("A=1");
  for (const pid of [8, null]) assert.deepEqual(unleasedHolder({ ...HOLDER, pid }, NOW, proc), [{ ...FOUND, isUnread: true }]);
});

test("a holder that recorded no time has been held for no known time", () => {
  assert.deepEqual(unleasedHolder({ ...HOLDER, since: null }, NOW, procWith("A=1")), [{ ...FOUND, heldMs: null }]);
});
