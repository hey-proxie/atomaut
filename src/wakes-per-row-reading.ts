/**
 * Split out of `src/wakes-per-row.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: DEFINITIONS, LEDGER_LEAD_MS, LEDGER_SKEW_MS, MIDPOINT_DIVISOR, MS_PER_DAY, PARTIAL_SHARE, PullRequest, RowRef, STALE_WHEN_PR_OPEN, TrackerRef, UnreadClaims, WAKE_WRAPPER, closingReferences, compareReadings, countCodexRollouts, isWake, laterMerge, mean, median, mergedRows, mergedTrackerRows, parseArgs, rememberUnread, rolloutsOfDay, rowName, rowRef, rowsClosedBy, rowsClosedInTrackers, tally. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readdirSync } from "node:fs";
import { join } from "node:path";

export const DEFINITIONS = [
  "WAKE: a delivery that starts a model turn in a session -- a transcript `user` record wrapped in `<pasted_content`. /compact, /clear, local-command echoes, the continuation summary and tool results are not wakes.",
  "SOURCE: the transcript. The wake ledger only labels a wake with its cause; a line seen in both is one wake.",
  "WHICH SESSIONS: Claude sessions. Codex reviewer rollouts carry no org session name and are their own line.",
  "ATTRIBUTION: worker-<n> by claim, until its instance ended (a wake after the merge still counts for the row, and is counted as after-merge); reviewer-<n> inside its pull request's open-to-merge window.",
  "REMAINDER: every wake delivered in the window that belongs to no merged row, with its session and reason. The standing leads are probably a large share, and silence about them would flatter the number.",
  "UNMEASURED: a row whose claimant's transcript is unreadable or absent. Never counted as zero wakes, and left out of the mean and median.",
  "STALE AT TYPING: a `blocker-cleared` or `claim-stalled` wake typed after a pull request closing the row had already opened.",
  "NO MEASURABLE CHANGE: a before/after difference inside the day-to-day spread of the before window (max - min of the daily means).",
];

/** A wake is a transcript user record whose text starts with this (leading whitespace is part of the real shape). */
const WAKE_WRAPPER = /^\s*<pasted_content/;

/** The ledger stamps a wake when `wake` TYPES it; the transcript stamps it when the harness DELIVERS it (34s later after a `/compact` in the measured case). */
export const LEDGER_LEAD_MS = 10 * 60 * 1000;

export const LEDGER_SKEW_MS = 2000;

/** Causes whose text says "pick this row up" or "you are idle with no wait": both are false once a pull request for the row is open. */
export const STALE_WHEN_PR_OPEN = new Set(["blocker-cleared", "claim-stalled"]);

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

const MIDPOINT_DIVISOR = 2;

/** a reading with more than this share of its merged rows UNMEASURED prints PARTIAL beside the mean */
export const PARTIAL_SHARE = 0.1;

export type PullRequest = { repo: string, number: number, createdAt: string, mergedAt: string, body: string };

/** a declared tracker (#4080): the key is `""` for the project's own, `agent-org` for the second */
export type TrackerRef = { key: string, repo: string };

/**
 * a row of the project's own tracker is its bare number (every record written so far); a row of a keyed tracker is `key#n`
 */
export type RowRef = number | string;

/**
 * The rows a pull request body closes. `Closes: none -- ...` closes nothing, and a reference to another repository's issue is not a row.
 * @param body the string
 * @param rowRepo the repository rows live in (the project's own tracker): a bare `#n` is one of ITS rows
 * @returns
 */
export function rowsClosedBy(body: string, rowRepo: string): number[] {
  const rows = new Set<number>();
  for (const ref of closingReferences(body)) if (!ref.repo || ref.repo === rowRepo) rows.add(ref.number);
  return [...rows];
}

/**
 * One entry per row closed by a merged pull request. A row two pull requests close is read at its LAST merge, in that pull request's repository, and its
 * `lastOpenedAt` is the latest opening: "the work was already open" is true from the FIRST opening, which is `firstOpenedAt`.
 * @param pulls the list of PullRequest
 * @param window by merge time
 * @param window.from the number
 * @param window.to the number
 */
export function mergedRows(pulls: PullRequest[], window: { from: number; to: number; }, rowRepo: string) {
  return mergedTrackerRows(pulls, window, [{ key: "", repo: rowRepo }]);
}

/**
 * `mergedRows` over every declared tracker (#4080): the same number in two trackers is TWO rows, told apart by `key`, which an entry of the project's own tracker
 * does not carry, so a reading of one tracker is the one it always was.
 * @param pulls the list of PullRequest
 * @param window by merge time
 * @param window.from the number
 * @param window.to the number
 */
export function mergedTrackerRows(pulls: PullRequest[], window: { from: number; to: number; }, trackers: TrackerRef[]) {
  const rows: Map<RowRef, { row: number; key?: string; repo: string; pulls: number[]; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; }> = new Map();
  for (const pull of pulls) {
    const mergedAt = Date.parse(pull.mergedAt);
    const openedAt = Date.parse(pull.createdAt);
    for (const { key, row } of rowsClosedInTrackers(pull.body, trackers)) {
      const ref = rowRef(key, row);
      const known = rows.get(ref);
      const keyed = key === "" ? {} : { key };
      rows.set(ref, known ? laterMerge(known, { repo: pull.repo, number: pull.number, openedAt, mergedAt }) : { row, ...keyed, repo: pull.repo, pulls: [pull.number], firstOpenedAt: openedAt, lastOpenedAt: openedAt, mergedAt });
    }
  }
  return [...rows.values()].filter((entry) => entry.mergedAt >= window.from && entry.mergedAt < window.to);
}

/**
 * The rows a pull request body closes in ANY declared tracker (#4080), each as `{ key, row }`. A bare `#n` is the project's own tracker's row (the empty key), as
 * `pr-open` reads it; `owner/repo#n` is the row of the tracker declared at that repository, and an `owner/repo` that is no declared tracker is not a row.
 * @returns
 */
export function rowsClosedInTrackers(body: string, trackers: TrackerRef[]): { key: string; row: number; }[] {
  const own = trackers.find((tracker) => tracker.key === "");
  const rows: Map<RowRef, { key: string; row: number; }> = new Map();
  for (const ref of closingReferences(body)) {
    const tracker = ref.repo ? trackers.find((candidate) => candidate.repo === ref.repo) : own;
    if (tracker) rows.set(rowRef(tracker.key, ref.number), { key: tracker.key, row: ref.number });
  }
  return [...rows.values()];
}

/**
 * Every `#n` or `owner/repo#n` a body's `Closes` lines name, `repo` absent for a bare one. `Closes: none -- ...` closes nothing.
 * @returns
 */
function closingReferences(body: string): { repo: string | undefined; number: number; }[] {
  const found: { repo: string | undefined; number: number; }[] = [];
  for (const line of body.split("\n")) {
    const closing = /^\s*closes\b:?\s*(.*)$/i.exec(line);
    if (!closing || /^none\b/i.test(closing[1])) continue;
    for (const ref of closing[1].matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)/g)) found.push({ repo: ref[1], number: Number(ref[2]) });
  }
  return found;
}

/** @param key @param {number} row @returns {RowRef} */
export const rowRef = (key: string, row: number): RowRef => (key === "" ? row : rowName(key, row));

/** How a row is written wherever two trackers' rows share one table: `#7`, and `agent-org#7` beside it (#4080). @param {string} key @param {number} row */
export const rowName = (key: string, row: number) => `${key}#${row}`;

function laterMerge(known: { repo: string; pulls: number[]; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; row: number; key?: string; }, next: { repo: string; number: number; openedAt: number; mergedAt: number; }) {
  const later = next.mergedAt > known.mergedAt;
  return {
    ...known,
    repo: later ? next.repo : known.repo,
    mergedAt: later ? next.mergedAt : known.mergedAt,
    pulls: [...known.pulls, next.number],
    firstOpenedAt: Math.min(known.firstOpenedAt, next.openedAt),
    lastOpenedAt: Math.max(known.lastOpenedAt, next.openedAt),
  };
}

/**
 * a declared tracker whose claim records could not be read, and why: its rows fall back to "from the instance's start"
 */
export type UnreadClaims = { tracker: string, reason: string };

/**
 * The difference in wakes per row, called a change only when it is bigger than the day-to-day spread of the before window.
 */
export function compareReadings(before: { wakesPerRow: { mean: number | null; }; bytesPerWake: number | null; daily: { mean: number; }[]; }, after: { wakesPerRow: { mean: number | null; }; bytesPerWake: number | null; }) {
  const spreadValues = before.daily.map((day) => day.mean);
  const spread = spreadValues.length < 2 ? null : Math.max(...spreadValues) - Math.min(...spreadValues);
  if (before.wakesPerRow.mean === null || after.wakesPerRow.mean === null) return { verdict: "unmeasured", wakesDelta: null, bytesDelta: null, spread };
  const wakesDelta = after.wakesPerRow.mean - before.wakesPerRow.mean;
  const bytesDelta = before.bytesPerWake === null || after.bytesPerWake === null ? null : after.bytesPerWake - before.bytesPerWake;
  if (spread === null) return { verdict: "no spread to read it against (fewer than two days)", wakesDelta, bytesDelta, spread };
  return { verdict: Math.abs(wakesDelta) <= spread ? "no measurable change" : wakesDelta < 0 ? "improved" : "worse", wakesDelta, bytesDelta, spread };
}

export function parseArgs(argv: string[]) {
  const flags: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) flags[argv[index].replace(/^--/, "")] = argv[index + 1];
  if (!flags.from || !flags.to) throw new Error("usage: wakes-per-row --from <ISO> --to <ISO> [--repos a/b,c/d] [--json 1]");
  const from = Date.parse(flags.from);
  const to = Date.parse(flags.to);
  if (Number.isNaN(from) || Number.isNaN(to) || from >= to) throw new Error(`--from and --to must be ISO times with from < to (got ${flags.from} .. ${flags.to})`);
  return { window: { from, to }, repos: flags.repos ? flags.repos.split(",") : null, json: flags.json === "1" };
}

/**
 * Codex reviewer rollouts delivered in the window, counted by the date in their path: they carry no org session name, so they are a line of their own.
 */
export function countCodexRollouts(root: string, window: { from: number; to: number; }) {
  let count = 0;
  for (let day = Math.floor(window.from / MS_PER_DAY) * MS_PER_DAY; day < window.to; day += MS_PER_DAY) {
    count += rolloutsOfDay(root, day);
  }
  return count;
}

function rolloutsOfDay(root: string, day: number): number {
  const [year, month, date] = new Date(day).toISOString().slice(0, "YYYY-MM-DD".length).split("-");
  try {
    return readdirSync(join(root, year, month, date)).filter((name) => name.startsWith("rollout-")).length;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    return 0;
  }
}

/**
 * @returns
 */
export function isWake(record: any): boolean {
  const content = record?.message?.content;
  return record?.type === "user" && !record.isCompactSummary && !record.isMeta && typeof content === "string" && WAKE_WRAPPER.test(content);
}

export function rememberUnread(unread: Map<string, UnreadClaims>, name: string, cause: unknown): void {
  if (!unread.has(name)) unread.set(name, { tracker: name, reason: (cause instanceof Error ? cause.message : String(cause)).split("\n")[0] });
}

export function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / MIDPOINT_DIVISOR);
  return sorted.length % MIDPOINT_DIVISOR ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / MIDPOINT_DIVISOR;
}

export function tally(items: string[]) {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item] = (counts[item] ?? 0) + 1;
  return counts;
}

export function mean(values: number[]) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}
