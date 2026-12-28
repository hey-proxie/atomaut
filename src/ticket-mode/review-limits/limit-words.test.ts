/** HEY-397: the pace of Codex's limits, and the words `check_in`, `board_status` and `doctor` say of them. */
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readCodexHistory } from "./codex-limits.ts";
import type { CodexLimits, LimitReading } from "./codex-limits.types.ts";
import { paceOf, spentWindows, WINDOW_KEYS, WINDOW_NAMES, windowCounts } from "./limit-rules.ts";
import { claudeSaid, limitsSaid } from "./limit-words.ts";
import type { ReviewLimits, SentCase, SessionFile, StatedCase } from "./limit-words.types.ts";
import { keptForAMinute, readReviewLimits } from "./review-limits.ts";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2026-12-25T07:00:00Z");
const FIVE_HOUR_RESET = Date.parse("2026-12-25T09:44:00Z");
const WEEK_RESET = Date.parse("2026-12-26T22:02:00Z");

const reading = (hoursAgo: number, week: number, fiveHour = 22): LimitReading => ({
  at: NOW - hoursAgo * HOUR, fiveHour: { usedPercent: fiveHour, resetsAt: FIVE_HOUR_RESET }, week: { usedPercent: week, resetsAt: WEEK_RESET },
});

const read = (hoursAgo: number, week: number, fiveHour?: number): CodexLimits => ({ kind: "read", ...reading(hoursAgo, week, fiveHour) });

const report = (limits: CodexLimits, over: Partial<ReviewLimits> = {}): ReviewLimits => ({ limits, pace: { fiveHour: "lasts", week: "lasts" }, fallback: false, ...over });

const said = (limits: CodexLimits, over: Partial<ReviewLimits> = {}, at = NOW) => limitsSaid(report(limits, over), at);

const FIGURES = "22% of the 5-hour limit used (resets 09:44Z), 83% of the weekly limit used (resets 26 Dec 22:02Z)";

test("both figures and both resets, and how long ago they were read", () => {
  assert.deepEqual(said(read(1 / 30, 83)), { line: `Codex: ${FIGURES}, read 2 min ago`, state: "read" });
});

test("a pace that runs out before the reset says when, and what follows by the setting", () => {
  const short = { fiveHour: "lasts", week: Date.parse("2026-12-26T00:10:00Z") } as const;
  assert.deepEqual(said(read(0, 83), { pace: short }), { line: `Codex: ${FIGURES}, read 0 min ago; at this pace the weekly limit runs out about 26 Dec 00:10Z, before it resets: no review starts until the reset`, state: "short" });
  assert.match(said(read(0, 83), { pace: short, fallback: true }).line, /before it resets: reviews go on with Claude Code$/);
});

test("a pace that is not known is said for the window it is not known of", () => {
  assert.match(said(read(0, 83), { pace: { fiveHour: "unknown", week: "lasts" } }).line, /; the pace of the 5-hour limit is not known$/);
  assert.match(said(read(0, 83), { pace: { fiveHour: "unknown", week: "unknown" } }).line, /; the pace of the 5-hour and weekly limits is not known$/);
});

test("a spent limit says until when, with both figures, however old the reading is", () => {
  assert.deepEqual(said(read(5, 98)), {
    line: "Codex: the weekly limit is spent until 26 Dec 22:02Z: no review starts until the reset. Read 5 h 0 min ago: 22% of the 5-hour limit used (resets 09:44Z), 98% of the weekly limit used (resets 26 Dec 22:02Z)", state: "short",
  });
  assert.match(said(read(0, 99, 98), { fallback: true }).line, /^Codex: the 5-hour and weekly limits are spent until 26 Dec 22:02Z: reviews go on with Claude Code\./);
});

test("an old, missing or unreadable reading says it is not known, never that all is well", () => {
  assert.deepEqual(said(read(5, 83)), { line: `Codex limits: not known now. Last read 5 h 0 min ago: ${FIGURES}`, state: "unknown" });
  assert.deepEqual(said({ kind: "missing" }), { line: "Codex limits: not known: no session has been read yet", state: "unknown" });
  assert.deepEqual(said({ kind: "unreadable", why: "EACCES: permission denied\nstack" }), { line: "Codex limits: not known: EACCES: permission denied", state: "unknown" });
});

test("a window whose reset has passed is said as reset, with no figure for what followed", () => {
  assert.match(said(read(1, 83), {}, FIVE_HOUR_RESET + 1000).line, /the 5-hour limit reset at 09:44Z, with no use read since, 83% of the weekly limit used/);
});

const pace = (latest: LimitReading, history: readonly LimitReading[]) => paceOf(latest, "week", { history, now: NOW });

test("the pace runs from the earliest reading of the same window in the last 12 hours", () => {
  const latest = reading(0, 83);
  assert.equal(pace(latest, [reading(9, 74), reading(4, 79), latest]), NOW + 17 * HOUR, "9 points in 9 hours, 17 points left");
  assert.equal(pace(latest, [reading(13, 10), reading(9, 74)]), NOW + 17 * HOUR, "a reading more than 12 hours old is left out");
  const lastWeek = { ...reading(10, 10), week: { usedPercent: 10, resetsAt: WEEK_RESET - 7 * 24 * HOUR } };
  assert.equal(pace(latest, [lastWeek, reading(9, 74)]), NOW + 17 * HOUR, "a reading of another window is left out");
  const wobbled = { ...reading(9, 74), week: { usedPercent: 74, resetsAt: WEEK_RESET + 2000 } };
  assert.equal(pace(latest, [wobbled]), NOW + 17 * HOUR, "a reset recorded 2 s off is the same window");
  assert.equal(pace(reading(2, 90), [reading(3, 70)]), NOW, "a pace that would already have run it out says now, never a time gone by");
});

test("the pace lasts when it does not reach 100% before the reset, and is not known from under an hour of readings", () => {
  assert.equal(pace(reading(0, 30), [reading(10, 29)]), "lasts");
  assert.equal(pace(reading(0, 83), [reading(10, 83)]), "lasts", "no use since");
  assert.equal(pace(reading(0, 83), [reading(0.5, 80)]), "unknown");
  assert.equal(pace(reading(0, 83), []), "unknown");
  assert.equal(paceOf(reading(0, 83), "week", { history: [], now: WEEK_RESET + 1 }), "lasts", "the window has reset");
});

const record = (at: number, week: number): string => `${JSON.stringify({ timestamp: new Date(at).toISOString(), payload: { rate_limits: { primary: { used_percent: 22, resets_at: FIVE_HOUR_RESET / 1000 }, secondary: { used_percent: week, resets_at: WEEK_RESET / 1000 } } } })}\n`;

/** A Codex home whose one day folder holds each of `files` by name, last written at its own time. */
function codexHome(files: Readonly<Record<string, SessionFile>>): string {
  const home = temporaryDirectory("codex-home-");
  const day = join(home, "sessions", "2026", "12", "25");
  mkdirSync(day, { recursive: true });
  for (const [name, { writtenAt, text }] of Object.entries(files)) {
    writeFileSync(join(day, `${name}.jsonl`), text);
    utimesSync(join(day, `${name}.jsonl`), new Date(writtenAt), new Date(writtenAt));
  }
  return home;
}

test("the history holds every record since the time asked for, and a file written before both it and the newest record is not read", async () => {
  const home = codexHome({
    new: { writtenAt: NOW, text: record(NOW - 9 * HOUR, 74) + record(NOW, 83) },
    stale: { writtenAt: NOW - 20 * HOUR, text: record(NOW - HOUR, 99) },
  });
  const { limits, history } = await readCodexHistory(join(home, "sessions"), NOW - 12 * HOUR);
  assert.equal(limits.kind === "read" && limits.week.usedPercent, 83, "the stale file, whose record claims to be newer than its last write allows, was not read");
  assert.deepEqual(history.map(({ week }) => week.usedPercent).toSorted((left, right) => left - right), [74, 83]);
});

test("the report reads the home's sessions and works out each window's pace", async () => {
  const home = codexHome({ a: { writtenAt: NOW - 9 * HOUR, text: record(NOW - 9 * HOUR, 74) }, b: { writtenAt: NOW, text: record(NOW, 83) } });
  const said = await readReviewLimits({ CODEX_HOME: home }, { fallback: true, now: NOW });
  assert.deepEqual(said.pace, { fiveHour: "lasts", week: NOW + 17 * HOUR });
  assert.equal(said.fallback, true);
  assert.equal(said.limits.kind, "read");
  const empty = await readReviewLimits({ CODEX_HOME: temporaryDirectory("codex-empty-") }, { fallback: false, now: NOW });
  assert.deepEqual(empty.limits, { kind: "missing" });
});

test("the board's read keeps its answer for a minute", async () => {
  let reads = 0;
  let now = 0;
  const kept = keptForAMinute(async () => ++reads, () => now);
  assert.equal(await kept(), 1);
  now = 59_999;
  assert.equal(await kept(), 1);
  now = 60_000;
  assert.equal(await kept(), 2);
});

test("HEY-497: a window is sent exactly when the line states its use as current", () => {
  const cases = [
    { name: "fresh", limits: reading(0, 83), at: NOW },
    { name: "3 hours old", limits: reading(3, 83), at: NOW },
    { name: "a moment more", limits: reading(3, 83), at: NOW + 1 },
    { name: "spent and old", limits: reading(5, 98), at: NOW },
    { name: "one window's reset passed", limits: reading(0, 83), at: FIVE_HOUR_RESET },
  ];
  for (const given of cases) assertSentAsStated(given);
  assert.deepEqual(cases.map(({ limits, at }) => [windowCounts(limits, "fiveHour", at), windowCounts(limits, "week", at)]), [[true, true], [true, true], [false, false], [false, true], [false, true]]);
});

/** Each window of `limits` is sent `at` exactly when the line states it as current, in the case `name`: a spent line states an old reading's other window too, as read then. */
function assertSentAsStated({ name, limits, at }: SentCase): void {
  const { line } = said({ kind: "read", ...limits }, {}, at);
  for (const key of WINDOW_KEYS) assert.equal(windowCounts(limits, key, at), isStatedAsCurrent(line, { limits, key, at }), `${name}: ${key}: ${line}`);
}

function isStatedAsCurrent(line: string, { limits, key, at }: StatedCase): boolean {
  if (!line.includes(`% of the ${WINDOW_NAMES[key]} limit used`) || line.startsWith("Codex limits: not known now")) return false;
  return !line.includes("spent until") || limits[key].usedPercent > 97 || at - limits.at <= 3 * HOUR;
}

test("HEY-497: a window is neither spent nor sent at the moment it resets", () => {
  const spent = reading(0, 99, 99);
  assert.deepEqual(spentWindows({ kind: "read", ...spent }, FIVE_HOUR_RESET).map(({ name }) => name), ["weekly"]);
  assert.equal(windowCounts(spent, "fiveHour", FIVE_HOUR_RESET), false);
});

const windowRead = (resetsAt: number) => (hoursAgo: number, used: number) => ({ usedPercent: used, resetsAt, at: NOW - hoursAgo * HOUR });
const claude = windowRead(FIVE_HOUR_RESET);
const weekly = windowRead(WEEK_RESET);

test("HEY-497: Claude's line says the figures in Codex's words", () => {
  assert.equal(claudeSaid({ fiveHour: claude(0, 22), week: weekly(0, 83) }, NOW), `Claude: ${FIGURES}, read 0 min ago`);
  assert.equal(claudeSaid({ week: weekly(5, 83) }, NOW), "Claude limits: not known now. Last read 5 h 0 min ago: 83% of the weekly limit used (resets 26 Dec 22:02Z)");
  assert.equal(claudeSaid({ fiveHour: claude(5, 98) }, NOW), "Claude: the 5-hour limit is spent until 09:44Z. Read 5 h 0 min ago: 98% of the 5-hour limit used (resets 09:44Z)");
});

test("HEY-497: windows read at different times each say their own age", () => {
  assert.equal(claudeSaid({ fiveHour: claude(0, 22), week: weekly(5, 83) }, NOW), [
    "Claude: 22% of the 5-hour limit used (resets 09:44Z), read 0 min ago",
    "Claude limits: not known now. Last read 5 h 0 min ago: 83% of the weekly limit used (resets 26 Dec 22:02Z)",
  ].join("\n"));
});
