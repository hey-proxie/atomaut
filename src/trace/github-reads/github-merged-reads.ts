/**
 * What a run reads of GitHub for the merged rows and pull requests, the open rows, the moves and the subjects the wakes name, within the call budget.
 */

import type { TraceEvent } from "../store.ts";
import type { MergedInput, NamedEventsInput } from "./github-merged-reads.types.ts";
import { readMergedPull } from "./github-merged-reads/merged-pull.ts";
import type { MergedReading } from "./github-merged-reads/merged-pull.types.ts";
import { NO_VALIDATORS, readOneNamed } from "./github-merged-reads/named-subject.ts";
import type { NamedFailure } from "./github-merged-reads/named-subject.types.ts";
import { namedByWakes, nameOf,settledIn } from "./github-merged-reads/wake-subjects.ts";

/**
 * What the aggregate reads of GitHub: for the merged rows, their own events (the claim, which gives the wall-clock) and those of the pull requests that closed them. OLDEST MERGE
 * FIRST, and it STOPS when `gh` (budgeted: see `budgetedGh`) refuses a call: a backfill of three weeks is about nine thousand REST calls, and the pool is the whole org's. A merged pull
 * request and a closed row do not change, so what the store already holds of one is not read again: a second run continues where the first stopped. What was not read is
 * returned, so a week that depends on it is marked PARTIAL.
 * @param merged the merged pull requests and what the store holds of them
 * @param merged.pulls the merged pull requests read
 * @param merged.rowRepo the repository of the rows, as owner/name
 * @param merged.held the events the store holds
 * @param merged.gh the budgeted gh reader
 */
export function githubEventsOfMerged({ pulls, rowRepo, held, gh }: MergedInput) {
  const merged = new Set(held.filter((event) => event.kind === "merged" && event.pr !== null).map((event) => `${event.repo ?? "primary"}#${event.pr}`));
  const closed = new Set(held.filter((event) => event.kind === "closed" && event.row !== null).map((event) => event.row));
  const events: TraceEvent[] = [];
  const unreadRows: number[] = [];
  const reading: MergedReading = { merged, closed, rowRepo, gh, events, unreadRows, stopped: false };
  const oldestFirst = pulls.toSorted((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
  for (const pull of oldestFirst) readMergedPull(pull, reading);
  return { events, unreadRows };
}

/**
 * What the aggregate reads of GitHub for the subjects the window's WAKES name: a repeat is `after a change` or `unchanged` only from the store's record of its row or pull request, and
 * `githubEventsOfMerged` reads only the merged ones, so a wake naming a row that is open, closed another way or closed in an earlier week had no record to read (349 of the 599 repeats of the
 * week of 2026-09-28, #3688). `held` is the store AFTER the merged reading was added to it: a subject it settles (see `settledIn`) is not read again, an OPEN one is read on every run because
 * its record grows. Oldest naming first, within the same budget, and it STOPS when `gh` refuses a call; what it did not reach is returned by name and stays `unexplained`, as does a key that names
 * none. A subject that cannot be read for another reason (a number GitHub does not know) is returned as `failed` with the message and the next one is tried: one key must not cost the week.
 * A validator is forgotten when its subject was not read to the end, so the next run does not take a half-read subject as read.
 * @param reading the events held, the window start, the repository of the rows, and the readers
 * @param reading.held the events the store holds
 * @param reading.since the earliest wake time read
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the budgeted gh reader
 * @param reading.validators the kept validators
 */
export function githubEventsOfNamed({ held, since, rowRepo, gh, validators = NO_VALIDATORS }: NamedEventsInput) {
  const settled = settledIn(held);
  const filedRows = new Set(held.flatMap((event) => (event.source === "github" && event.kind === "filed" && typeof event.row === "number" ? [event.row] : [])));
  const events: TraceEvent[] = [];
  const unread: string[] = [];
  const failed: NamedFailure[] = [];
  const subjects = namedByWakes(held, since).filter((named) => !settled.has(nameOf(named)));
  for (const subject of subjects) readOneNamed(subject, { rowRepo, gh, filedRows, validators, events, unread, failed });
  return { events, unread, failed };
}
