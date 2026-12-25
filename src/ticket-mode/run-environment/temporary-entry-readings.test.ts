// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- reads and writes files in a test's own temporary directory
/**
 * HEY-45: the board keeps its own count of `/tmp`'s entries over time, so a check over 7 days is read from a file and a day nobody read shows as a gap.
 * @module
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readingLine, TemporaryHistory, hasStayedUnder, TMP_READINGS_FILE, TMP_READINGS_KEEP_MS, temporaryHistoryByDay } from "./temporary-entry-readings.ts";
import type { ErrorLine, SilencedRun } from "./temporary-entry-readings.types.ts";

const NOW = Date.UTC(2026, 10, 4, 10, 0, 0);
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A state directory of its own, and what its history holds. */
function stateDirectory() {
  const directory = temporaryDirectory("tmp-readings-");
  const path = join(directory, TMP_READINGS_FILE);
  return { dir: directory, path, text: () => readFileSync(path, "utf8") };
}

/**
 * The history lines for reads at each time given, a count of 1 each.
 * @param ats the times of the reads, each a line
 */
const linesOf = (...ats: number[]): string => ats.map((at) => `${readingLine(at, { count: 1 })}\n`).join("");

test("HEY-45: each read adds a reading: one line with its time and count", () => {
  const { dir, text } = stateDirectory();
  const history = new TemporaryHistory();
  history.keep(dir, NOW, { count: 233 });
  assert.equal(text(), '{"at":"2026-11-04T10:00:00.000Z","count":233}\n');
  history.keep(dir, NOW + MINUTE_MS, { count: 38 });
  assert.equal(text(), '{"at":"2026-11-04T10:00:00.000Z","count":233}\n{"at":"2026-11-04T10:01:00.000Z","count":38}\n');
});

test("HEY-45: a read that failed is a line with no number: a null count and the first line of why, cut short", () => {
  assert.equal(readingLine(NOW, { error: "EACCES: permission denied, scandir '/tmp'\n    at readdir" }), '{"at":"2026-11-04T10:00:00.000Z","count":null,"error":"EACCES: permission denied, scandir \'/tmp\'"}');
  const longLine = readingLine(NOW, { error: "x".repeat(500) });
  assert.equal((JSON.parse(longLine) as ErrorLine).error, "x".repeat(200));
});

test("HEY-45: the history keeps 8 days and no more, at the first read after a start", () => {
  const { dir, path, text } = stateDirectory();
  const nineDaysAgo = readingLine(NOW - 9 * DAY_MS, { count: 1 });
  const yesterday = readingLine(NOW - DAY_MS, { count: 2 });
  writeFileSync(path, `${nineDaysAgo}\n${yesterday}\n`);
  new TemporaryHistory().keep(dir, NOW, { count: 3 });
  assert.equal(text(), `${yesterday}\n${readingLine(NOW, { count: 3 })}\n`);
});

test("HEY-311: a full history is not rewritten at each read after the first: the next 100 reads only add their lines", () => {
  const { dir, path, text } = stateDirectory();
  const full = Array.from({ length: TMP_READINGS_KEEP_MS / MINUTE_MS }, (_, minute) => readingLine(NOW - TMP_READINGS_KEEP_MS + minute * MINUTE_MS, { count: 1 }));
  writeFileSync(path, `${full.join("\n")}\n`);
  const history = new TemporaryHistory();
  history.keep(dir, NOW, { count: 2 });
  const inode = lstatSync(path).ino;
  const lineCount = () => text().split("\n").length;
  const before = lineCount();
  for (let minute = 1; minute <= 100; minute += 1) {
    history.keep(dir, NOW + minute * MINUTE_MS, { count: 3 });
    assert.equal(lstatSync(path).ino, inode, `read ${minute} rewrote the file`);
  }
  assert.equal(lineCount(), before + 100);
});

test("HEY-311: while the board runs, the oldest line may be a day past the 8: then every line older than 8 days goes at once, and one exactly 8 days old stays", () => {
  const { dir, text } = stateDirectory();
  const history = new TemporaryHistory();
  const nineDaysOn = NOW + TMP_READINGS_KEEP_MS + DAY_MS;
  const eightDaysBeforeTheCut = nineDaysOn + 1 - TMP_READINGS_KEEP_MS;
  history.keep(dir, NOW, { count: 1 });
  history.keep(dir, eightDaysBeforeTheCut - 1, { count: 1 });
  history.keep(dir, eightDaysBeforeTheCut, { count: 1 });
  history.keep(dir, nineDaysOn, { count: 1 });
  assert.equal(text(), linesOf(NOW, eightDaysBeforeTheCut - 1, eightDaysBeforeTheCut, nineDaysOn), "a line exactly 9 days old causes no cut");
  history.keep(dir, nineDaysOn + 1, { count: 1 });
  assert.equal(text(), linesOf(eightDaysBeforeTheCut, nineDaysOn, nineDaysOn + 1));
});

test("HEY-45: a line a crash cut short costs itself and not the first read after the restart", () => {
  const { dir, path, text } = stateDirectory();
  writeFileSync(path, `${readingLine(NOW - MINUTE_MS, { count: 1 })}\n{"at":"2026-11-0`);
  new TemporaryHistory().keep(dir, NOW, { count: 2 });
  assert.equal(text(), `${readingLine(NOW - MINUTE_MS, { count: 1 })}\n${readingLine(NOW, { count: 2 })}\n`);
});

/** Runs `run` with what it writes to stderr pushed onto `said` and not printed. */
function catchingStderr(said: string[], run: SilencedRun): void {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
    run();
  } finally {
    process.stderr.write = write;
  }
}

test("HEY-45: a history that cannot be written does not throw, and is said once", () => {
  const { dir } = stateDirectory();
  const notADirectory = join(dir, "file");
  writeFileSync(notADirectory, "");
  const history = new TemporaryHistory();
  const said: string[] = [];
  catchingStderr(said, () => {
    history.keep(notADirectory, NOW, { count: 1 });
    history.keep(notADirectory, NOW + MINUTE_MS, { count: 1 });
  });
  assert.equal(said.length, 1);
  assert.match(said[0], /^ticket:serve: tmp-entry-readings\.jsonl could not be written, so the \/tmp history has a gap: /);
});

test("HEY-45: a disk that fills during the trim leaves no half-written file behind, and the history as it was", { skip: !existsSync("/dev/full") }, () => {
  const { dir, path, text } = stateDirectory();
  writeFileSync(path, `${readingLine(NOW - MINUTE_MS, { count: 1 })}\n`);
  symlinkSync("/dev/full", `${path}.tmp`);
  const said: string[] = [];
  catchingStderr(said, () => new TemporaryHistory().keep(dir, NOW, { count: 2 }));
  assert.match(said.join(""), /ENOSPC/);
  assert.throws(() => lstatSync(`${path}.tmp`), { code: "ENOENT" });
  assert.equal(text(), `${readingLine(NOW - MINUTE_MS, { count: 1 })}\n\n${readingLine(NOW, { count: 2 })}\n`);
});

const WEEK_FROM = Date.UTC(2026, 10, 1, 0, 0, 0);
/** Seven days of two readings each, the highest of them all `highest`, on the fourth day. */
const week = (highest: number): string[] => Array.from({ length: 7 }, (_, day) => [
  readingLine(WEEK_FROM + day * DAY_MS, { count: 38 }),
  readingLine(WEEK_FROM + day * DAY_MS + DAY_MS - 1, { count: day === 3 ? highest : 233 }),
]).flat();

test("HEY-45: a reader can say from 7 days of lines that /tmp stayed under 1,000 throughout", () => {
  const days = temporaryHistoryByDay(week(612), WEEK_FROM, 7);
  assert.deepEqual(days.map(({ day }) => day), ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07"]);
  assert.deepEqual(days[3], { day: "2026-11-04", readings: 2, highest: 612, failed: 0 });
  assert.equal(hasStayedUnder(days, 1_000), true);
  const under = temporaryHistoryByDay(week(999), WEEK_FROM, 7);
  const atLimit = temporaryHistoryByDay(week(1_000), WEEK_FROM, 7);
  assert.equal(hasStayedUnder(under, 1_000), true);
  assert.equal(hasStayedUnder(atLimit, 1_000), false, "a count of 1,000 is not under it");
});

test("HEY-45: a day with no line is a gap and not a count, and a day of failed reads alone is not under the limit", () => {
  const without = week(612).filter((line) => !line.includes("2026-11-05"));
  const gap = temporaryHistoryByDay(without, WEEK_FROM, 7);
  assert.deepEqual(gap[4], { day: "2026-11-05", readings: 0, highest: null, failed: 0 });
  assert.equal(hasStayedUnder(gap, 1_000), false);
  const failed = temporaryHistoryByDay([...without, readingLine(WEEK_FROM + 4 * DAY_MS, { error: "no" })], WEEK_FROM, 7);
  assert.deepEqual(failed[4], { day: "2026-11-05", readings: 0, highest: null, failed: 1 });
  assert.equal(hasStayedUnder(failed, 1_000), false);
  assert.equal(hasStayedUnder([], 1_000), false, "no days read is no answer");
});

test("HEY-45: a failed read beside counts is reported as failed and never as a count; a line that is no reading is ignored", () => {
  const lines = [readingLine(NOW, { count: 5 }), readingLine(NOW + MINUTE_MS, { error: "no" }), "", "{", '{"at":"2026-11-04T10:02:00.000Z","count":"7"}'];
  assert.deepEqual(temporaryHistoryByDay(lines, NOW, 1), [{ day: "2026-11-04", readings: 1, highest: 5, failed: 1 }]);
});
