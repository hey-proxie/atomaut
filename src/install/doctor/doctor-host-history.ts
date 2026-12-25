// @ts-check
/**
 * The doctor's "host-check history" row (HEY-37), from what `host:check` said after each update that moved the release (`host-check-history.ts`). PURE over the file's text and the clock.
 *
 * IT FAILS on a unit that carries a DIVERGED, DRIFTED or `host-install-pending` finding in two consecutive readings, which therefore lasted longer than one update, and on a move that left no entry. A failed reading is no reading:
 * the two around it are consecutive, so it never breaks a streak in the host's favour.
 *
 * A WEEK THAT CANNOT SAY THE HOST IS CLEAR PRINTS NO SUCH ROW, unless something fails it. The board's `doctor` window reads a missing row as a source it could not read, so a week with no update, or whose latest reading failed, is never
 * a pass. An "update readings" row says why it is missing; its name does not hold the other's, since the window finds a row by its name.
 *
 * A FAILING ROW SAYS WHEN ITS LATEST BREACH WAS READ (`at`), so a window that began after it does not fail on it.
 */
import { parseHistory } from "../host/host-check-history.ts";
import type { HistoryEntry, HistoryFinding } from "../host/host-check-history.types.ts";
import { counted } from "../../lib/reading-words.ts";
import type { Check } from "./rows/check-row.types.ts";
import type { Breach, SuccessfulRead } from "./doctor-host-history.types.ts";

const DAY_MS = 24 * 60 * 60_000;
const WINDOW_DAYS = 7;

/** Whether `problem` is one of the classes that must not outlast an update. PURE. */
const isNamedClass = (problem: string): boolean => problem.startsWith("DIVERGED") || problem.startsWith("DRIFTED") || problem === "host-install-pending";

/** The row over the 7 days before `now`, or why it is not there. `text` is the file at `path`, null when it cannot be read. PURE. */
export function hostHistoryRows(text: string | null, now: number, path: string): Check[] {
  if (text === null) return [unmeasured(`no reading is kept at ${path} yet`)];
  const entries = parseHistory(text).filter((entry) => entry.at <= now);
  const week = entries.filter((entry) => entry.at > now - WINDOW_DAYS * DAY_MS);
  if (week.length === 0) return [unmeasured(`no reading was kept in the last ${WINDOW_DAYS} days`)];
  const weekAndTheOneBefore = entries.slice(-(week.length + 1));
  const breaches = [...lastingFindings(week), ...gaps(weekAndTheOneBefore)];
  return [breaches.length > 0 ? failingRow(breaches) : unbreachedRow(week)];
}

/** The row for a `week` nothing fails: ok, or the warning when its latest reading failed. PURE. */
function unbreachedRow(week: readonly HistoryEntry[]): Check {
  const failed = week.filter((entry) => !entry.reading.ok).length;
  // eslint-disable-next-line unicorn/prefer-at -- the week is never empty here, and `.at` types the last entry as possibly absent
  const latestReading = week[week.length - 1].reading;
  if (!latestReading.ok) return unmeasured(`the latest reading failed (${failed} of ${week.length} in the last ${WINDOW_DAYS} days did), so nothing says the host is clear: ${latestReading.why}`);
  return { name: "host-check history", ok: true, fix: null, detail: cleanWords(week, failed) };
}

/** The row that says `why` the history row is missing. PURE. */
const unmeasured = (why: string): Check => ({ name: "update readings", ok: true, warning: true, detail: why, fix: "nothing to do: the next update that moves the release reads again. A reading that keeps failing has its cause shown by `atomaut host:check`" });

function failingRow(breaches: readonly Breach[]): Check {
  return {
    name: "host-check history", ok: false, at: Math.max(...breaches.map((breach) => breach.at)),
    detail: breaches.map((breach) => breach.words).join("; "),
    fix: "`atomaut host:check` says what a finding needs now; for a move with no entry, the update's log says why none was kept",
  };
}

/** What a clean `week` says: how many entries it has, the releases they span, and how many of its readings `failed`. PURE. */
const cleanWords = (week: readonly HistoryEntry[], failed: number): string =>
  // eslint-disable-next-line unicorn/prefer-at -- the week is never empty here, and `.at` types the last entry as possibly absent
  `${counted(week.length, "update")} read in the last ${WINDOW_DAYS} days, ${week[0].to} to ${week[week.length - 1].to}, ${counted(failed, "failed reading")}; no DIVERGED, DRIFTED or host-install-pending finding outlasted an update`;

/** A breach for each unit of `week` with a named-class finding in two consecutive successful readings: its latest such pair. PURE. */
function lastingFindings(week: readonly HistoryEntry[]): Breach[] {
  const reads = week.flatMap(({ at, reading }): SuccessfulRead[] => (reading.ok ? [{ at, findings: reading.findings }] : []));
  const latestByUnit = new Map<string, Breach>();
  const laterIndexed = reads.slice(1).entries();
  for (const [index, later] of laterIndexed) {
    const lasting = lastedInto(reads[index], later);
    for (const [unit, breach] of lasting) latestByUnit.set(unit, breach);
  }
  return latestByUnit.values().toArray();
}

/** The units whose named-class finding was in `earlier` and is still in `later`, each with its breach. PURE. */
function lastedInto(earlier: SuccessfulRead, later: SuccessfulRead): [string, Breach][] {
  const before = namedByUnit(earlier.findings);
  return namedByUnit(later.findings).entries().toArray().flatMap(([unit, problem]): [string, Breach][] => {
    const was = before.get(unit);
    return was === undefined ? [] : [[unit, { at: later.at, words: `${unit} was ${was} at ${stamp(earlier.at)} and ${problem} at ${stamp(later.at)}` }]];
  });
}

/** Each unit's named-class problems among `findings`, joined. PURE. */
function namedByUnit(findings: readonly HistoryFinding[]): Map<string, string> {
  const units = new Map<string, string>();
  const named = findings.filter((finding) => isNamedClass(finding.problem));
  for (const { unit, problem } of named) units.set(unit, units.has(unit) ? `${units.get(unit)} and ${problem}` : problem);
  return units;
}

/** A breach for each entry of `chain` after its first that does not start at the release the one before it ended at: a move in between left no entry. PURE. */
function gaps(chain: readonly HistoryEntry[]): Breach[] {
  return chain
    .slice(1)
    .map((entry, index) => ({ entry, previousTo: chain[index].to }))
    .filter(({ entry, previousTo }) => entry.from !== previousTo)
    .map(({ entry, previousTo }) => ({ at: entry.at, words: `a move from ${previousTo} to ${entry.from ?? "no release"} left no entry before the one at ${stamp(entry.at)}` }));
}

/** `at` to the minute, in UTC, with its date: a week holds the same time of day seven times. PURE. */
const stamp = (at: number): string => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")}Z`;
