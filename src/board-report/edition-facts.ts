/**
 * Everything an edition's sections print, read from GitHub, git and the record: the home tracker's rows and every other declared tracker's.
 */

import { conflictMetrics, countable, gh, issues, mergeState, MILESTONE, milestone, misAuthored, readyRows, REPO, reported } from "../board/board-data.ts";
import type { IssueRow } from "../board-data/issue-listing.types.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { OtherTrackersOptions, TrackerReading, TrackerReadRequest } from "./edition-facts.types.ts";
import { readFlow } from "./queue-flow-readings.ts";

/**
 * @param all the issues to filter
 * @param since the ISO time a close must be at or after
 */
const closedSince = (all: IssueRow[], since: string) => all.filter((i) => i.state === "CLOSED" && i.closedAt && Date.parse(i.closedAt) >= Date.parse(since));

/**
 * Everything the sections read, gathered once. Every figure is read from GitHub or git here, never from what an agent reported, because a figure read from the wrong place is true of something else.
 * Meta rows are containers, not work, so the open rows exclude them.
 * @param since the ISO time the window starts at
 * @param sinceLabel the window's start, as the report words it
 */
export function facts(since: string, sinceLabel: string) {
  const all = issues();
  const ms = milestone();
  const { merges, unpushed } = mergeState(since);
  const strays = misAuthored(since);
  const { latestGate, gateIsFresh, fleetHours } = reported();
  const conflict = conflictMetrics(since);

  const { open, blockers, ready, awaiting } = openRowSets(all);

  return { since, sinceLabel, all, ms, merges, unpushed, strays, latestGate, gateIsFresh,
    ...(fleetHours !== undefined && { fleetHours }), closed: closedSince(all, since), open, blockers, ready, awaiting, conflict, flow: readFlow(Date.now()),
    otherTrackers: readOtherTrackers({ trackers: homeProjectDeclaration().tracker, since }) };
}

function openRowSets(all: ReturnType<typeof issues>) {
  const open = countable(all.filter((i) => i.state === "OPEN"));
  const blockers = open.filter((i) => i.milestone?.title === MILESTONE);
  const ready = readyRows(open);
  const awaiting = open.filter((i) => i.labelNames.includes("awaiting-merge"));
  return { open, blockers, ready, awaiting };
}

/**
 * A tracker whose repository is `REPO` is skipped here, so no tracker is read twice: `facts()` reads the home tracker with the rest of the edition.
 * A read that fails is `unread`, naming that tracker and its cause, and the other trackers' rows are still returned, since a refused tracker is never an empty one.
 * @param given the declared trackers, the window's start and the git-host call
 * @param given.trackers the declared trackers, each with its key and repository
 * @param given.since the ISO time closed rows must be at or after
 * @param given.run how the GitHub CLI is run; the default calls `gh`
 */
export function readOtherTrackers({ trackers, since, run = gh }: OtherTrackersOptions): TrackerReading[] {
  return trackers.filter((tracker) => tracker.repo !== REPO).map(({ key, repo }) => {
    try {
      return readTracker({ key, repo, since, run });
    } catch (error) {
      return { key, repo, unread: (error as Error).message.split("\n", 1)[0] };
    }
  });
}

function readTracker({ key, repo, since, run }: TrackerReadRequest) {
  const all = issues({ run, repo });
  const open = countable(all.filter((i) => i.state === "OPEN"));
  return { key, repo, open, ready: readyRows(open), closed: closedSince(all, since) };
}
