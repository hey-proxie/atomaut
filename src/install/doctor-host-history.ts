// @ts-check
/**
 * The doctor's "host-check history" row (HEY-37), from what `host:check` said after each update that moved the release (`host-check-history.ts`). PURE over the file's text and the clock.
 *
 * IT FAILS on a unit that carries a DIVERGED, DRIFTED or `host-install-pending` finding in two consecutive readings, which therefore lasted longer than one update, and on a move that left no entry. A failed reading is no reading:
 * the two around it are consecutive, so it never breaks a streak in the host's favour.
 *
 * A WEEK WITH NOTHING TO JUDGE PRINTS NO SUCH ROW. The board's `doctor` window reads a missing row as a source it could not read, so a week with no update, or with only failed readings, is never a pass. An "update readings" row
 * says why it is missing; its name does not hold the other's, since the window finds a row by its name.
 *
 * A FAILING ROW SAYS WHEN ITS LATEST BREACH WAS READ (`at`), so a window that began after it does not fail on it.
 */
import { parseHistory, type HistoryEntry, type HistoryFinding } from "./host-check-history.ts";
import type { Check } from "./doctor.ts";

const DAY_MS = 24 * 60 * 60_000;
const WINDOW_DAYS = 7;

/** Something that fails the row: when it was read, and what the row says of it. */
type Breach = Readonly<{ at: number; words: string }>;

/** An entry whose reading succeeded, with its findings. */
type Read = Readonly<{ at: number; findings: readonly HistoryFinding[] }>;

/** Whether `problem` is one of the classes that must not outlast an update. PURE. */
const isNamedClass = (problem: string): boolean => problem.startsWith("DIVERGED") || problem.startsWith("DRIFTED") || problem === "host-install-pending";

/** The row over the 7 days before `now`, or why it is not there. `text` is the file at `path`, null when it cannot be read. PURE. */
export function hostHistoryRows(text: string | null, now: number, path: string): Check[] {
  if (text === null) return [unmeasured(`no reading is kept at ${path} yet`)];
  const week = parseHistory(text).filter((entry) => entry.at > now - WINDOW_DAYS * DAY_MS && entry.at <= now);
  if (week.length === 0) return [unmeasured(`no update moved the release in the last ${WINDOW_DAYS} days, so nothing was read`)];
  const breaches = [...lastingFindings(week), ...gaps(week)];
  if (breaches.length > 0) return [failingRow(breaches)];
  const failed = week.filter((entry) => !entry.reading.ok).length;
  if (failed === week.length) return [unmeasured(`every one of the ${counted(failed, "reading")} of the last ${WINDOW_DAYS} days failed, the latest with: ${latestWhy(week)}`)];
  return [{ name: "host-check history", ok: true, fix: null, detail: cleanWords(week, failed) }];
}

/** The row that says `why` the history row is missing. PURE. */
const unmeasured = (why: string): Check => ({ name: "update readings", ok: true, warning: true, detail: why, fix: "nothing to do: they are read again after the next update that moves the release" });

function failingRow(breaches: readonly Breach[]): Check {
  return {
    name: "host-check history", ok: false, at: Math.max(...breaches.map((breach) => breach.at)),
    detail: breaches.map((breach) => breach.words).join("; "),
    fix: "`agent-org host:check` says what a finding needs now; for a move with no entry, the update's log says why none was kept",
  };
}

const latestWhy = (week: readonly HistoryEntry[]): string => week.flatMap(({ reading }) => (reading.ok ? [] : [reading.why])).at(-1) ?? "";

/** What a clean week says: how many entries, the releases they span, and how many readings failed. PURE. */
const cleanWords = (week: readonly HistoryEntry[], failed: number): string =>
  `${counted(week.length, "update")} read in the last ${WINDOW_DAYS} days, ${week[0].to} to ${week[week.length - 1].to}, ${counted(failed, "failed reading")}; no DIVERGED, DRIFTED or host-install-pending finding outlasted an update`;

/** A breach for each unit with a named-class finding in two consecutive successful readings: its latest such pair. PURE. */
function lastingFindings(week: readonly HistoryEntry[]): Breach[] {
  const reads = week.flatMap(({ at, reading }): Read[] => (reading.ok ? [{ at, findings: reading.findings }] : []));
  const latest = new Map<string, Breach>();
  reads.slice(1).forEach((later, index) => {
    for (const [unit, breach] of lastedInto(reads[index], later)) latest.set(unit, breach);
  });
  return [...latest.values()];
}

/** The units whose named-class finding was in `earlier` and is still in `later`, each with its breach. PURE. */
function lastedInto(earlier: Read, later: Read): [string, Breach][] {
  const before = namedByUnit(earlier.findings);
  return [...namedByUnit(later.findings)].flatMap(([unit, problem]): [string, Breach][] => {
    const was = before.get(unit);
    return was === undefined ? [] : [[unit, { at: later.at, words: `${unit} was ${was} at ${stamp(earlier.at)} and ${problem} at ${stamp(later.at)}` }]];
  });
}

/** Each unit's named-class problems, joined. PURE. */
function namedByUnit(findings: readonly HistoryFinding[]): Map<string, string> {
  const units = new Map<string, string>();
  for (const { unit, problem } of findings.filter((finding) => isNamedClass(finding.problem))) units.set(unit, units.has(unit) ? `${units.get(unit)} and ${problem}` : problem);
  return units;
}

/** A breach for each entry that does not start at the release the one before it ended at: a move in between left no entry. PURE. */
function gaps(week: readonly HistoryEntry[]): Breach[] {
  return week.slice(1).flatMap((entry, index) => {
    const { to } = week[index];
    return entry.from === to ? [] : [{ at: entry.at, words: `a move from ${to} to ${entry.from ?? "no release"} left no entry before the one at ${stamp(entry.at)}` }];
  });
}

/** `at` to the minute, in UTC, with its date: a week holds the same time of day seven times. PURE. */
const stamp = (at: number): string => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")}Z`;

/** `count` of `one`, in the plural unless it is one. PURE. */
const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;
