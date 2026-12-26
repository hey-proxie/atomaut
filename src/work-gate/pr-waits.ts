/**
 * This file reads and writes one small JSON file in the state directory it is handed, and nothing else: no `gh` call.
 */
import { openBlockersOf } from "../pulls/arm-pr-program.ts";
import { readJsonObject } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../claims/claim-stall.ts";
import { subjectRef } from "../review/review-attribution.ts";
import { rowsNamedBy } from "./pr-owners.ts";
import type { StampedPr, StampSeams, WaitingEdgesSeams } from "./pr-waits.types.ts";

/** The file, beside the wake ledger: `{ "<subjectRef>": "<head sha the wait was first seen at>" }`. */
export const PR_WAITS_FILE = "pr-waits.json";

/** Newest entries kept. A closed PR's entry is never read again and nothing lists closed PRs, so the file is bounded by count rather than swept. */
export const PR_WAITS_KEPT = 200;

/**
 * Stamp `waitingOn: { edges, head }` on each pull request whose owning row has an open native `blockedBy` edge, `head` being the head sha the wait was
 * FIRST SEEN at: remembered across ticks, kept while the edge stays open (a push does not move it, which is what makes the push end the exemption), and
 * forgotten the tick the edge is gone, so a later wait starts afresh at the head it meets. A pull request with no open edge is returned untouched. No read of GitHub gives back the head a wait was in force at, because an edge carries no time, so the first tick that finds it open writes the head down.
 *
 * NEVER THROWS, for `recordEngineerStarts`'s reason: an unwritable memory costs the exemption (the stamp is still made from this tick's reading, and
 * the head is then the current one), never the orders behind it.
 *
 * @param prs the pull requests to stamp
 * @param openRows the open rows the edges are read from
 * @param [seams] where the memory lives and the repository its rows are read in
 * @param seams.directory where the memory lives; absent means NOT ASKED, and nothing is stamped
 * @param seams.rowsRepository the repository `openRows` are rows of, as `withClosingRowOwners` takes it
 */
export function withWaitingEdges(prs: any[], openRows: any[], { directory, rowsRepository }: WaitingEdgesSeams = {}): any[] {
  if (directory === undefined) return prs;
  return stampWaits(prs, { directory, openRows, rowsRepository });
}

function stampWaits(prs: any[], { directory, openRows, rowsRepository }: StampSeams): any[] {
  const { path, before, after } = memoryOf(directory);
  const stamped = prs.map((pr) => {
    const { ref, edges, head } = waitReading(pr, openRows, rowsRepository);
    if (edges.length === 0) delete after[ref];
    if (head === "" || edges.length === 0) return pr;
    after[ref] ??= head;
    return { ...pr, waitingOn: { edges, head: String(after[ref]) } };
  });
  remember(path, before, after);
  return stamped;
}

function memoryOf(directory: string) {
  const path = `${directory}/${PR_WAITS_FILE}`;
  const before = readJsonObject(path);
  const after: Record<string, string> = { ...before };
  return { path, before, after };
}

function waitReading(pr: StampedPr, openRows: any[], rowsRepository?: string) {
  return { ref: subjectRef(pr.repoKey, pr.number), edges: openEdgesOf(pr, openRows, rowsRepository), head: String(pr.headRefOid ?? "") };
}

/**
 * THE OPEN EDGES OF THE ROWS A PULL REQUEST NAMES, once each. A row not among `openRows` contributes nothing: absent is not "no edge", but it
 * is not an open one either, and the failure it can have is one more order, never a hidden red. An unreadable edge list (`null`) is the same.
 * @param pr the pull request whose rows are read
 * @param openRows the open rows the edges are read from
 * @param rowsRepository the repository `openRows` are rows of, as `withWaitingEdges` takes it
 */
function openEdgesOf(pr: any, openRows: any[], rowsRepository?: string): number[] {
  const byNumber = new Map(openRows.map((row) => [Number(row?.number), row]));
  const edges = rowsNamedBy(pr, rowsRepository).flatMap(({ row }) => openBlockersOf(byNumber.get(row) ?? null) ?? []);
  return [...new Set(edges)].toSorted((a, b) => a - b);
}

function remember(path: string, before: Record<string, any>, after: Record<string, string>) {
  const kept = Object.fromEntries(Object.entries(after).slice(-PR_WAITS_KEPT));
  if (JSON.stringify(kept) === JSON.stringify(before)) return;
  writeKept(path, kept);
}

function writeKept(path: string, kept: Record<string, string>) {
  try {
    writeJsonObject(path, kept);
  } catch (error: any) {
    process.stderr.write(`pr-waits: could not write ${path} (${String(error?.message ?? error).split("\n", 1)[0]}) -- a wait is remembered for this tick only.\n`);
  }
}
