/**
 * This file reads and writes one small JSON file in the state directory it is handed, and nothing else: no `gh` call.
 */
import { openBlockersOf } from "../pulls/arm-pr.ts";
import { readJsonObject } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../claims/claim-stall.ts";
import { subjectRef } from "../review/review-attribution.ts";
import type { RepositoryKey } from "../review/review-attribution.types.ts";
import { rowsNamedBy } from "./pr-owners.ts";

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
 * @param seams.dir where the memory lives; absent means NOT ASKED, and nothing is stamped
 * @param seams.rowsRepo the repository `openRows` are rows of, as `withClosingRowOwners` takes it
 */
export function withWaitingEdges(prs: any[], openRows: any[], { dir, rowsRepo }: { dir?: string; rowsRepo?: string; } = {}): any[] {
  if (dir === undefined) return prs;
  return stampWaits(prs, { dir, openRows, rowsRepo });
}

type StampedPr = { repoKey?: RepositoryKey; number: number | string; headRefOid?: string | null; };

function stampWaits(prs: Parameters<typeof withWaitingEdges>[0], { dir, openRows, rowsRepo }: { dir: string; openRows: Parameters<typeof withWaitingEdges>[1]; rowsRepo?: string; }): ReturnType<typeof withWaitingEdges> {
  const { path, before, after } = memoryOf(dir);
  const stamped = prs.map((pr) => {
    const { ref, edges, head } = waitReading(pr, openRows, rowsRepo);
    if (edges.length === 0) delete after[ref];
    if (edges.length === 0 || head === "") return pr;
    after[ref] ??= head;
    return { ...pr, waitingOn: { edges, head: String(after[ref]) } };
  });
  remember(path, before, after);
  return stamped;
}

function memoryOf(dir: string) {
  const path = `${dir}/${PR_WAITS_FILE}`;
  const before = readJsonObject(path);
  const after: Record<string, string> = { ...before };
  return { path, before, after };
}

function waitReading(pr: StampedPr, openRows: Parameters<typeof withWaitingEdges>[1], rowsRepo?: string) {
  return { ref: subjectRef(pr.repoKey, pr.number), edges: openEdgesOf(pr, openRows, rowsRepo), head: String(pr.headRefOid ?? "") };
}

/**
 * THE OPEN EDGES OF THE ROWS A PULL REQUEST NAMES, once each. A row not among `openRows` contributes nothing: absent is not "no edge", but it
 * is not an open one either, and the failure it can have is one more order, never a hidden red. An unreadable edge list (`null`) is the same.
 * @param pr the pull request whose rows are read
 * @param openRows the open rows the edges are read from
 * @param rowsRepo the repository `openRows` are rows of, as `withWaitingEdges` takes it
 */
function openEdgesOf(pr: any, openRows: any[], rowsRepo?: string): number[] {
  const byNumber = new Map(openRows.map((row) => [Number(row?.number), row]));
  const edges = rowsNamedBy(pr, rowsRepo).flatMap(({ row }) => openBlockersOf(byNumber.get(row) ?? null) ?? []);
  return [...new Set(edges)].sort((a, b) => a - b);
}

function remember(path: string, before: Record<string, any>, after: Record<string, string>) {
  const kept = Object.fromEntries(Object.entries(after).slice(-PR_WAITS_KEPT));
  if (JSON.stringify(kept) === JSON.stringify(before)) return;
  writeKept(path, kept);
}

function writeKept(path: string, kept: Record<string, string>) {
  try {
    writeJsonObject(path, kept);
  } catch (err: any) {
    process.stderr.write(`pr-waits: could not write ${path} (${String(err?.message ?? err).split("\n")[0]}) -- a wait is remembered for this tick only.\n`);
  }
}
