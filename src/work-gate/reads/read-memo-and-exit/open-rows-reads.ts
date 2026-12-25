/** The gate's reads of the open rows: the unconditional `issue list`, and the conditional read that is kept while the REST listing is unchanged. */
import { rows } from "../../../plugins/rows.ts";
import type { GhRun } from "../../index.types.ts";
import { REST_PAGE, restPages } from "./conditional-reads.ts";
import type { ConditionalReads } from "./conditional-reads.types.ts";
import { KEPT_READ_MAX_AGE_MS, readKept, said, saveKept } from "./kept-reads-store.ts";
import type { IssuePageInput, KeepListedRowsInput, OpenIssueListing, OpenRowsReadInput } from "./open-rows-reads.types.ts";

/** How many open rows `readOpenRows` asks the code host for (`openRowsOf`, once: `packaging/work-gate.test.ts` pins that the gate asks at this limit and asks once); a list that comes back this long may have been cut, and answers nothing a narrower list could be taken from. A drift between the two turns the fold off, which `work-gate.test.ts` (1a) reads. */
export const OPEN_ROWS_LIMIT = 500;

/**
 * The open rows, kept while the REST listing is the one they were read under. Nothing is asked of GraphQL on a tick where no row moved, and a row that
 * moved has the whole list asked again: `blockedBy` and `subIssuesSummary` are GraphQL's alone, so a changed row cannot be read any narrower.
 * @param options the run and the conditional reader of the read, one field each below
 * @param options.run how `gh` is run
 * @param options.conditional the conditional reader for the repository
 */
export function conditionalOpenRows({ run, conditional }: OpenRowsReadInput): any[] | null {
  const { dir, now, repo } = conditional;
  const listing = listingOf(conditional);
  const all = readKept(dir);
  const kept = all[repo]?.rows;
  const isKeptForListing = listing !== null && kept !== undefined && Array.isArray(kept.rows) && kept.signature === listing.signature && now - kept.readAt < KEPT_READ_MAX_AGE_MS;
  if (isKeptForListing) return kept.rows;
  const rows = readOpenRowsAsListed(run);
  keepListedRows({ dir, now, repo, all, listing, rows });
  return rows;
}

function listingOf(conditional: ConditionalReads): OpenIssueListing | null {
  const { repo } = conditional;
  try {
    return listOpenIssues(conditional);
  } catch (error) {
    process.stderr.write(`NOTE: the conditional read of ${repo}'s open rows failed (${said(error)}); read as the gate always has\n`);
    return null;
  }
}

function keepListedRows({ dir, now, repo, all, listing, rows }: KeepListedRowsInput): void {
  if (listing === null || rows === null) return;
  const named = new Set(rows.map((row) => row?.number));
  if (listing.numbers.every((number) => named.has(number))) saveKept(dir, { ...all, [repo]: { ...all[repo], rows: { signature: listing.signature, readAt: now, rows } } });
}

/**
 * The open ISSUES' numbers and `updated_at`, read page by page (pull requests, which this list also carries, are left out); `null` when every page was full, which may be a cut one.
 * @param conditional the conditional reader for the repository
 */
function listOpenIssues(conditional: ConditionalReads): OpenIssueListing | null {
  const stamps: string[] = [];
  let isWhole = false;
  restPages(conditional, (get) => {
    for (let page = 1; !isWhole && page <= OPEN_ROWS_LIMIT / REST_PAGE; page += 1) {
      isWhole = isLastPageInto({ stamps, get, repo: conditional.repo, page });
    }
  });
  return isWhole ? { numbers: stamps.map((stamp) => Number(stamp.split("@", 1)[0])), signature: stamps.join(",") } : null;
}

function isLastPageInto({ stamps, get, repo, page }: IssuePageInput): boolean {
  const answer = get(`repos/${repo}/issues?state=open&per_page=${REST_PAGE}&page=${page}`, (body) => {
    if (!Array.isArray(body)) throw new TypeError("the issue list was not a list");
    return { count: body.length, stamps: body.filter((issue) => issue.pull_request === undefined).map((issue) => `${issue.number}@${issue.updated_at}`) };
  });
  stamps.push(...answer.stamps);
  return answer.count < REST_PAGE;
}

/**
 * `readOpenRows` as the gate has always asked it: ONE `issue list`, whose literal `500` `packaging/work-gate.test.ts` pins.
 * The rows are asked once and filtered for each cause, so the read stays one `issue list`; `createdAt` and `subIssuesSummary` ride the same read.
 * @param run how `gh` is run
 */
export function readOpenRowsAsListed(run: GhRun): any[] | null {
  try {
    return rows().openRowsOf({ limit: OPEN_ROWS_LIMIT, fields: "number,title,labels,body,blockedBy,milestone,updatedAt,subIssuesSummary,createdAt", run });
  } catch (error) {
    process.stderr.write(`NOTE: the open rows could not be read (${said(error)}); read as refused\n`);
    return null;
  }
}
