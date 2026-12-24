/**
 * Places each wake of a session on the merged row it belongs to (a worker's wake on the row it claimed, a reviewer's inside its pull request's window), and reads each
 * row's reading as its wakes are placed.
 */
import { reviewerTarget } from "../ticket-mode/outcomes/session-subject.ts";
import { refOf, rowRef, rowsClosedInTrackers } from "./closing-rows.ts";
import type { Instance, MergedRow, PullRequest, RowReading, RowRef, SessionWake, TrackerRef, Transcript, Wake } from "./wakes-types.ts";

/** Causes whose text says "pick this row up" or "you are idle with no wait": both are false once a pull request for the row is open. */
const STALE_WHEN_PR_OPEN = new Set(["blocker-cleared", "claim-stalled"]);

export function emptyReadingsOf({ rows, instances, bySession, transcripts }: { rows: MergedRow[]; instances: Instance[]; bySession: { wakes: Map<string, SessionWake[]>; }; transcripts: Transcript[]; }) {
  const claimants = new Map(rows.map((row) => [refOf(row), instances.filter((instance) => instance.rows.includes(refOf(row)))]));
  return new Map(rows.map((row) => [refOf(row), emptyReading({ row, claimants: claimants.get(refOf(row)) ?? [], bySession, transcripts })]));
}

type PlacementInput = { window: { from: number; to: number; }; bySession: { wakes: Map<string, SessionWake[]>; }; instances: Instance[]; claimedAt: Map<RowRef, number | null>; rows: MergedRow[]; pulls: PullRequest[]; rowRepo: string; trackers: TrackerRef[]; readings: Map<RowRef, RowReading>; };

export function placeWakes(input: PlacementInput) {
  const remainder: { wake: SessionWake; reason: string; }[] = [];
  for (const [session, wakes] of input.bySession.wakes) {
    wakes.forEach((wake) => placeWake({ ...input, session, wake, remainder }));
  }
  return remainder;
}

function placeWake(input: PlacementInput & { session: string; wake: SessionWake; remainder: { wake: SessionWake; reason: string; }[]; }) {
  const { session, wake, remainder, window, instances, claimedAt, rows, pulls, rowRepo, trackers, readings } = input;
  const placed = place(wake, { session, instances, claimedAt, rows, pulls, rowRepo, trackers });
  const reading = "row" in placed ? readings.get(placed.row) : undefined;
  if (reading && "row" in placed) readings.set(placed.row, withWake({ reading, wake, row: rows.find((row) => refOf(row) === placed.row), as: placed.as }));
  else if (wake.at >= window.from && wake.at < window.to) remainder.push({ wake, reason: "reason" in placed ? placed.reason : "on-a-row-not-merged-in-the-window" });
}

/**
 * @param wake the wake to place
 * @param context what the wake is placed among
 * @param context.session the session that delivered the wake
 * @param context.instances every instance of the org's records
 * @param context.claimedAt the claim time of each row
 * @param context.rows the merged rows
 * @param context.pulls the merged pull requests
 * @param context.rowRepo the repository rows live in
 * @param context.trackers the declared trackers
 */
function place(wake: SessionWake, context: { session: string; instances: Instance[]; claimedAt: Map<RowRef, number | null>; rows: MergedRow[]; pulls: PullRequest[]; rowRepo: string; trackers: TrackerRef[]; }): { row: RowRef; as: "worker" | "reviewer"; } | { reason: string; } {
  const target = reviewerTarget(context.session, context.rowRepo);
  if (target) return placeReviewer(wake, target, context);
  const mine = context.instances.filter((instance) => instance.session === context.session);
  if (mine.length === 0) return { reason: `standing:${context.session}` };
  const chosen = workerRowFor(wake, mine, context.claimedAt);
  if ("reason" in chosen) return chosen;
  return context.rows.some((row) => refOf(row) === chosen.row) ? { row: chosen.row, as: "worker" } : { reason: "on-a-row-not-merged-in-the-window" };
}

/**
 * The row a worker wake belongs to: the latest-claimed row at or before it, among the rows of an instance that had not yet ended. A wake delivered after the row merged still belongs to the row, because it is exactly the wake that carried no news.
 * @param wake the wake value
 * @param instances every instance of this session
 * @param claimedAt row -> claim time, null when unread
 * @returns
 */
export function workerRowFor(wake: Wake, instances: Instance[], claimedAt: Map<RowRef, number | null>): { row: RowRef; } | { reason: string; } {
  const live = instances.filter((instance) => instance.endedAt === null || wake.at < instance.endedAt);
  if (live.length === 0) return { reason: "after-instance-ended" };
  const candidates = live.flatMap((instance) => instance.rows.map((row) => ({ row, start: claimedAt.get(row) ?? instance.spawnedAt ?? -Infinity })));
  const started = candidates.filter((candidate) => candidate.start <= wake.at).sort((a, b) => b.start - a.start);
  return started.length > 0 ? { row: started[0].row } : { reason: "before-any-claim" };
}

function placeReviewer(wake: SessionWake, target: { repo: string; number: number; }, context: { rows: MergedRow[]; pulls: PullRequest[]; trackers: TrackerRef[]; }) {
  const pull = context.pulls.find((candidate) => candidate.repo === target.repo && candidate.number === target.number);
  if (!pull) return { reason: "reviewer-of-a-pull-request-that-did-not-merge" };
  const closing = rowsClosedInTrackers(pull.body, context.trackers).find((row) => context.rows.some((merged) => refOf(merged) === rowRef(row.key, row.row)));
  if (closing === undefined) return { reason: "reviewer-of-a-pull-request-closing-no-merged-row" };
  const inside = wake.at >= Date.parse(pull.createdAt) && wake.at <= Date.parse(pull.mergedAt);
  return inside ? { row: rowRef(closing.key, closing.row), as: ("reviewer" as const) } : { reason: "reviewer-outside-its-pull-request-window" };
}

/**
 * @param options what the empty reading is read from
 * @param options.row the merged row
 * @param options.claimants the instances that claimed it
 * @param options.bySession the wakes of each session
 * @param options.bySession.wakes the wakes, by session
 * @param options.transcripts the transcripts read
 */
function emptyReading({ row, claimants, bySession, transcripts }: { row: MergedRow; claimants: Instance[]; bySession: { wakes: Map<string, SessionWake[]>; }; transcripts: Transcript[]; }): RowReading {
  const base = { row: row.row, ...(row.key ? { key: row.key } : {}), repo: row.repo, mergedAt: row.mergedAt, wakes: 0, workerWakes: 0, reviewerWakes: 0, afterOpened: 0, afterMerged: 0, stale: 0, bytes: 0, causes: {} };
  if (claimants.length === 0) return { ...base, measured: false, unmeasured: "no claimant recorded for the row" };
  for (const { session } of claimants) {
    const reason = claimantReasonOf(session, transcripts, bySession);
    if (reason !== null) return { ...base, measured: false, unmeasured: reason };
  }
  return { ...base, measured: true };
}

/**
 * `reading` with `wake` counted in it, as the `as` session's wake on `row`; `reading` itself when the row is unknown or the reading unmeasured. PURE.
 */
function withWake({ reading, wake, row, as }: { reading: RowReading; wake: SessionWake; row: MergedRow | undefined; as: "worker" | "reviewer"; }): RowReading {
  if (!row || !reading.measured) return reading;
  const isStale = STALE_WHEN_PR_OPEN.has(wake.cause) && wake.typedAt > row.firstOpenedAt;
  return { ...reading, wakes: reading.wakes + 1, bytes: reading.bytes + wake.bytes,
    workerWakes: reading.workerWakes + Number(as === "worker"), reviewerWakes: reading.reviewerWakes + Number(as === "reviewer"),
    afterOpened: reading.afterOpened + Number(wake.at > row.lastOpenedAt), afterMerged: reading.afterMerged + Number(wake.at > row.mergedAt),
    stale: reading.stale + Number(isStale), causes: { ...reading.causes, [wake.cause]: (reading.causes[wake.cause] ?? 0) + 1 } };
}

function claimantReasonOf(session: string, transcripts: Transcript[], bySession: { wakes: Map<string, SessionWake[]>; }): string | null {
  const own = transcripts.filter((transcript) => transcript.session === session);
  if (own.some((transcript) => !transcript.ok)) return `${session}: a transcript is unreadable`;
  if (!bySession.wakes.has(session)) return `${session}: no transcript found`;
  return null;
}
