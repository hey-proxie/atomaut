/** `atomaut budget` reads who holds a slot with no lease from real holders, in a slot folder of this file's own (HEY-546). */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { holdersIn } from "../../suite-slots/suite-slot-record.ts";
import { lockFileOf } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { unleasedHoldersIn } from "../../suite-slots/unleased-holders.ts";
import { liveDependencies } from "../../ticket-mode/jobserver/live-dependencies.ts";
import { environment, freshIn, killAll, until } from "../slot-ceiling/slot-ceiling.test.support.ts";

const SUITE_SLOTS = fileURLToPath(new URL("../../suite-slots/suite-slots.ts", import.meta.url));
/** A pid above any the kernel gives. */
const NO_PROCESS = 999_999_999;
const SKIP = { skip: process.platform === "linux" ? false : "`/proc` is Linux's" };

const scratch = temporaryDirectoryForFile("unleased-holders-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** Hold the next free slot of `directory` with a run labelled `label`, started with the budget run marker `marker`, or none. */
async function hold(directory: string, label: string, marker?: string): Promise<void> {
  const environment_ = { ...environment(directory), ATOMAUT_BUDGET_RUN: marker, ATOMAUT_BUDGET_JOBS: undefined };
  started.push(spawn(process.execPath, [SUITE_SLOTS, "run", `--label=${label}`, "--", "sleep", "60"], { env: environment_, stdio: "ignore" }));
  await until(`${label} to hold a slot`, () => holdersIn(directory).some((holder) => holder.label.endsWith(label)));
}

const namedIn = (directory: string): unknown[] => unleasedHoldersIn(directory, Date.now()).map(({ label, heldMs, isUnread }) => ({ label, isHeld: heldMs !== null && heldMs >= 0, isUnread }));

const unleased = (label: string): object => ({ label: `ticket HEY-TEST · ${label}`, isHeld: true, isUnread: undefined });

test("a holder with no lease is named, and one inside a live budget run is not", SKIP, async () => {
  const directory = fresh("slots");
  await hold(directory, "plain");
  await hold(directory, "leased", `${process.pid}:check:changed`);
  assert.deepEqual(namedIn(directory), [unleased("plain")]);
  const live = liveDependencies(environment(directory));
  assert.ok(hasFeatures(live, "unleasedHolders"));
  assert.deepEqual(live.unleasedHolders().map((holder) => holder.label), ["ticket HEY-TEST · plain"]);
});

test("a holder whose budget run has ended has no lease", SKIP, async () => {
  const directory = fresh("slots");
  await hold(directory, "outlived", `${NO_PROCESS}:check:changed`);
  assert.deepEqual(namedIn(directory), [unleased("outlived")]);
});

test("a holder whose process cannot be read is said to be unread, not to have no lease", SKIP, async () => {
  const directory = fresh("slots");
  await hold(directory, "hidden", `${process.pid}:check:changed`);
  writeFileSync(lockFileOf(directory, 0), `${NO_PROCESS}\t${Date.now()}\thidden\n`);
  assert.deepEqual(namedIn(directory), [{ label: "hidden", isHeld: true, isUnread: true }]);
});
