/** HEY-506: the figures of the suite slots, read from a made-up `/proc` and a private slot folder */
import assert from "node:assert/strict";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { lockFileOf } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import { idleEndLine, slotSamples, suitesHeld } from "./figures.ts";
import { readSlots } from "./reads.ts";

const scratch = temporaryDirectoryForFile("slot-figures-");
const made = { count: 0 };

/** A `stat` of a process `pid` whose own and ended-children CPU ticks are `ticks`, and that started at `start`. */
const statOf = (pid: number, ticks: readonly number[], start = 100): string => `${pid} (a b) S 1 1 1 0 -1 0 0 0 0 0 ${ticks.join(" ")} 20 0 1 0 ${start} 0 0\n`;

function machine() {
  made.count += 1;
  const slotDirectory = join(scratch, `slots-${made.count}`);
  const procDirectory = join(scratch, `proc-${made.count}`);
  mkdirSync(slotDirectory);
  mkdirSync(procDirectory);
  const locks: string[] = [];
  const process_ = (pid: number, ticks: readonly number[], children: number[] = []) => {
    mkdirSync(join(procDirectory, String(pid), "task", String(pid)), { recursive: true });
    writeFileSync(join(procDirectory, String(pid), "stat"), statOf(pid, ticks));
    writeFileSync(join(procDirectory, String(pid), "task", String(pid), "children"), children.join(" "));
  };
  const lock = (slot: number, pid: number, since: number) => {
    writeFileSync(lockFileOf(slotDirectory, slot), `${pid}\t${since}\tticket HEY-505 · break-check\n`);
    locks.push(`${locks.length + 1}: FLOCK  ADVISORY  WRITE ${pid} 00:2b:${statSync(lockFileOf(slotDirectory, slot)).ino} 0 EOF`);
    writeFileSync(join(procDirectory, "locks"), `${locks.join("\n")}\n`);
  };
  const unlockAll = () => writeFileSync(join(procDirectory, "locks"), "");
  return { slotDirectory, procDirectory, process_, lock, unlockAll };
}

const figures = (samples: readonly Sample[]): string[] => samples.map(({ labels, value }) => `${labels.__name__}${labels.slot === undefined ? "" : `{${labels.slot}}`} ${value}`);

test("with every slot free, each slot reads 0", async () => {
  const { slotDirectory, procDirectory } = machine();
  for (const slot of [0, 1]) writeFileSync(lockFileOf(slotDirectory, slot), "");
  const reading = await readSlots(slotDirectory, 2, procDirectory);
  assert.deepEqual(figures(slotSamples("host", reading, { at: 1000, last: undefined })), [
    "atomaut_suite_slots_total 2", "atomaut_suite_slots_held 0", "atomaut_suite_slot_waits 0",
    "atomaut_suite_slot_held_seconds{0} 0", "atomaut_suite_slot_holder_cores{0} 0", "atomaut_suite_slot_held_seconds{1} 0", "atomaut_suite_slot_holder_cores{1} 0",
  ]);
});

test("a held slot reads how long, and the cores its whole tree used since the last look; a holder gone between two looks reads 0", async () => {
  const host = machine();
  host.process_(10, [100, 0, 0, 0], [11]);
  host.process_(11, [50, 50, 0, 0]);
  host.lock(0, 10, 1000);
  const first = await readSlots(host.slotDirectory, 1, host.procDirectory);
  assert.deepEqual(figures(slotSamples("host", first, { at: 61_000, last: undefined })).slice(3), ["atomaut_suite_slot_held_seconds{0} 60"]);
  host.process_(10, [200, 100, 300, 0], [11]);
  host.process_(11, [2000, 1500, 0, 0]);
  const second = await readSlots(host.slotDirectory, 1, host.procDirectory);
  const last = { at: 61_000, holders: first.holders };
  assert.deepEqual(figures(slotSamples("host", second, { at: 121_000, last })).slice(3), ["atomaut_suite_slot_held_seconds{0} 120", "atomaut_suite_slot_holder_cores{0} 0.65"]);
  host.unlockAll();
  const third = await readSlots(host.slotDirectory, 1, host.procDirectory);
  assert.deepEqual(figures(slotSamples("host", third, { at: 181_000, last: { at: 121_000, holders: second.holders } })).slice(1), ["atomaut_suite_slots_held 0", "atomaut_suite_slot_waits 0", "atomaut_suite_slot_held_seconds{0} 0", "atomaut_suite_slot_holder_cores{0} 0"]);
});

test("only a waiter whose process is still there is counted", async () => {
  const host = machine();
  host.process_(20, [0, 0, 0, 0]);
  writeFileSync(join(host.slotDirectory, "waiting-20"), "5\t100\tticket HEY-503 · check:changed\n");
  writeFileSync(join(host.slotDirectory, "waiting-21"), "5\t100\tgone\n");
  const { waits } = await readSlots(host.slotDirectory, 2, host.procDirectory);
  assert.equal(waits, 1);
});

test("the line for a run ended idle says the slot, how long it held it and whose it was, at error level", () => {
  assert.equal(idleEndLine(["2026-12-27T20:30:00.000Z", "850946", "192000", "1", "ticket HEY-505 · break-check"]),
    "suite-slots: a run held suite slot 1 idle and was ended after 3m12s in it: ticket HEY-505 · break-check level=error");
});

test("a slot with no lock file has no series, and the total is how many suites the cores hold at their least", async () => {
  const { slotDirectory, procDirectory } = machine();
  const total = suitesHeld({ cores: 16, totalBytes: 64 * 1024 ** 3 });
  assert.equal(total, 4);
  const reading = await readSlots(slotDirectory, total, procDirectory);
  assert.deepEqual(figures(slotSamples("host", reading, { at: 1000, last: undefined })), ["atomaut_suite_slots_total 4", "atomaut_suite_slots_held 0", "atomaut_suite_slot_waits 0"]);
});
