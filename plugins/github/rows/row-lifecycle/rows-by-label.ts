import type { SelectedRow } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { ClaimedRow, LabelledRead as Ask, RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { LabelName, RefusedRunOutput } from "../index.types.ts";
import { GRAPHQL_POOL_PROBE } from "../pool-probes/graphql-pool-probe.ts";
import { presentedRows } from "../present-row.ts";
import type { ByLabelAnswer, CollectedRows, RowNumberRead } from "./index.types.ts";
import type { ClaimPoolArguments, CollectPageArguments, NextPageCursor, NoteRefusalArguments, Pool, ReadClaimedRowsArguments, RefusableRead, RefusalMemory, RunFailureDetails } from "./rows-by-label.types.ts";

/** A GraphQL connection page is 100 at most; this many pages is the most one read walks before it says it is cut short. */
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

/**
 * What the first refusal for a limit said, for the life of this process -- ONE for every read, not one per read: the limit is a property of
 * the account's resource and not of the question, so the open rows' read being refused says the closed rows' read will be, and asking it
 * anyway is the multiplication this exists to stop.
 */
const refusalMemory: RefusalMemory = { refusal: null };

/** For a test: a fresh process. */
export function forgetRefusedReads(): void {
  refusalMemory.refusal = null;
}

const stderrLine = (line: string): void => { process.stderr.write(`${line}\n`); };

/**
 * Is this argv one of this reader's reads? For a caller that folds repeated row reads in one claim (`row-claim.ts`'s `readsOnce`).
 * @param arguments_ the arguments of one `gh` call
 */
export function isRowsByLabelRead(arguments_: readonly string[]): boolean {
  return arguments_[0] === "api" && arguments_[1] === "graphql" && arguments_.some((argument) => argument.startsWith("query=") && argument.includes("labels:[$label]"));
}

const textOf = (error: unknown): string => {
  const { message = "", stderr = "", stdout = "" } = (error ?? {}) as RunFailureDetails;
  return `${message}\n${String(stderr)}\n${String(stdout)}`;
};

const isLimitRefusal = (error: unknown): boolean => /rate limit/i.test(textOf(error));

/** The fields a claim comparison reads, in the connection's shape. */
const CLAIMED_SELECT = "number body labels(first:50){nodes{name}} blockedBy(first:50){nodes{number}}";

/**
 * EVERY OPEN ROW THAT IS `in-progress`, with body, labels and `blockedBy` edges, in the shape `gh issue list --json` gave -- so the
 * comparisons that read it did not change. Throws when the list could not be read whole.
 * @param reads the read's runner, and optionally its repository and log line writer
 * @param reads.run the runner the read is made with
 * @param reads.repo the repository as `owner/name`; none reads the working one
 * @param reads.log where a refusal's line is written; stderr when none
 * @param claim the claim's pool and label
 * @param claim.pool what core knows of GitHub's rate-limit answers
 * @param claim.claimLabel the label that marks a row as claimed
 */
export function readClaimedRows({ run, repo, log }: ReadClaimedRowsArguments, { pool, claimLabel }: ClaimPoolArguments): ClaimedRow[] {
  const nodes = readRowsByLabel({ label: claimLabel, state: "OPEN", select: CLAIMED_SELECT, run,
    ...(repo !== undefined && { repo }), ...(log !== undefined && { log }) }, pool);
  return nodes.map((node) => ({
    number: Number(node.number), body: String(node.body ?? ""),
    labels: (node.labels?.nodes ?? []).map((label: LabelName) => ({ name: String(label.name) })),
    blockedBy: { nodes: (node.blockedBy?.nodes ?? []).map((edge: RowNumberRead) => ({ number: Number(edge.number) })) },
  }));
}

/**
 * THE ROWS of one tracker in `state` that carry `label`, each as the `select` asked, or a THROW when they could not be read whole. A failed read never answers `[]`: "could not read who holds what" is not "nobody does".
 * It reads `repository.issues(labels:)`, a connection charged to the GraphQL points the gate budgets, because `gh issue list --label` sends a search with a far smaller allowance that a refused search can spend while points are left.
 * The `run` it is handed carries the timeout, the memo and the call census, so nothing here spawns `gh`.
 *
 * @param ask `select` is the node selection; `newest` bounds the read to the newest rows instead of refusing a long population
 * @param pool what core knows of GitHub's rate-limit answers
 */
export function readRowsByLabel<Row = SelectedRow>(ask: Ask, pool: Pool): Row[] {
  const { run, log } = ask;
  return readUnlessRefused({ what: `${ask.state} rows labelled ${ask.label}`, run, pool, ...(log !== undefined && { log }), read: () => readPages<Row>(ask, run) });
}

/**
 * A population this reader cannot hold whole is refused, never compared in part: a missing row is a file nobody holds.
 * @param ask the read's label, state and selection
 * @param run the runner that makes each page's read
 */
function readPages<Row>(ask: Ask, run: Run): Row[] {
  const rows: Row[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const step: CollectedRows<Row> | NextPageCursor = collectPage(rows, { ask, run, after });
    if ("after" in step) after = step.after;
    else return step.rows;
  }
  throw new Error(`more than ${MAX_PAGES * PAGE_SIZE} rows labelled ${ask.label}: the list may be cut short`);
}

/** Adds the rows of the page of `ask` that starts `after` the cursor, read by `run`, to `rows`, and answers the `rows` the read is done with (the newest asked for, or all of them at the last page), or the `after` cursor of the next page. THROWS when the page is not a connection. */
function collectPage<Row>(rows: Row[], { ask, run, after }: CollectPageArguments): CollectedRows<Row> | NextPageCursor {
  const parsed: ByLabelAnswer<Row> | null = JSON.parse(run(pageArguments(ask, after)));
  const issues = parsed?.data?.repository?.issues;
  if (!Array.isArray(issues?.nodes)) throw new TypeError(`the rows labelled ${ask.label} did not come back as a connection: ${String(parsed?.errors?.[0]?.message ?? "no `data`")}`);
  rows.push(...presentedRows(issues.nodes));
  if (ask.newest !== undefined && rows.length >= ask.newest) return { rows: rows.slice(0, ask.newest) };
  return issues.pageInfo?.hasNextPage ? { after: String(issues.pageInfo.endCursor) } : { rows };
}

function pageArguments(ask: Ask, after: string | null): string[] {
  const [owner, name] = ask.repo === undefined ? ["{owner}", "{repo}"] : ask.repo.split("/");
  return ["api", "graphql", "-f", `query=${queryOf(ask)}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `label=${ask.label}`,
    ...(after === null ? [] : ["-F", `after=${after}`])];
}

function queryOf({ state, select, newest }: Pick<Ask, "state" | "select" | "newest">): string {
  const order = newest === undefined ? "" : ",orderBy:{field:CREATED_AT,direction:DESC}";
  const first = newest === undefined ? PAGE_SIZE : Math.min(newest, PAGE_SIZE);
  return "query($owner:String!,$name:String!,$label:String!,$after:String){repository(owner:$owner,name:$name){"
    + `issues(states:${state},labels:[$label],first:${first},after:$after${order}){pageInfo{hasNextPage endCursor} nodes{${select}}}}}`;
}

/**
 * ANY GRAPHQL LIST READ OF THE TICK, under the one refusal memory. A read refused for a limit is not asked again in the same process, because a retry is the load that keeps the limit spent. The gate's other connection reads (the closed rows owing an answer, the newest-updated closed rows)
 * are not by-label reads but spend the same account's resource, so one of them refused for a limit must stop the rest of the tick's asking and name the resource exactly as a
 * by-label read does. `read` is the call; a refusal that is not a limit is thrown on and remembered by nobody.
 *
 * @param attempt `what` names the rows in the line a refusal leaves
 */
export function readUnlessRefused<T>(attempt: RefusableRead<T>): T {
  if (refusalMemory.refusal !== null) throw new Error(`not asked again this tick: an earlier read was ${refusalMemory.refusal}`);
  return readNotingRefusal(attempt);
}

/** What `read` answers; a refusal for a limit that it throws is remembered, with `what` it read, `run`, `log` and `pool`, and thrown on all the same. */
function readNotingRefusal<T>({ what, run, log, read, pool }: RefusableRead<T>): T {
  try {
    return read();
  } catch (error) {
    if (isLimitRefusal(error)) noteRefusal({ what, run, error, log, pool });
    throw error;
  }
}

function noteRefusal({ what, run, error, log = stderrLine, pool }: NoteRefusalArguments): void {
  const first = textOf(error).split("\n").find((line) => line.trim() !== "")?.trim() ?? "";
  const reason = `refused for a rate limit on ${exhaustedResource(error, run, pool)}: ${first}`;
  refusalMemory.refusal = reason;
  log(`rows-by-label: the read of ${what} was ${reason}; no label read is asked again this tick, and the next tick asks`);
}

/**
 * WHICH RESOURCE WAS REFUSED, so the next one is diagnosed in one tick and not twenty minutes. The refusal text names an account or an
 * installation and never a resource, so the answer is read from the refused response's own `X-Ratelimit-Resource` when it carries one, and
 * otherwise from ONE follow-up read of the GraphQL pool, whose header names the pool that answered (`gh api rate_limit` is never asked: it
 * has reported a full pool during a total outage of that token).
 * An installation refused while its pool reads healthy is a secondary limit, and the probe's count is the evidence for it.
 * @param error the refusal that was thrown
 * @param run the runner that makes the follow-up read
 * @param pool what core knows of GitHub's rate-limit answers
 */
function exhaustedResource(error: unknown, run: Run, pool: Pool): string {
  if (/secondary rate limit/i.test(textOf(error))) return "secondary (the abuse limit, which no pool count shows)";
  const own = pool.fromResponse((error as RefusedRunOutput)?.stdout ?? null);
  if (own?.resource) return `${own.resource} (${own.remaining} of ${own.limit} left, named by the refused response)`;
  const probe = pool.fromResponse(pool.rawResponse(GRAPHQL_POOL_PROBE, run));
  if (probe === null) return "UNREADABLE (the refusal names an account, and the follow-up read of the GraphQL pool failed too)";
  if (/for installation ID \d+/.test(textOf(error)) && probe.remaining > 0) {
    return `a secondary limit: the installation was refused while its pool reads ${probe.remaining} of ${probe.limit} left`;
  }
  return `not ${probe.resource ?? "the graphql pool"}'s count (the probe read ${probe.remaining} of ${probe.limit} left): the refusal came from another resource, `
    + "search or secondary, which the message does not name";
}
