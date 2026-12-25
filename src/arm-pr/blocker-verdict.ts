import { reads } from "./code-host-reads.ts";
import { closedRowReferences } from "./closed-rows.ts";
import type { RowReference } from "./closed-rows.types.ts";
import type { BlockerVerdict, BlockerVerdictOptions, ClosingRowsOptions, OpenBlockerReading, OpenBlockerVerdict, ReadOpenBlockersOptions } from "./blocker-verdict.types.ts";

/**
 * `#7`, or `owner/repo#7` when the row is not in the PR's own repository.
 * @param row the row this PR closes
 * @param row.repo the repository the row lives in
 * @param row.number the row's number in that repository
 * @param prRepository the repository the PR lives in
 */
const rowName = (row: RowReference, prRepository: string) => (row.repo === prRepository ? `closing row #${row.number}` : `closing row ${row.repo}#${row.number}`);

/**
 * #3544: THE ONE PLACE THE ARMING PATHS ASK "DOES A ROW THIS PR CLOSES STILL HAVE AN OPEN BLOCKER?" -- `arm-pr` and the
 * `auto-arm-sweep` both call it (`ejectionVerdict`'s shape, for its reason: neither door can queue what the other refuses).
 *
 * Measured 2026-10-04: #3507 (closing #3422) merged at 18:43:41Z although #3422 carried a native `blocked-by` edge on #3509,
 * whose own body warned that merging #3507 first would break the chairman's reply path. Nothing stopped it: the gate reads
 * `blockedBy` to shelve a CLAIM, and no arming path read it to hold a MERGE. Declared order is now enforced.
 *
 * EVERY closing row is read, so the message names each blocked row and each of its open blockers rather than the first.
 * `Closes: none` has no closing row and is `clear`. `cannot-ask` IS A REFUSAL TO ARM, as for an unreadable label list: a row
 * that cannot be read is not a row with no blocker. A definite block outranks an unreadable row, since it is the more useful
 * thing to say and the PR is refused either way.
 *
 * A blocker this same merge closes is not a wait, because the merge is its only exit, so refusing on it would deadlock. A blocker number belongs to its row's own repository, never the PR's.
 *
 * @param pr `run` is the caller's own `gh`, or absent: the code host runs it
 * @param pr.repo the string
 * @param pr.prBody the string or literal
 * @param pr.run `run` is the caller's own `gh`, or absent: the code host runs it
 */
export function blockerVerdict({ repo, prBody, run }: BlockerVerdictOptions): BlockerVerdict {
  if (typeof prBody !== "string") return { kind: "cannot-ask", why: "the PR body was not read, so the rows it closes are unknown" };
  const readings = readClosingRows({ repo, prBody, run });
  const blocked = readings.filter((reading) => reading.open !== null && reading.open.length > 0);
  if (blocked.length > 0) return openBlockerVerdict(blocked, repo);
  const unread = readings.filter((reading) => reading.open === null);
  if (unread.length === 0) return { kind: "clear" };
  return { kind: "cannot-ask", why: unread.map(({ row, failure }) => `could not read ${rowName(row, repo)}'s blocked-by edges: ${failure}`).join("; ") };
}

function openBlockerVerdict(blocked: ReturnType<typeof readClosingRows>, repository: string): OpenBlockerVerdict {
  const blockers = [...new Set(blocked.flatMap((reading) => reading.open ?? []))];
  // eslint-disable-next-line unicorn/prefer-default-parameters -- `open` is null only where the filter above removed the row, and `??` also covers null, which a default parameter does not
  const sentences = blocked.map(({ row, open }) => `${rowName(row, repository)} is blocked by open ${(open ?? []).map((n) => `#${n}`).join(", ")}`);
  return { kind: "open-blocker", blockers, why: `${sentences.join("; ")}. Declared order is enforced: it arms on the tick after `
      + `${blockers.length === 1 ? "that blocker closes" : "those blockers close"}` };
}

function readClosingRows({ repo, prBody, run }: ClosingRowsOptions) {
  const closing = closedRowReferences(prBody, repo);
  const closedTogether = new Set(closing.map((row) => `${row.repo}#${row.number}`));
  return closing.map((row) => {
    const reading = readOpenBlockers({ row, run });
    return { row, ...reading, open: reading.open?.filter((n) => !closedTogether.has(`${row.repo}#${n}`)) ?? null };
  });
}

/**
 * One `gh issue view` per row. `open` is `null` with the `failure` when the read threw, was not JSON, or carried no usable edge list.
 * @param args the closed row, and the runner
 * @param args.row the closed row, with the repository it lives in and its number
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 */
function readOpenBlockers({ row, run }: ReadOpenBlockersOptions): OpenBlockerReading {
  try {
    const open = reads.openBlockersOfRow({ repo: row.repo, number: row.number, run });
    return { open, failure: open === null ? "the API returned no complete blocked-by list" : null };
  } catch (error) {
    return { open: null, failure: (error as Error).message };
  }
}
