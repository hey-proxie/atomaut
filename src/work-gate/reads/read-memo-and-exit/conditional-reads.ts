/** The gate's conditional (`ETag`) reads: the reader it makes for a repository, the REST pages it walks, and the count of the answers that were not modified. */
import { parseReply, readValidators, saveValidators } from "../../../trace/publish.ts";
import type { Ask } from "../../../trace/conditional-github-reads.types.ts";
import { conditionalGate, GATE_VALIDATORS_DIR, restConditionalOn } from "../../../gh/gh-conditional.ts";
import { stateEntryPath } from "../../../host/host-config.ts";
import { conditionalGetArgs } from "../../../ticket-port/conditional-reads.ts";
import { GH_READ_TIMEOUT_MS, ghWithin, repoNow } from "./gh-spawn.ts";
import { OPEN_PRS_FIRST_PAGE, OPEN_PRS_LIMIT } from "./open-pr-listing.ts";

/**
 * a11ign#5169, THE WIRING OF #5128: `readPrs` AND `readOpenRows` ASK GITHUB LESS WHEN `gate.restConditional` IS ON, and are what they always were when it is not.
 *
 * WHY THE LISTING IS REST. A GraphQL `pr list` is charged by the page and the connections each pull request carries (1 point at 20, 7 at 100, measured
 * 2026-10-05, above), and a REST list of the same repository is a conditional GET: its `ETag` comes back `304` when nothing in it changed, which GitHub does
 * not charge to the primary limit (documented, NOT measured here; the live hour is what says). The REST list carries only what CHANGES a pull request's
 * detail (its head sha and `updated_at`), so it decides which pull requests' detail must be asked again, and everything else is kept.
 *
 * WHAT IS KEPT IS THE GRAPHQL ANSWER, NOT THE REST ONE (`gate-conditional/kept-reads.json`, beside the validators), because the gate reads
 * `statusCheckRollup`, `reviewDecision` and `mergeStateStatus` and the REST list has none of them. Three of those do NOT move `updated_at`: a check
 * finishing, a re-run, and `main` moving under a pull request (the #2209 conflict). So a kept detail is trusted only while (1) its head and `updatedAt` are
 * unchanged, (2) no check in its rollup is still running (`withChecksPending`, the one reader of that meaning) and (3) it is under
 * `KEPT_READ_MAX_AGE_MS` old. A pull request that fails any is asked again. (3) is the one place the flag makes a reading LATER than it was: a conflict is
 * seen up to ten minutes after `main` moved, where it was seen on the next tick.
 *
 * NOTHING HERE IS ALLOWED TO MAKE A READ WORSE THAN THE FLAG-OFF ONE. Every failure (the REST call, its parse, a view, a store that will not read) is said
 * on stderr and answered by the read as it always was; a list that fills its page may be cut, so it is asked as it always was too; and an answer is
 * NEVER KEPT UNLESS IT AGREES WITH THE LISTING IT WAS VALIDATED AGAINST (open rows), or EMPTY (pull
 * requests). That is what lets the first-wave rehearsal (`readWithFirstWaveTogether`, which answers every call `[]`) run these readers without a `[]` ever
 * being kept in place of a list.
 */
export type ConditionalReads = { ask: Ask; dir: string; now: number; repo: string; };

/**
 * One GET of `path`, with the `If-None-Match` it is given. `-H` comes FIRST so the `gh` ledger (two words) counts the conditional reads apart (`api -H`).
 * Made through `ghWithin`, the one place this file spawns `gh`, so the read is cut at the same bound and the call-site ratchet (agent-org#826) holds no new spawn;
 * the arguments are the ticket port's (`conditionalGetArgs`), which is where a new call shape goes.
 * `gh` exits 1 on a 304, so a numeric exit status is an ANSWER to parse; a timeout or a failure to start (no status) is thrown as it is.
 * @param timeoutMs how long the call may run before it is cut
 */
export const ghAskWithin = (timeoutMs: number): Ask => {
  const run = ghWithin(timeoutMs, { stdio: "pipe" });
  return (path, etag) => {
    try {
      return parseReply({ stdout: run(conditionalGetArgs(path, etag)), stderr: "", path, sent: etag });
    } catch (error) {
      return answerOfRefusal(error, path, etag);
    }
  };
};

function answerOfRefusal(error: unknown, path: string, etag: Parameters<Ask>[1]): ReturnType<Ask> {
  const { status, stdout, stderr } = error as { status?: unknown; stdout?: unknown; stderr?: unknown; };
  if (typeof status !== "number") throw error;
  return parseReply({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), path, sent: etag });
}

/**
 * What a test stands in for the marker, the state directory and `gh api`, so the gate's OWN selection of the conditional reader (`isGhRun`, through the
 * first wave's wrappers) can be walked without a host or a `gh`; `null` is the real one.
 */
let conditionalSource: ((repo: string | undefined) => ConditionalReads | null) | null = null;
export function useConditionalSource(source: ((repo: string | undefined) => ConditionalReads | null) | null): void {
  conditionalSource = source;
}

/**
 * The conditional reads for `repo` (`undefined` is the ambient one), or `null` when `gate.restConditional` is off: the marker is read WHEN A READ IS MADE, so
 * a tick sees one answer and a change lands on the next.
 * @param repo the repository, or `undefined` for the checkout's own
 */
export function conditionalFor(repo: string | undefined): ConditionalReads | null {
  if (conditionalSource !== null) return conditionalSource(repo);
  return restConditionalOn() ? { ask: ghAskWithin(GH_READ_TIMEOUT_MS), dir: stateEntryPath(GATE_VALIDATORS_DIR), now: Date.now(), repo: repo ?? repoNow() } : null;
}

/** How many REST reads this process asked and how many were answered `304`: the tick logs it, and the live hour's "304 share" is read from that line. */
const restReads = { asked: 0, notModified: 0 };
export const restReadsOfTick = () => ({ ...restReads });

export const REST_PAGE = 100;

/** What one `gh pr list` of a repository costs in GraphQL points, MEASURED 2026-10-05 (above): a first page of 20, and the full 100. */
const PR_LIST_POINTS = { firstPage: 1, full: 7 };
export const listPoints = (count: number) => (count > OPEN_PRS_FIRST_PAGE ? PR_LIST_POINTS.full : PR_LIST_POINTS.firstPage);

export type Listed = { number: number; headRefOid: string; updatedAt: string; };

/**
 * The open pull requests' head and `updatedAt`, from ONE REST page; `null` when the page is full, which may be a cut one.
 * @param conditional the conditional reader for the repository
 */
export function listOpenPrs(conditional: ConditionalReads): Listed[] | null {
  let listed: Listed[] = [];
  restPages(conditional, (get) => {
    listed = get(`repos/${conditional.repo}/pulls?state=open&per_page=${REST_PAGE}`, (body) => {
      if (!Array.isArray(body)) throw new Error("the pull request list was not a list");
      return body.map((pr) => ({ number: pr.number, headRefOid: pr.head.sha, updatedAt: pr.updated_at }));
    });
  });
  return listed.length >= OPEN_PRS_LIMIT ? null : listed;
}

/**
 * Runs `read` with a conditional GET over the kept validators, and writes them back (and counts the 304s) whether `read` finished or threw.
 * @param conditional the conditional reader, one field each below
 * @param conditional.ask asks GitHub for a path, with the validator it holds
 * @param conditional.dir the state directory the validators are kept in
 * @param conditional.now the clock in milliseconds
 * @param read reads the pages through `get`, which returns each page's answer reduced by its own function
 */
export function restPages({ ask, dir, now }: ConditionalReads, read: (get: (path: string, reduce: (body: any) => any) => any) => void): void {
  const held = readValidators(dir);
  const reader = conditionalGate({ held, ask, now });
  try {
    read(reader.read);
  } finally {
    countRestReads(reader.reads);
    saveValidators({ out: dir, held, now });
  }
}

function countRestReads(reads: ReturnType<typeof conditionalGate>["reads"]): void {
  restReads.asked += reads.asked;
  restReads.notModified += reads.notModified;
}
