import { subjectRef } from "../../review/review-attribution.ts";
import { machineryFlagOn } from "../../org-health/fleet-build-readings.ts";
import type { BlockingOrder } from "../../blocking-impact/gate-orders.types.ts";
import { closedRowsOf } from "../../pulls/merge-guard.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { OPEN_ROWS_LIMIT } from "../reads/read-memo-and-exit.ts";
import type { ClosedRowsOfPrInput, ClosedRowsReadInput, ClosedUnderHalf, ClosedUnderHalfOrdersInput, ClosedUnderHalfPath, HalfKey, NoteClosedRowInput } from "../rows-closed-under-half.types.ts";

/** The machinery flag that lets the gate say a row was closed under an open half. */
export const CLOSED_UNDER_HALF_FLAG = "rows.closedUnderOpenHalf";

export const CLOSED_UNDER_HALF_FILE = "closed-under-open-half.json";

export const CLOSED_UNDER_HALF_SESSION = "product-manager";

/**
 * THE ONE PLACE THE GATE ASKS WHETHER A ROW WAS CLOSED UNDER AN OPEN HALF: the orders this tick owes. FLAG OFF reads and writes nothing. Never throws. A record that cannot be written returns NO order, because a
 * line whose memory was lost would be said again on every tick. The gate cannot keep the row open, since the platform closes it on merge, so it says so once.
 * The record keeps only what still stands, so a row the owner closes on purpose is not said again for the same half.
 * @param input the tick's pull requests, tracker lists, home repository, state folder, machinery flags and log
 * @param input.prs the open pull requests the tick read
 * @param input.trackers each tracker's open rows, null where its read was refused
 * @param input.homeRepo the primary's repository
 * @param input.stateDir the folder that keeps the record file
 * @param input.state the machinery flags
 * @param input.log writes a line when the record cannot be kept
 */
export function closedUnderHalfOrders({ prs, trackers, homeRepo, stateDir, state, log }: ClosedUnderHalfOrdersInput): BlockingOrder[] {
  if (!machineryFlagOn(state, CLOSED_UNDER_HALF_FLAG)) return [];
  return recordClosedUnderHalf({ prs, trackers, homeRepo, stateDir, log });
}

function recordClosedUnderHalf({ prs, trackers, homeRepo, stateDir, log }: Omit<ClosedUnderHalfOrdersInput, "state">): BlockingOrder[] {
  const path = `${stateDir}/${CLOSED_UNDER_HALF_FILE}`;
  try {
    return freshClosedUnderHalfOrders({ path, prs, trackers, homeRepo });
  } catch (error) {
    log(`closed-under-half: no order this tick, the record was not kept (${String((error as Error).message).split("\n", 1)[0]}).\n`);
    return [];
  }
}

function freshClosedUnderHalfOrders({ path, prs, trackers, homeRepo }: ClosedUnderHalfPath): BlockingOrder[] {
  const told: Record<string, number> = readJsonObject(path).told ?? {};
  const standing = rowsClosedUnderOpenHalf({ prs, trackers, homeRepo });
  const fresh = standing.filter((found) => told[closedUnderHalfKey(found)] === undefined);
  writeJsonObject(path, { told: Object.fromEntries(standing.map((found) => [closedUnderHalfKey(found), told[closedUnderHalfKey(found)] ?? Date.now()])) });
  return fresh.map((found) => closedUnderHalfOrder(found));
}

function closedUnderHalfKey({ row, half }: ClosedUnderHalf): string {
  return `${row}|${half}`;
}

/**
 * The gate cannot reopen the row: the ticket port has no such operation (ADR 0046), and this file may not add a `gh` call, since the baseline only goes down.
 * @param found the closed row and the open pull request that still closes it
 * @param found.row the closed row, `owner/repo#n`
 * @param found.half the open pull request, `owner/repo#n`
 * @param found.halfKey the pull request's repository key, when it is not the primary's
 */
function closedUnderHalfOrder({ row, half, halfKey }: ClosedUnderHalf): BlockingOrder {
  const halfNumber = half.split("#", 2)[1];
  const [rowRepository, rowNumber] = row.split("#", 2);
  const slug = `${row}-${half}`.replaceAll(/[^\w.-]+/g, "-");
  const subject = `pr-${subjectRef(halfKey, halfNumber)}`;
  return { session: CLOSED_UNDER_HALF_SESSION, cause: "row-closed-under-open-half", subject, discriminator: slug, causeKey: `${CLOSED_UNDER_HALF_SESSION}/closed-under-half/${slug}`, prompt:
    `Row ${row} is CLOSED, and ${half} -- an open pull request -- still \`Closes\` it (a11ign#5125): another pull request's merge closed the row while this half is unmerged, so ${half}'s merge will close nothing `
    + `and the row reads done with this half's work outstanding. Reopen it: \`gh issue reopen ${rowNumber} --repo ${rowRepository} --comment "closed by another half's merge; ${half} is still open"\`, and if the pull request `
    + `that merged was not meant to finish the row, say so on the row. The gate cannot reopen it (the ticket port has no such operation: ADR 0046). This is told once for this row and this half.` };
}

/**
 * PURE. Each open, non-draft pull request's `Closes` row that is absent from a tracker's WHOLE open list. A row is named once, by the first half that names it.
 * @param input the open pull requests, the trackers' open rows and the home repository
 * @param input.prs the open pull requests the tick read
 * @param input.trackers each tracker's open rows
 * @param input.homeRepo the primary's repository
 */
export function rowsClosedUnderOpenHalf({ prs, trackers, homeRepo }: ClosedRowsReadInput): ClosedUnderHalf[] {
  const found = new Map<string, ClosedUnderHalf>();
  for (const pr of prs) {
    if (pr?.isDraft === true || typeof pr?.body !== "string" || !Number.isFinite(Number(pr.number))) continue;
    noteClosedRowsOfPr({ pr, trackers, homeRepo, found });
  }
  return found.values().toArray();
}

function noteClosedRowsOfPr({ pr, trackers, homeRepo, found }: ClosedRowsOfPrInput): void {
  const repository = String(pr.repo ?? homeRepo);
  for (const ref of closedRowsOf(pr.body, repository)) {
    noteClosedRow({ pr, repo: repository, ref, trackers, homeRepo, found });
  }
}

/**
 * A tracker whose open list was refused or came back at the read's limit says nothing about a row missing from it, so no row is named from that list.
 * @param input one closing reference of an open pull request, and the lists it is checked against
 * @param input.pr the open pull request
 * @param input.repo the repository the pull request is in
 * @param input.ref the row its `Closes` names
 * @param input.ref.number the row's number
 * @param input.ref.repo the repository the row is in
 * @param input.trackers each tracker's open rows, null where its read was refused
 * @param input.homeRepo the primary's repository
 * @param input.found the rows named so far, keyed by row
 */
function noteClosedRow(input: NoteClosedRowInput): void {
  const { pr, repo, ref, trackers, homeRepo, found } = input;
  const open = trackers.find((tracker) => tracker.repo === ref.repo)?.rows;
  if (open === null || open === undefined || open.length >= OPEN_ROWS_LIMIT) return;
  const row = `${ref.repo}#${ref.number}`;
  if (open.every((candidate) => Number(candidate?.number) !== ref.number) && !found.has(row)) found.set(row, { row, half: `${repo}#${Number(pr.number)}`, ...halfKeyOf(pr, homeRepo) });
}

/**
 * The key the tick TAGGED the pull request with (`tagged`), which is the half's identity in a ledger or an order's subject. A foreign pull request nobody tagged -- a fixture; the tick tags every one --
 * falls back to its repository's basename rather than to the primary's bare number, which would name a different pull request.
 * @param pr the open pull request whose key is wanted
 * @param homeRepository the primary's repository
 */
function halfKeyOf(pr: any, homeRepository: string): HalfKey {
  const tagged = typeof pr.repoKey === "string" ? pr.repoKey : "";
  const key = tagged === "" ? (pr.repo === undefined || String(pr.repo) === homeRepository ? "" : String(pr.repo).split("/").pop() ?? "") : tagged;
  return key === "" ? {} : { halfKey: key };
}
