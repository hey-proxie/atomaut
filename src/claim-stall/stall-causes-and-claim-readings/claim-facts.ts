/** Builds one claimed row's facts from its claim record, its pull requests and the git and label reads it can make, each read made at most once. */

import { resolve } from "node:path";
import { ownsPr } from "../../pulls/pr-ownership.ts";
import type { Claim } from "../../pulls/pr-ownership.types.ts";
import { claimRecordOf, type ClaimRecord } from "../../claims/claim-record.ts";
import { claimClock, commentMove, landedWork, sessionLabelAddedAt } from "./claim-dating.ts";
import { holderWorkAtRisk } from "./holder-work-at-risk.ts";
import { fileMove, newestOwnCommit, type HostReads } from "./git-reads.ts";
import type { ClaimFacts, ClaimInput, PullRequestLists } from "./claim-types.ts";

/**
 * One claimed row's facts, or `{ skip }` saying why it is NOT EVALUATED this tick -- a row with no claim record cannot say
 * when it was claimed. A skipped row is neither nudged nor released, and the caller SAYS so: silence about a claim it could not read would look like
 * a claim that was fine. Git that will not answer is not "no commits" either, but it is found when the fact is ASKED FOR (agent-org#1083), where
 * {@link readClaim} holds the row; the tick's own `movesOf` is the one reader that asks for every row, and names the row in `skipped`.
 *
 * The branch is the claim record's own (`Claimed-branch:`), so the gate needs no naming convention. Whether a pull request is
 * THIS row's is `ownsPr`'s answer, the same one for the open and the merged lookup (#3445): the work of #3390 merged on a branch it never claimed.
 *
 * One read of the row's label history serves both the merge's anchor and the clock's, so the seam is asked at most once per claim per tick.
 * @param input the claim's row, its claim record and the tick's lists of pull requests
 * @param io the git, filesystem and label reads the facts are made from
 */
export function claimFactsFrom(input: ClaimInput, io: HostReads): ClaimFacts | { skip: string; } {
  const record = claimRecordOf(input.comments);
  if (record === null) return { skip: `#${input.row} carries session:${input.session} but no claim record names when or where` };
  const prs = pullRequestsAcrossRepos(input);
  if (prs === null) {
    return { skip: `#${input.row}: the other tracked repository's open pull requests could not be read, so a holder with nothing built here cannot be told from one whose work is there` };
  }
  return factsOfClaim({ input, io, record, prs });
}

type FactsArgs = { input: ClaimInput; io: HostReads; record: ClaimRecord; prs: PullRequestLists; };

function factsOfClaim({ input, io, record, prs }: FactsArgs): ClaimFacts {
  const worktree = record.worktree === null ? null : resolve(input.repo, record.worktree);
  const dir = worktree !== null && io.exists(worktree) ? worktree : input.repo;
  const claimant = { row: input.row, branch: record.branch, session: input.session, soleHolder: input.sessionRows === 1,
    ...(input.trackerRepo === undefined ? {} : { trackerRepo: input.trackerRepo }) };
  const labelledAt = labelledAtOf(io, claimant);
  const { merged, held } = landedWork({ merged: prs.merged ?? [], claimant, record, io, labelledAt });
  const clock = claimClock({ record, input, io, labelledAt });
  const readers = readersOf({ input, io, dir, worktree, record, claimant, merged });
  return { ...identityFactsOf({ input, record, worktree, claimedAt: clock.at }), ...readers,
    ...pullRequestFactsOf({ input, record, claimant, prs, merged, held, clockHeld: clock.held }) };
}

function labelledAtOf(io: HostReads, claimant: Claim): () => number | null {
  let labelled: { at: number | null } | undefined;
  return (): number | null => (labelled ??= { at: sessionLabelAddedAt(io.labelEvents?.(claimant.row) ?? null, claimant.session) }).at;
}

type ReadersArgs = { input: ClaimInput; io: HostReads; dir: string; worktree: string | null; record: ClaimRecord; claimant: Claim; merged: ReturnType<typeof landedWork>["merged"]; };

function readersOf({ input, io, dir, worktree, record, claimant, merged }: ReadersArgs) {
  const { commit, push } = moveReadersOf(record.branch, io, dir);
  return { commit, push,
    file: once(() => (worktree !== null && io.exists(worktree) ? fileMove(io, worktree) : null)),
    work: once(() => holderWorkAtRisk(io, { worktree, branch: record.branch, repo: input.repo,
      ...(merged?.repoKey ? { merged: { repoKey: merged.repoKey, head: merged.headRefName, claimant } } : {}) })) };
}

type IdentityArgs = { input: ClaimInput; record: ClaimRecord; worktree: string | null; claimedAt: number; };

function identityFactsOf({ input, record, worktree, claimedAt }: IdentityArgs) {
  return { row: input.row, session: input.session, claimedAt, branch: record.branch, worktree,
    ...(input.title === undefined ? {} : { title: input.title }),
    comment: commentMove(input.comments, record, input.session) };
}

type PullRequestArgs = { input: ClaimInput; record: ClaimRecord; claimant: Claim; prs: PullRequestLists; merged: ReturnType<typeof landedWork>["merged"]; held: string | null; clockHeld: string | null; };

function pullRequestFactsOf({ input, record, claimant, prs, merged, held, clockHeld }: PullRequestArgs) {
  const ownPrs = prs.open.filter((p) => ownsPr(claimant, p) !== null);
  return { openPrs: ownPrs.length, mergedPr: mergedPrOf(merged), waiting: input.waiting, blockedBy: input.blockedBy,
    ...(input.waitKind === undefined ? {} : { waitKind: input.waitKind }),
    ownPrs, ...(record.nothing ? { nothing: true } : {}), ...(held === null ? {} : { mergedHeld: held }),
    ...(clockHeld === null ? {} : { clockHeld }) };
}

/**
 * The commit and push readers of one claim: the newest commit on the branch and on its remote, each read at most once (`once`), and both `null` for a
 * claim that names no branch.
 * @param branch the claim record's branch, or `null` when it names none
 * @param io the host's reads
 * @param dir the directory the reads run in
 * @returns the two readers
 */
function moveReadersOf(branch: string | null, io: HostReads, dir: string): { commit: ClaimFacts["commit"]; push: ClaimFacts["push"]; } {
  return { commit: branch === null ? () => null : once(() => newestOwnCommit(io.git, dir, branch)),
    push: branch === null ? () => null : once(() => newestOwnCommit(io.git, dir, `origin/${branch}`)) };
}

/**
 * The merged pull request as the facts record it: its number and the time it merged, with the repository and head it came in when it had them.
 * @param merged the merged pull request landedWork found, or `null` when none landed
 * @returns the record's mergedPr, or `null`
 */
function mergedPrOf(merged: ReturnType<typeof landedWork>["merged"]): ClaimFacts["mergedPr"] {
  if (merged === null) return null;
  return { number: merged.number, mergedAt: Date.parse(String(merged.mergedAt)), ...(merged.repoKey ? { repoKey: merged.repoKey } : {}),
    ...(merged.headRefName ? { head: merged.headRefName } : {}) };
}
/**
 * `read`, run at most once: the second ask is the first's answer. A read that THROWS is not remembered (the next ask runs it again), so a refused
 * read is never mistaken for an answer. Scoped to ONE row's facts and so to one tick: `performRelease`'s fresh re-read goes through
 * {@link holderWorkAtRisk} itself and never through a memo, which is what makes it a re-read.
 * @template T @param {() => T} read @returns {() => T}
 */
export function once<T>(read: () => T): () => T {
  let held: { value: T } | undefined;
  return () => (held ??= { value: read() }).value;
}

/**
 * (#3075) THE PULL REQUESTS A ROW'S WORK CAN BE IN, from every tracked code repository, by the ONE function every reader of "has this row got a pull
 * request" goes through: (8)'s `canRelease`, `pr-owned`, the second reading's guard, the gone-holder release and the merged release (10) all read
 * `facts.openPrs`, `facts.ownPrs` and `facts.mergedPr`, and all three are built from what this returns. `#3039`'s code was in `a11ign/agent-org`, its pull
 * request approved there, and the claim was released as "holds nothing built" because only THIS repository's list was read.
 *
 * `null` when an OPEN list could not be read, and the caller skips the claim: a read that could not be made is not a count of zero, and "zero" is what
 * (8) and the stalled release act on. A MERGED list only ever supplies positive evidence (the release (10) needs a hit), so one that is missing costs a
 * release and cannot cause one: the lists that WERE read are used, and it is `null` only when none was.
 * @param input @returns {{ open: OpenPr[], merged: MergedPr[] | null } | null}
 */
function pullRequestsAcrossRepos(input: ClaimInput): PullRequestLists | null {
  const { elsewhere } = input;
  if (elsewhere === undefined) return { open: input.openPrs, merged: input.mergedPrs };
  if (elsewhere.open === null) return null;
  const merged = input.mergedPrs === null && elsewhere.merged === null ? null : [...(input.mergedPrs ?? []), ...(elsewhere.merged ?? [])];
  return { open: [...input.openPrs, ...elsewhere.open], merged };
}
