/** module: the `file` wait item, and the day's two file figures and their doctor rows (HEY-595). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { waitDayRows } from "../../install/doctor/doctor-wait-days.ts";
import { loadWaitDays } from "../wait-days/file.ts";
import { recordFileWaits } from "../wait-days/file-waits.ts";
import { emptyWaitDays, recordDay, type WaitDays } from "../wait-days/record.ts";
import { parseWaits } from "../wait-on/wait-parse.ts";
import { readWait } from "../wait-on/wait-read.ts";
import type { WaitSeams } from "../wait-on/wait-read.types.ts";
import { waitKey, waitLabel } from "../wait-on/wait-types.ts";
import { lineOf } from "../wait-on/wait-verdict.ts";
import { FILE, idle, queueOf, waitingOn } from "./release-fixture.test.support.ts";
import type { Stamp } from "./release-fixture.test.support.types.ts";

const NOW = Date.parse("2026-12-29T10:00:00Z");
const MINUTE = 60_000;

test("HEY-595: a file wait is parsed, read from the queue and worded", async () => {
  const waits = parseWaits([{ file: FILE }]);
  assert.deepEqual(waits, [{ kind: "file", path: FILE }]);
  assert.equal(typeof parseWaits([{ file: "session.ts" }]), "string", "no repository is refused");
  const [wait] = waits as Exclude<typeof waits, string>;
  assert.equal(waitKey(wait), `file:${FILE}`);
  assert.equal(waitLabel(wait), `file ${FILE}`);
  let holder: string | null = "A11-2 #290";
  const seams = { fileHolder: () => holder } as unknown as WaitSeams;
  const held = await readWait(wait, seams);
  assert.equal(held.status, "pending");
  assert.equal(lineOf(held), `the file ${FILE} is with A11-2 #290`);
  holder = null;
  const back = await readWait(wait, seams);
  assert.equal(back.status, "finished");
  assert.equal(lineOf(back), `the file ${FILE} is yours again`);
});

/** A queue whose holder is idle on a pull request wait, read with `unmerged`, nothing unless given: it keeps the file although nothing is left to merge. */
const stuck = (unmerged: string[] = []) => {
  const queue = queueOf(idle(waitingOn([{ kind: "pullRequest", url: "https://github.com/o/r/pull/1", until: "merged" }])));
  const [holder, waiting] = queue.entries;
  const { at, idleSince } = holder.working as Stamp;
  return { ...queue, entries: [{ ...holder, fileRelease: { at, idleSince, readAt: 0, pulls: "", unmerged } }, waiting] };
};

const passAt = (record: WaitDays, queue: ReturnType<typeof stuck>, at: number): WaitDays => recordFileWaits(recordDay(record, [], at), queue, at);
const BROKEN = JSON.stringify({ since: "2026-12-29", days: { "2026-12-29": { waits: {}, files: { overrides: [] } } } });
const rowOf = (record: WaitDays) => waitDayRows({ kind: "read", record }, NOW).find(({ name }) => name === "file waits 2026-12-29");

const rowAfter = (queue: ReturnType<typeof stuck>, minutes: readonly number[]) => rowOf(passes(queue, minutes));
/** The record after a pass at each of `minutes` over `queue`. */
function passes(queue: ReturnType<typeof stuck>, minutes: readonly number[]): WaitDays {
  let record = emptyWaitDays(NOW);
  for (const minute of minutes) record = passAt(record, queue, NOW + minute * MINUTE);
  return record;
}

test("HEY-595: minutes waited for a file with nothing left to merge are counted once each, and warn at 30", () => {
  const record = passes(stuck(), Array.from({ length: 31 }, (_, minute) => minute).flatMap((minute) => [minute, minute + 0.5]));
  assert.match(rowOf(record)?.detail ?? "", /^0 overlaps passed by start_anyway; 31 minutes waited/);
  assert.equal(rowOf(record)?.warning, true);
  const short = rowAfter(stuck(), [0, 1, 2]);
  assert.match(short?.detail ?? "", /3 minutes waited/);
  assert.equal(short?.warning, undefined);
});

test("HEY-595: a gap longer than two minutes counts as one minute, and an unmerged file counts none", () => {
  assert.match(rowAfter(stuck(), [0, 40])?.detail ?? "", /2 minutes waited/);
  assert.match(rowAfter(stuck([FILE]), [0, 1])?.detail ?? "", /0 minutes waited/);
});

test("HEY-595: an overlap passed by start_anyway is named once in its day's row, which warns, and the record reads back", () => {
  const queue = stuck([FILE]);
  const passed = { ...queue, entries: [queue.entries[0], { ...queue.entries[1], phase: "running" as const, overlapOverride: { holder: "A11-1", pull: null, path: "src/own-nvda/session.ts", at: NOW } }] };
  const record = passes(passed, [0, 1]);
  assert.equal(rowOf(record)?.detail, "1 overlaps passed by start_anyway: A11-2 past A11-1 (src/own-nvda/session.ts); 0 minutes waited for a file whose holder had nothing left to merge");
  assert.equal(rowOf(record)?.warning, true);
  const read = () => JSON.stringify(record);
  assert.deepEqual(loadWaitDays("x", read), record);
  assert.throws(() => loadWaitDays("x", () => BROKEN));
});
