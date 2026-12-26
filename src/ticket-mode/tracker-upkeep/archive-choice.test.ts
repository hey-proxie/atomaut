// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over records in memory
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CheckRecord, ChecksFile } from "../after-merge/checks.ts";
import { ARCHIVE_AFTER_DAYS, archiveWaits, isChecksDone, MAX_ARCHIVES_PER_PASS, oldEnough, shortestWait, toArchive as chooseTickets } from "./archive-choice.ts";
import type { ArchiveFacts } from "./index.types.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const closed = (key: string, days: number, openChildren = 0) => ({ key, closedAt: NOW - days * DAY, openChildren });
const canceledAfter = (key: string, days: number) => ({ ...closed(key, days), canceled: true });
const completedAfter = (key: string, days: number) => ({ ...closed(key, days), canceled: false });
const check = (key: string, n: number, state: CheckRecord["state"]): CheckRecord => ({ id: `${key}#${n}`, key, url: null, line: "a line", owner: null, runner: "agent", listedAt: 1, state });
const checksOf = (...records: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(records.map((record) => [record.id, record])) });
/** The keys `chooseTickets` picks of `closed` by `facts` at `now`. */
const toArchive = (closed: Parameters<typeof chooseTickets>[0], facts: Omit<ArchiveFacts, "waits">): string[] => chooseTickets(closed, { ...facts, waits: archiveWaits({ active: null, limit: null }) }, NOW).map(({ key }) => key);
const NO_FACTS = { openPulls: new Set<string>(), kept: new Set<string>(), checks: checksOf() };

test("A11-535: a ticket closed more than 7 days ago with nothing open is archived; one closed within the days is not", () => {
  assert.equal(ARCHIVE_AFTER_DAYS, 7);
  assert.deepEqual(toArchive([closed("A11-1", 8), closed("A11-2", 3), closed("A11-3", 6.9)], NO_FACTS), ["A11-1"]);
});

test("A11-535: an open sub-issue, an open pull request or a key the board keeps (an unsettled run, a reliability watch) keeps a ticket", () => {
  const facts = { ...NO_FACTS, openPulls: new Set(["A11-2"]), kept: new Set(["A11-3"]) };
  assert.deepEqual(toArchive([closed("A11-1", 8, 1), closed("A11-2", 8), closed("A11-3", 8), closed("A11-4", 8)], facts), ["A11-4"]);
});

test("A11-535: a ticket is archived once every After-merge check of it passed or was superseded, or it has none; an open or a failed one keeps it", () => {
  const checks = checksOf(check("A11-1", 1, "passed"), check("A11-1", 2, "superseded"), check("A11-2", 1, "passed"), check("A11-2", 2, "open"), check("A11-3", 1, "failed"));
  assert.deepEqual([isChecksDone(checks, "A11-1"), isChecksDone(checks, "A11-2"), isChecksDone(checks, "A11-3"), isChecksDone(checks, "A11-4")], [true, false, false, true]);
  assert.deepEqual(toArchive(["A11-1", "A11-2", "A11-3", "A11-4"].map((key) => closed(key, 8)), { ...NO_FACTS, checks }), ["A11-1", "A11-4"]);
});

test("A11-535: a pass archives the oldest first, and at most its limit", () => {
  const many = Array.from({ length: MAX_ARCHIVES_PER_PASS + 5 }, (_, i) => closed(`A11-${i + 1}`, 8 + i));
  const chosen = toArchive(many, NO_FACTS);
  assert.equal(chosen.length, MAX_ARCHIVES_PER_PASS);
  assert.equal(chosen[0], `A11-${MAX_ARCHIVES_PER_PASS + 5}`, "the one closed longest ago comes first");
});

test("HEY-189: the tracker is pressed above 85% of its limit: 212 of 250 is not, 213 is; with no count or no limit the waits are 7 days", () => {
  assert.equal(archiveWaits({ active: 212, limit: 250 }).pressed, false);
  assert.equal(archiveWaits({ active: 213, limit: 250 }).pressed, true);
  for (const unknown of [{ active: null, limit: 250 }, { active: 226, limit: null }, { active: null, limit: null }]) {
    assert.deepEqual(archiveWaits(unknown), { done: 7 * DAY, canceled: 7 * DAY, pressed: false });
  }
  assert.deepEqual(archiveWaits({ active: 226, limit: 250 }), { done: 2 * DAY, canceled: 1 * DAY, pressed: true });
  assert.equal(shortestWait(archiveWaits({ active: 226, limit: 250 })), DAY);
  assert.equal(shortestWait(archiveWaits({ active: 100, limit: 250 })), 7 * DAY);
});

test("HEY-189: pressed waits pick a canceled ticket at 1.1 days, not a completed one at 1.9, and a ticket with no canceled field at 2.1; oldest first", () => {
  const waits = archiveWaits({ active: 226, limit: 250 });
  const picked = oldEnough([canceledAfter("A11-1", 1.1), completedAfter("A11-2", 1.9), closed("A11-3", 2.1), canceledAfter("A11-4", 0.9), { ...canceledAfter("A11-5", 1.5), openChildren: 1 }], NOW, waits);
  assert.deepEqual(picked.map(({ key }) => key), ["A11-3", "A11-1"]);
});

const PRESSED = archiveWaits({ active: 226, limit: 250 });
const hoursAgo = (key: string, hours: number, openRelated?: number) => ({ ...completedAfter(key, hours / 24), openRelated });

test("HEY-293: while pressed, a ticket done 2 hours ago with no open related ticket is picked; one closed 30 minutes ago, one with an open related ticket and one the tracker cannot say for wait", () => {
  const picked = oldEnough([hoursAgo("A11-1", 2, 0), hoursAgo("A11-2", 0.5, 0), hoursAgo("A11-3", 2, 1), hoursAgo("A11-4", 2)], NOW, PRESSED);
  assert.deepEqual(picked.map(({ key }) => key), ["A11-1"]);
});

test("HEY-293: an open related ticket only delays: after 2 days a done ticket is picked, as one the tracker cannot say for is", () => {
  const picked = oldEnough([hoursAgo("A11-1", 49, 3), hoursAgo("A11-2", 49)], NOW, PRESSED);
  assert.deepEqual(picked.map(({ key }) => key), ["A11-1", "A11-2"]);
});

test("HEY-293: an unpressed tracker waits 7 days whatever is related, and an open sub-issue keeps a ticket that has none", () => {
  assert.deepEqual(oldEnough([hoursAgo("A11-1", 48, 0)], NOW, archiveWaits({ active: 100, limit: 250 })), []);
  assert.deepEqual(oldEnough([{ ...hoursAgo("A11-2", 2, 0), openChildren: 1 }], NOW, PRESSED), []);
});
