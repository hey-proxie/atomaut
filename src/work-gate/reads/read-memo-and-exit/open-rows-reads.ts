/** The gate's reads of the open rows: the unconditional `issue list`, and the conditional read that is kept while the REST listing is unchanged. */
import { rows } from "../../../plugins/rows.ts";
import { REST_PAGE, restPages } from "./conditional-reads.ts";
import type { ConditionalReads } from "./conditional-reads.types.ts";
import { KEPT_READ_MAX_AGE_MS, type KeptRepository, readKept, said, saveKept } from "./kept-reads-store.ts";

/** How many open rows `readOpenRows` asks the code host for (`openRowsOf`, once: `packaging/work-gate.test.ts` pins that the gate asks at this limit and asks once); a list that comes back this long may have been cut, and answers nothing a narrower list could be taken from. A drift between the two turns the fold off, which `work-gate.test.ts` (1a) reads. */
export const OPEN_ROWS_LIMIT = 500;

/**
 * The open rows, kept while the REST listing is the one they were read under. Nothing is asked of GraphQL on a tick where no row moved, and a row that
 * moved has the whole list asked again: `blockedBy` and `subIssuesSummary` are GraphQL's alone, so a changed row cannot be read any narrower.
 * @param options the run and the conditional reader of the read, one field each below
 * @param options.run how `gh` is run
 * @param options.conditional the conditional reader for the repository
 */
export function conditionalOpenRows({ run, conditional }: { run: (args: string[]) => string; conditional: ConditionalReads; }): any[] | null {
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

function listingOf(conditional: ConditionalReads): ReturnType<typeof listOpenIssues> {
  const { repo } = conditional;
  try {
    return listOpenIssues(conditional);
  } catch (cause) {
    process.stderr.write(`NOTE: the conditional read of ${repo}'s open rows failed (${said(cause)}); read as the gate always has\n`);
    return null;
  }
}

function keepListedRows({ dir, now, repo, all, listing, rows }: { dir: string; now: number; repo: string; all: Record<string, KeptRepository>; listing: ReturnType<typeof listOpenIssues>; rows: ReturnType<typeof readOpenRowsAsListed>; }): void {
  if (listing === null || rows === null) return;
  const named = new Set(rows.map((row) => row?.number));
  if (listing.numbers.every((number) => named.has(number))) saveKept(dir, { ...all, [repo]: { ...all[repo], rows: { signature: listing.signature, readAt: now, rows } } });
}

/**
 * The open ISSUES' numbers and `updated_at`, read page by page (pull requests, which this list also carries, are left out); `null` when every page was full, which may be a cut one.
 * @param conditional the conditional reader for the repository
 */
function listOpenIssues(conditional: ConditionalReads): { numbers: number[]; signature: string; } | null {
  const stamps: string[] = [];
  let whole = false;
  restPages(conditional, (get) => {
    for (let page = 1; page <= OPEN_ROWS_LIMIT / REST_PAGE && !whole; page += 1) {
      whole = issuePageInto({ stamps, get, repo: conditional.repo, page });
    }
  });
  return whole ? { numbers: stamps.map((stamp) => Number(stamp.split("@")[0])), signature: stamps.join(",") } : null;
}

function issuePageInto({ stamps, get, repo, page }: { stamps: string[]; get: Parameters<Parameters<typeof restPages>[1]>[0]; repo: string; page: number; }): boolean {
  const answer = get(`repos/${repo}/issues?state=open&per_page=${REST_PAGE}&page=${page}`, (body) => {
    if (!Array.isArray(body)) throw new Error("the issue list was not a list");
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
export function readOpenRowsAsListed(run: (args: string[]) => string): any[] | null {
  try {
    return rows().openRowsOf({ limit: OPEN_ROWS_LIMIT, fields: "number,title,labels,body,blockedBy,milestone,updatedAt,subIssuesSummary,createdAt", run });
  } catch (cause) {
    process.stderr.write(`NOTE: the open rows could not be read (${said(cause)}); read as refused\n`);
    return null;
  }
}
