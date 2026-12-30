/**
 * One merged pull request and the rows it closes: what the store does not hold of them is read, until the budget is spent.
 */

import type { PullRequest } from "../../../readings/wakes-per-row.ts";
import { rowsClosedBy } from "../../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../../store.ts";
import { isSpent } from "../github-budget.ts";
import { readGithubEvents } from "../github-events.ts";
import type { MergedReading, Pending, PendingPullInput, PendingRowsInput,PendingSink, PullRead } from "./merged-pull.types.ts";
import { pullEventsOf } from "./pull-events.ts";

export function readMergedPull(pull: PullRequest, reading: MergedReading) {
  const closes = rowsClosedBy(pull.body ?? "", reading.rowRepo);
  const pending = pendingOf(pull, closes, reading);
  const left = reading.stopped ? pending : readUntilSpent(pull, pending, reading);
  if (isUnfinished(left)) reading.unreadRows.push(...closes);
}

function pendingOf(pull: PullRequest, closes: number[], { merged, closed, rowRepo }: MergedReading) {
  return { pull: !merged.has(`${pull.repo === rowRepo ? "primary" : pull.repo.split("/", 2)[1]}#${pull.number}`), rows: closes.filter((row) => !closed.has(row)) };
}

function readUntilSpent(pull: PullRequest, pending: Pending, reading: MergedReading) {
  const read = readPull({ pull, pending, rowRepo: reading.rowRepo, gh: reading.gh });
  reading.events.push(...read.events);
  Object.assign(reading, { stopped: isUnfinished(read.left) });
  return read.left;
}

function isUnfinished({ pull, rows }: Pending) {
  return pull || rows.length > 0;
}

/**
 * Read what `pending` names of one pull request and the rows it closes, until the budget is spent. A subject whose reading the budget cut off is NOT stored (its events come back only
 * from a whole reading); what finished before it is. Returns what is still pending, which is non-empty only when the budget stopped it.
 * @param asked the pull request, what is pending of it, and the rows
 * @param asked.pull the pull request
 * @param asked.pending what is still to read: the pull request, and the rows it closes
 * @param asked.pending.pull whether the pull request is still to read
 * @param asked.pending.rows the rows still to read
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.gh the budgeted gh reader
 */
function readPull(asked: PullRead) {
  const events: TraceEvent[] = [];
  const left = { ...asked.pending };
  readPending(asked, { events, left });
  return { events, left };
}

function readPending({ pull, rowRepo, gh }: Parameters<typeof readPull>[0], { events, left }: PendingSink) {
  try {
    if (left.pull) readPendingPull({ pull, rowRepo, gh }, { events, left });
    if (left.rows.length > 0) readPendingRows({ rowRepo, gh }, { events, left });
  } catch (error) {
    if (!isSpent(error)) throw error;
  }
}

function readPendingPull({ pull, rowRepo, gh }: PendingPullInput, { events, left }: PendingSink) {
  events.push(...pullEventsOf({ pull, rowRepo, gh }));
  Object.assign(left, { pull: false });
}

function readPendingRows({ rowRepo, gh }: PendingRowsInput, { events, left }: PendingSink) {
  events.push(...readGithubEvents({ rows: left.rows, prs: [], repo: rowRepo, gh }));
  Object.assign(left, { rows: [] });
}
