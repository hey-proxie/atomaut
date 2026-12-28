// @ts-check
/**
 * Measure stays pure, so the test runs it on fixtures and never reads `~/.claude`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { rowRef, rowsClosedInTrackers } from "../wakes-per-row/closing-rows.ts";
import type { Instance, PullRequest, RowRef, TrackerRef, Transcript } from "../wakes-per-row/index.types.ts";
import { wakesBySession } from "../wakes-per-row/ledger-matching.ts";
import { report, rowName } from "../wakes-per-row/reading-report.ts";
import { readOneTranscript } from "../wakes-per-row/transcript-reading.ts";
import { emptyReadingsOf, placeWakes } from "../wakes-per-row/wake-placement.ts";
import type { EndedCycle, InstancesRead, LiveInstance, MeasureInput, MergedRowOfInput, MergedRowState, ParsedCycle, PullMerge, RowWindow } from "./wakes-per-row.types.ts";
export { reviewerTarget } from "../ticket-mode/outcomes/session-subject.ts";
export { rowsClosedBy, rowsClosedInTrackers } from "../wakes-per-row/closing-rows.ts";
export type { Instance, LedgerEntry, MergedRow, PullRequest, RowReading, RowRef, SessionWake, TrackerRef, Transcript, Wake } from "../wakes-per-row/index.types.ts";
export { matchLedger, parseLedger } from "../wakes-per-row/ledger-matching.ts";
export { dailyMeans, mean, median, rowName } from "../wakes-per-row/reading-report.ts";
export { isWake, parseTranscript } from "../wakes-per-row/transcript-reading.ts";
export { workerRowFor } from "../wakes-per-row/wake-placement.ts";

/** `reviewerTarget` lives in a leaf of `ticket-mode/outcomes/` (ADR 0019 step 3), so ticket mode's Codex reader names a reviewer's session without this module; it stays importable from here. */

/**
 * One entry per row closed by a merged pull request. A row two pull requests close is read at its LAST merge, in that pull request's repository, and its
 * `lastOpenedAt` is the latest opening: "the work was already open" is true from the FIRST opening, which is `firstOpenedAt`.
 * @param pulls the list of PullRequest
 * @param window by merge time
 * @param window.from the number
 * @param window.to the number
 * @param rowRepository the repository the rows live in
 */
export function mergedRows(pulls: PullRequest[], window: RowWindow, rowRepository: string) {
  return mergedTrackerRows(pulls, window, [{ key: "", repo: rowRepository }]);
}

/**
 * `mergedRows` over every declared tracker (#4080): the same number in two trackers is TWO rows, told apart by `key`, which an entry of the project's own tracker
 * does not carry, so a reading of one tracker is the one it always was.
 * @param pulls the list of PullRequest
 * @param window by merge time
 * @param window.from the number
 * @param window.to the number
 * @param trackers the declared trackers
 */
export function mergedTrackerRows(pulls: PullRequest[], window: RowWindow, trackers: TrackerRef[]) {
  const rows: Map<RowRef, MergedRowState> = new Map();
  for (const pull of pulls) recordPullRows(rows, pull, trackers);
  return rows.values().filter((entry) => entry.mergedAt >= window.from && entry.mergedAt < window.to).toArray();
}

function recordPullRows(rows: Map<RowRef, MergedRowState>, pull: PullRequest, trackers: TrackerRef[]) {
  const mergedAt = Date.parse(pull.mergedAt);
  const openedAt = Date.parse(pull.createdAt);
  for (const { key, row } of rowsClosedInTrackers(pull.body, trackers)) {
    const ref = rowRef(key, row);
    rows.set(ref, mergedRowOf(rows.get(ref), { key, row, pull, openedAt, mergedAt }));
  }
}

function mergedRowOf(known: MergedRowState | undefined, { key, row, pull, openedAt, mergedAt }: MergedRowOfInput): MergedRowState {
  const keyed = key === "" ? {} : { key };
  return known ? laterMerge(known, { repo: pull.repo, number: pull.number, openedAt, mergedAt }) : { row, ...keyed, repo: pull.repo, pulls: [pull.number], firstOpenedAt: openedAt, lastOpenedAt: openedAt, mergedAt };
}

function laterMerge(known: MergedRowState, next: PullMerge) {
  const isLater = next.mergedAt > known.mergedAt;
  return {
    ...known,
    repo: isLater ? next.repo : known.repo,
    mergedAt: isLater ? next.mergedAt : known.mergedAt,
    pulls: [...known.pulls, next.number],
    firstOpenedAt: Math.min(known.firstOpenedAt, next.openedAt),
    lastOpenedAt: Math.max(known.lastOpenedAt, next.openedAt),
  };
}

/**
 * Instances from the two org records: `spare-cycles` (one line per ending) and `spare-instances.json` (the live ones).
 * @param cache
 * A `spare-cycles` line that does not parse (a torn or concurrent append leaves a run of NUL bytes, agent-org#1122) is SKIPPED and COUNTED in `skipped`, so one bad line
 * does not abort the whole aggregate; the trace names the count.
 * @returns `rows` are what the org recorded: bare numbers of the project's own tracker today, and `key#n` for a keyed one the day it records them
 */
export function readInstances(cache: string): InstancesRead {
  const instances: Instance[] = [];
  let skipped = 0;
  const lines = readFileSync(join(cache, "spare-cycles"), "utf8").split("\n").filter(Boolean);
  for (const line of lines) {
    const cycle = parseCycleLine(line);
    if (cycle === null) skipped += 1;
    else instances.push(endedInstanceOf(cycle.parsed));
  }
  instances.push(...liveInstancesOf(cache));
  return { instances, skipped };
}

function parseCycleLine(line: string): ParsedCycle | null {
  try {
    return { parsed: JSON.parse(line) };
  } catch {
    return null;
  }
}

function endedInstanceOf(ended: EndedCycle): Instance {
  const rows = ended.rows ?? (ended.row ? [ended.row] : []);
  return { session: ended.role, rows, spawnedAt: null, endedAt: ended.at };
}

function liveInstancesOf(cache: string): Instance[] {
  const live = JSON.parse(readFileSync(join(cache, "spare-instances.json"), "utf8"));
  return Object.entries((live as Record<string, LiveInstance>)).map(([session, instance]) => ({ session, rows: instance.rows, spawnedAt: instance.spawnedAt, endedAt: null }));
}

/**
 * Every Claude transcript touched since the window opened, subagent transcripts excluded (a subagent is not woken by the org).
 * @param root the projects directory
 * @param since the window's start, in milliseconds
 */
export function readTranscripts(root: string, since: number): Transcript[] {
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) => transcriptsOf(join(root, entry.name), since));
}

function transcriptsOf(directory: string, since: number): Transcript[] {
  return readdirSync(directory).filter((file) => file.endsWith(".jsonl")).map((name) => join(directory, name)).filter((file) => statSync(file).mtimeMs >= since).map((file) => readOneTranscript(file));
}

/**
 * @param input
 * `trackers` (#4080) are every declared tracker; without it the one tracker at `rowRepo` is read, as before.
 * @param input.window the object with `from`, `to`
 * @param input.window.from the number
 * @param input.window.to the number
 * @param input.pulls the list of PullRequest
 * @param input.transcripts the list of Transcript
 * @param input.ledger the list of LedgerEntry
 * @param input.instances the list of Instance
 * @param input.claimedAt the Map
 * @param input.rowRepo without it the one tracker at `rowRepo` is read, as before.
 * @param input.trackers `trackers` (#4080) are every declared tracker
 */
export function measure(input: MeasureInput) {
  const { window, pulls, transcripts, ledger, claimedAt, rowRepo } = input;
  const trackers = input.trackers ?? [{ key: "", repo: rowRepo }];
  const instances = keyInstanceRows(input.instances, trackers);
  const rows = mergedTrackerRows(pulls, window, trackers);
  const bySession = wakesBySession(transcripts, ledger);
  const readings = emptyReadingsOf({ rows, instances, bySession, transcripts });
  const remainder = placeWakes({ window, bySession, instances, claimedAt, rows, pulls, rowRepo, trackers, readings });
  return report({ window, readings: readings.values().toArray(), remainder, transcripts, bySession });
}

/**
 * The org records a row of a keyed tracker's worker as the BARE number (`worker-agent-org-804` has `rows: [804]`), because the instance's name already says which
 * tracker it works in. A bare number reads as the project's own tracker's row, so the join to `agent-org#804` found no claimant and 83 of 176 rows read UNMEASURED
 * (agent-org#804). A `worker-<key>-<n>` instance of a declared key therefore has its bare numbers keyed; an already keyed ref is left as it is.
 * @param instances the instances, as the org records them
 * @param trackers the declared trackers
 */
export function keyInstanceRows(instances: Instance[], trackers: TrackerRef[]): Instance[] {
  const keys = trackers.map((tracker) => tracker.key).filter((key) => key !== "");
  return instances.map((instance) => {
    const key = keys.find((candidate) => new RegExp(`^worker-${candidate}-[0-9]+$`).test(instance.session));
    if (key === undefined) return instance;
    return { ...instance, rows: instance.rows.map((row) => (typeof row === "number" ? rowName(key, row) : row)) };
  });
}
