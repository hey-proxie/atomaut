/**
 * Split out of `src/claim-stall/stall-causes-and-claim-readings.ts` so every part stays within 500 lines (max-lines burndown, module 37 declarations).,Moved: ClaimFacts, ClaimInput, ElsewherePrs, GitRun, HostReads, INTERRUPTED_TEXT, MAX_PATHS_STAT, MINUTE_MS, MergedPr, OpenPr, STALL_INTERVAL_MS, THRASH_TEXT, Unreadable, branchAtRisk, claimClock, claimFactsFrom, combined, commentMove, fileMove, holderWorkAtRisk, isHolderProse, landedWork, mergedPrOf, moveReadersOf, mustGit, newerOf, newestMergedAfter, newestOwnCommit, once, prMention, pullRequestsAcrossRepos, sessionLabelAddedAt, unmetWaitingFor, workAtRisk, workAtRiskInPrRepo, worktreeAtRisk, worktreesListed. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { resolve } from "node:path";
import { CLAIM_RECORD_MARKER } from "../claim-labels.ts";
import { decidedBy } from "../decided-by.ts";
import { SESSION_PREFIX } from "../project-vocabulary.ts";
import { subjectMention } from "../review-attribution.ts";
import type { DeclarationReading } from "../worker-state.ts";
import { ownsPr } from "../pr-ownership.ts";
import type { LabelEvent } from "../claim-provenance.ts";
import { cloneOfKey, type CloneAnswer } from "../clone-of-key.ts";
import { parseWaits, conditionHolds, isItemWait, type RefFact } from "../wait-condition.ts";
import { claimRecordOf, type RowComment, type ClaimRecord } from "../claim-record.ts";

export const MINUTE_MS = 60_000;

/**
 * N: how long a claim may sit with nothing moving before it is nudged, and how long after the nudge before it is
 * released. ONE FIGURE FOR BOTH, because the second reading is the same question asked again.
 *
 * MEASURED, NOT CHOSEN (2026-09-25, read from GitHub by `worker-capture`; the method is in the pull request that
 * shipped this, and the numbers below are a reading at a moment, so re-derive before quoting):
 *   POPULATION  297 rows that LANDED (closed by a merged pull request) and carry a claim record before that PR, claimed
 *               2026-09-18T23:58Z .. 2026-09-25T13:43Z. From `gh api graphql` `pullRequests(states: MERGED)` over the newest
 *               400 (`closingIssuesReferences` or a `Closes #n` in the body) and `gh issue list --state closed --limit 700`.
 *   THE GAP     for each row, the LONGEST interval between consecutive events from the claim to the PR's creation, the
 *               events being the claim record, a commit (`committedDate`), a row comment by the account that wrote the claim
 *               record, and the PR itself. A worktree file's mtime is not retained after a merge, so it is NOT in this
 *               history: it can only SHORTEN a gap, which makes 120 minutes from these four the conservative figure (the
 *               nudge fires later, never earlier).
 *   RESULT      p50 9 min, p75 15, p90 26, p95 48 min. The largest gap on an ordinary row is 51 minutes; then NOTHING until
 *               264, and 13 rows above it (264 .. 962 minutes). 120 minutes sits at the 95.6th percentile: 284 of 297 rows
 *               at or below it. Ten of the thirteen above it are rows `ceo`'s 2026-09-25 ruling on the stalled sweep names as
 *               built, unpushed and idle (nine) or is the row that started it (#2407); the other three (#2181, #2223, #2451) were
 *               not examined.
 * WHAT THIS DOES NOT PROVE: that 120 is right for a slower regime. The population is one week of a fast one, and it is
 * rows that LANDED, so a row that stalled and was released never appears in it.
 */
export const STALL_INTERVAL_MS = 120 * MINUTE_MS;

/**
 * What Claude Code prints, as the last line of a turn's output, when the process under it was killed mid-tool. Quoted
 * from #2470's own measurement at 2026-09-25T12:01Z -- "Every session mid-tool came back showing 'Interrupted · What
 * should Claude do instead?' and `herdr agent list` reported it `idle`". NOT SEEN LIVE BY THE AUTHOR OF THIS FILE: no
 * pane was interrupted while it was written, so the needle is the row's quotation and the first real interruption is
 * either matched by it or is a defect to report.
 */
export const INTERRUPTED_TEXT = "Interrupted · What should Claude do instead?";

/**
 * What Claude Code prints when its OWN autocompact "rapid refill breaker" trips: the context refilled to the limit
 * within 3 turns of a compaction, 3 times in a row, so it stops the turn itself with this message instead of
 * compacting a fourth time (#2743's incident: worker-2623, 139 compactions, 5.4 hours, to a human's manual
 * interruption -- no code-level stop). EXTRACTED 2026-09-28 from the shipped binary itself
 * (`strings ~/.local/share/claude/versions/<version> | grep -A1 autocompact_thrashing`, the literal `apiError` code
 * and its message), not guessed. Anchored to the OPENING CLAUSE, not the full sentence: the message is long enough
 * to WRAP across several terminal lines and a single full-sentence needle (as {@link INTERRUPTED_TEXT} uses) would
 * never match any one of them. NOT SEEN LIVE: three attempts to force a real one (2026-09-28) were each cut off by
 * an unrelated safety classifier flagging the rapid mechanical repeated-file-read pattern as `[cyber]` before
 * compaction could thrash three times in a row; the needle is the shipped string and the first real thrash is
 * either matched by it or is a defect to report.
 */
export const THRASH_TEXT = "Autocompact is thrashing:";

/**
 * One process run, WITHOUT a throw: the status decides what an answer MEANS (`rev-parse --verify` exits 1 for "no such ref", which is an answer, and anything else is "could not ask", which is not one).
 */
export type GitRun = (dir: string, args: string[]) => { status: number | null, out: string };

/**
 * `cloneOf` (#3453) is the seam for WHERE A KEYED REPOSITORY'S CLONE LIVES; absent, it is `host.json`'s declaration ({@link cloneOfKey}).
 * `labelEvents` (#4789) is the row's `labeled`/`unlabeled` history, `null` for a read that could not be made; absent, the caller does not
 * date the session label and a merge counts from the claim record alone, as it did before.
 */
export type HostReads = { git: GitRun, exists: (path: string) => boolean, mtime: (path: string) => number | null, cloneOf?: (key: string) => CloneAnswer,
  labelEvents?: (row: number) => LabelEvent[] | null };

/** A read that could not be made. NEVER an absence: "no commit" is `null`, "could not ask git" is this. */
export class Unreadable extends Error {}

/** How many changed paths a worktree's mtime reading looks at: an untracked build directory must not cost the tick. */
const MAX_PATHS_STAT = 400;

/**
 * Everything the reading knows about ONE claimed row. The four git facts (`commit`, `push`, `file`, `work`) are THUNKS that {@link claimFactsFrom} MEMOISES, so a row costs only the reads its reading asks for, each at most once per tick (agent-org#1083): a row an open pull request owns costs no git at all, a row that is plainly moving (a comment or a commit inside N) costs no `git status`, and a tick pays for a worktree only when the cheap signals already say it has been quiet. A thunk that throws {@link Unreadable} is not cached, and {@link readClaim} turns it into `holding`. `nothing` (#3407): the claim names no git object on purpose, so it can be nudged and never released
 */
export type ClaimFacts = { row: number, title?: string, session: string, claimedAt: number, branch: string | null, worktree: string | null, comment: number | null, commit: () => number | null, push: () => number | null, file: () => number | null, work: () => ReturnType<typeof workAtRisk>, openPrs: number, mergedPr: { number: number, mergedAt: number, repoKey?: string, head?: string } | null, waiting: string | null, blockedBy: number[], waitKind?: string | null, ownPrs?: import("../idle-claimant.ts").IdlePr[], nothing?: boolean, declared?: DeclarationReading, mergedHeld?: string, clockHeld?: string, };

/**
 * #1281 (class `row-not-finishable`): THE `Waiting-for:` A CLAIM WOULD BE TAKEN ON, read as `waitingForOf` reads it for a holder -- a line of the row's body whose
 * condition `conditionHolds` says is `false`. A release on an unmet wait does not hold if the same wait is accepted again at the next claim, so the claim asks
 * the question the gate's release did. `readRef` is the reader of one referenced item's state (`null` when it could not be read) and `repo` the tracker the
 * row is in, which a bare `#n` of the line names. An UNKNOWN condition (`null`: an unread reference, `manual`, a line outside the grammar) is NOT unmet: a failed
 * read never refuses a claim. A met condition is not refused, so the row is claimable the tick it becomes true.
 * @param body @param {string} repo @param {(ref: { repo: string, number: number }) => RefFact | null} readRef @returns {string | null} the unmet line's text
 */
export function unmetWaitingFor(body: string | null, repo: string, readRef: (ref: { repo: string; number: number; }) => RefFact | null): string | null {
  for (const wait of parseWaits(body).filter(isItemWait)) {
    const fact = readRef({ repo: wait.repo ?? repo, number: wait.number });
    if (fact !== null && conditionHolds(wait, { items: { [wait.key]: fact } }) === false) return wait.text;
  }
  return null;
}

export type OpenPr = import("../idle-claimant.ts").IdlePr & { headRefName?: string, title?: string };

export type MergedPr = { number: number, headRefName?: string, mergedAt?: string, title?: string, labels?: ({ name?: string } | string)[] };

/**
 * the OTHER tracked code repositories' lists (#3075), each member tagged with the `repoKey` it came from. `open: null` is a read that was refused, and is never "none open".
 */
export type ElsewherePrs = { open: OpenPr[] | null, merged: MergedPr[] | null };

/**
 * `openPrs` and `mergedPrs` are the HOME repository's; `elsewhere` is absent for a project with one code repository; `trackerRepo` is the home repository's `owner/repo`, which a pull request title's reference names (`ownsPr`'s third rung); `sessionRows` is how many claimed rows the session holds, and its label (the fourth rung) counts only for a session holding one
 * `now` (#612) is the tick's time, and with `intervalMs` (the stall interval, as `readClaim`'s context has it) it decides whether the claim record is old enough that the session label's time could be
 * the later start: absent, the caller does not date the clock and `claimedAt` is the record's, as it was before.
 */
export type ClaimInput = { row: number, title?: string, session: string, waiting: string | null, blockedBy: number[], comments: RowComment[], openPrs: OpenPr[], mergedPrs: MergedPr[] | null, elsewhere?: ElsewherePrs, repo: string, trackerRepo?: string, sessionRows?: number, waitKind?: string | null, now?: number, intervalMs?: number };

/**
 * One claimed row's facts, or `{ skip }` saying why it is NOT EVALUATED this tick -- a row with no claim record cannot say
 * when it was claimed. A skipped row is neither nudged nor released, and the caller SAYS so: silence about a claim it could not read would look like
 * a claim that was fine. Git that will not answer is not "no commits" either, but it is found when the fact is ASKED FOR (agent-org#1083), where
 * {@link readClaim} holds the row; the tick's own `movesOf` is the one reader that asks for every row, and names the row in `skipped`.
 *
 * The branch is the claim record's own (`Claimed-branch:`), so the gate needs no naming convention. Whether a pull request is
 * THIS row's is `ownsPr`'s answer, the same one for the open and the merged lookup (#3445): the work of #3390 merged on a branch it never claimed.
 *
 * @param input @param {HostReads} io @returns {ClaimFacts | { skip: string }}
 */
export function claimFactsFrom(input: ClaimInput, io: HostReads): ClaimFacts | { skip: string; } {
  const record = claimRecordOf(input.comments);
  if (record === null) return { skip: `#${input.row} carries session:${input.session} but no claim record names when or where` };
  const prs = pullRequestsAcrossRepos(input);
  if (prs === null) {
    return { skip: `#${input.row}: the other tracked repository's open pull requests could not be read, so a holder with nothing built here cannot be told from one whose work is there` };
  }
  const worktree = record.worktree === null ? null : resolve(input.repo, record.worktree);
  const dir = worktree !== null && io.exists(worktree) ? worktree : input.repo;
  const branch = record.branch;
  const claimant = { row: input.row, branch, session: input.session, soleHolder: input.sessionRows === 1,
    ...(input.trackerRepo === undefined ? {} : { trackerRepo: input.trackerRepo }) };
  const ownPrs = prs.open.filter((p) => ownsPr(claimant, p) !== null);
  // ONE read of the row's label history serves both the merge's anchor and the clock's: the seam is asked at most once per claim per tick
  let labelled: { at: number | null } | undefined;
  const labelledAt = (): number | null => (labelled ??= { at: sessionLabelAddedAt(io.labelEvents?.(claimant.row) ?? null, claimant.session) }).at;
  const { merged, held } = landedWork({ merged: prs.merged ?? [], claimant, record, io, labelledAt });
  const clock = claimClock({ record, input, io, labelledAt });
  const { commit, push } = moveReadersOf(branch, io, dir);
  return { row: input.row, session: input.session, claimedAt: clock.at, branch, worktree,
    ...(input.title === undefined ? {} : { title: input.title }),
    comment: commentMove(input.comments, record, input.session),
    commit, push,
    file: once(() => (worktree !== null && io.exists(worktree) ? fileMove(io, worktree) : null)),
    work: once(() => holderWorkAtRisk(io, { worktree, branch, repo: input.repo,
      ...(merged?.repoKey ? { merged: { repoKey: merged.repoKey, head: merged.headRefName, claimant } } : {}) })),
    openPrs: ownPrs.length,
    mergedPr: mergedPrOf(merged),
    waiting: input.waiting, blockedBy: input.blockedBy,
    ...(input.waitKind === undefined ? {} : { waitKind: input.waitKind }),
    ownPrs, ...(record.nothing ? { nothing: true } : {}), ...(held === null ? {} : { mergedHeld: held }),
    ...(clock.held === null ? {} : { clockHeld: clock.held }) };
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
function pullRequestsAcrossRepos(input: ClaimInput): { open: OpenPr[]; merged: MergedPr[] | null; } | null {
  const { elsewhere } = input;
  if (elsewhere === undefined) return { open: input.openPrs, merged: input.mergedPrs };
  if (elsewhere.open === null) return null;
  const merged = input.mergedPrs === null && elsewhere.merged === null ? null : [...(input.mergedPrs ?? []), ...(elsewhere.merged ?? [])];
  return { open: [...input.openPrs, ...elsewhere.open], merged };
}

/**
 * THE ONE PREDICATE for whether the holder holds work that exists nowhere else, for the gate's readings AND `performRelease`'s fresh re-read (which
 * would otherwise be blind in the same place, and so could not catch what the gate missed): {@link workAtRisk} on the claim record's tree, and, when
 * the merged pull request is in ANOTHER tracked repository, {@link workAtRiskInPrRepo} too.
 * @returns
 */
export function holderWorkAtRisk(io: HostReads, { merged, ...home }: {
        worktree: string | null; branch: string | null; repo: string;
        merged?: { repoKey: string; head?: string; claimant: import("../pr-ownership.ts").Claim; };
    }): ReturnType<typeof workAtRisk> {
  const here = workAtRisk(io, home);
  if (merged === undefined) return here;
  const there = workAtRiskInPrRepo(io, merged);
  return combined([here, there], there.trees);
}

function worktreeAtRisk(io: HostReads, worktree: string): ReturnType<typeof workAtRisk> {
  const dirty = mustGit(io.git, worktree, ["status", "--porcelain", "--untracked-files=all"])
    .split("\n").filter((line) => line.trim() !== "").length;
  const unpushed = Number(mustGit(io.git, worktree, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).trim());
  return { state: dirty > 0 || unpushed > 0 ? "at-risk" : "none", dirty, unpushed };
}

function branchAtRisk(io: HostReads, { branch, repo }: { branch: string | null; repo: string; }): ReturnType<typeof workAtRisk> {
  if (branch === null) return { state: "none", dirty: 0, unpushed: 0 };
  const ref = io.git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (ref.status === 1) return { state: "none", dirty: 0, unpushed: 0 };
  if (ref.status !== 0) throw new Unreadable(`git rev-parse refs/heads/${branch} exited ${ref.status}`);
  const unpushed = Number(mustGit(io.git, repo, ["rev-list", "--count", `refs/heads/${branch}`, "--not", "--remotes"]).trim());
  return { state: unpushed > 0 ? "at-risk" : "none", dirty: 0, unpushed };
}

/**
 * THE WORK THE HOLDER HOLDS IN THE REPOSITORY A MERGED PULL REQUEST WAS IN. #3390's claim named a branch in THIS repository and its work was a
 * worktree of the `a11ign/agent-org` clone on another branch, so a read of the claim record's tree alone saw a clean, untouched one and would have
 * released a holder with a follow-up dirty or unpushed THERE. The trees read are the clone's worktrees on a branch `ownsPr` says is the holder's (the
 * claimed branch, one ending `-<row>`) or on the merged pull request's own head: the test the pull request itself was found by, not a naming convention.
 *
 * FAILS TOWARD REFUSING, as {@link workAtRisk} does: no declared clone, a clone that cannot be listed, or a tree that cannot be read is `unknown`, never
 * "no worktree, so nothing to lose". A clone that LISTED and holds no tree of the holder's is `none`, which is an answer.
 * @returns
 */
export function workAtRiskInPrRepo(io: HostReads, { repoKey, head, claimant }: { repoKey: string; head?: string; claimant: import("../pr-ownership.ts").Claim; }): ReturnType<typeof workAtRisk> {
  const found = (io.cloneOf ?? cloneOfKey)(repoKey);
  if ("refusal" in found) return { state: "unknown", dirty: 0, unpushed: 0, why: `no clone of \`${repoKey}\` to read (${found.refusal})`, trees: [] };
  const listed = io.git(found.clone, ["worktree", "list", "--porcelain"]);
  if (listed.status !== 0) {
    return { state: "unknown", dirty: 0, unpushed: 0, why: `\`git worktree list\` in ${found.clone} exited ${listed.status}`, trees: [] };
  }
  const holders = worktreesListed(listed.out)
    .filter((t) => t.branch !== null && ((head !== undefined && t.branch === head) || ownsPr(claimant, { headRefName: t.branch }) !== null));
  const reads = holders.map((t) => ({ path: t.path, ...workAtRisk(io, { worktree: t.path, branch: t.branch, repo: found.clone }) }));
  return combined(reads.map((r) => ({ ...r, why: r.why === undefined ? undefined : `${r.path}: ${r.why}` })), holders.map((t) => t.path));
}

/**
 * Several readings as one: `unknown` outranks `at-risk` outranks `none`, the counts add, and the trees that were READ ride along so a live reading can
 * name them.
 * @param readings @param {string[]} [trees] @returns {ReturnType<typeof workAtRisk>}
 */
function combined(readings: ReturnType<typeof workAtRisk>[], trees: string[] = []): ReturnType<typeof workAtRisk> {
  const unknown = readings.find((r) => r.state === "unknown");
  const dirty = readings.reduce((n, r) => n + r.dirty, 0);
  const unpushed = readings.reduce((n, r) => n + r.unpushed, 0);
  if (unknown !== undefined) return { state: "unknown", dirty, unpushed, ...(unknown.why === undefined ? {} : { why: unknown.why }), trees };
  return { state: dirty > 0 || unpushed > 0 ? "at-risk" : "none", dirty, unpushed, trees };
}

/**
 * WHETHER THE HOLDER HOLDS WORK THAT EXISTS NOWHERE ELSE -- one predicate for the stall's keep-work (7), the blocked
 * release (8) and the merged release (10), because "the same reading" was the row's own instruction.
 *
 *   dirty     a file in the worktree that git would not lose to a checkout
 *   unpushed  a commit reachable from HEAD and from NO remote-tracking ref -- exactly "exists nowhere else", where "ahead
 *             of origin/main" would call a pushed branch unpushed
 *
 * `unknown` is a third answer and never `none`: git that will not answer is not a clean tree, and the callers that RELEASE
 * refuse on it. No worktree and no local branch is `none` -- there is nothing on this host to lose.
 *
 * IT ASSUMES A MERGE KEEPS THE BRANCH'S COMMITS reachable from `origin/main` (a MERGE COMMIT, which is what this repository's merge queue
 * makes -- read live at the first run: the merged branches of #2220 and #2188 both read `none`). A SQUASH-merging repository would leave the
 * branch's commits on no remote once its remote branch is pruned, and the merged release would read `at-risk` and never fire.
 *
 * @param io the HostReads
 * @param where `repo` is any checkout of the repository
 * @param where.worktree the string or literal
 * @param where.branch the string or literal
 * @param where.repo `repo` is any checkout of the repository
 * @returns
 */
export function workAtRisk(io: HostReads, { worktree, branch, repo }: { worktree: string | null; branch: string | null; repo: string; }): { state: "none" | "at-risk" | "unknown"; dirty: number; unpushed: number; why?: string; trees?: string[]; } {
  try {
    if (worktree !== null && io.exists(worktree)) return worktreeAtRisk(io, worktree);
    return branchAtRisk(io, { branch, repo });
  } catch (err) {
    if (!(err instanceof Unreadable)) throw err;
    return { state: "unknown", dirty: 0, unpushed: 0, why: err.message };
  }
}

/**
 * The worktrees `git worktree list --porcelain` names, each with its branch (`null` for a detached or bare one: a detached HEAD names no pull request,
 * so no test can say whose it is, and it is not read).
 * @param out @returns {{ path: string, branch: string | null }[]}
 */
function worktreesListed(out: string): { path: string; branch: string | null; }[] {
  return out.split(/\n\s*\n/).flatMap((block) => {
    const lines = block.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    if (path === undefined || lines.includes("bare")) return [];
    const ref = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length) ?? null;
    return [{ path, branch: ref === null ? null : ref.replace(/^refs\/heads\//, "") }];
  });
}

/**
 * The newest mtime (ms) among the paths a worktree has CHANGED, or `null` for a clean one or none that still exists.
 * {@link gitInvocation} is why it is safe to ask every tick: it never takes the index lock, so this read cannot manufacture the
 * "file change" it looks for.
 * @param io @param {string} dir @returns {number | null}
 * @param io.git the git
 * @param io.mtime the mtime
 */
export function fileMove({ git, mtime }: HostReads, dir: string): number | null {
  const out = mustGit(git, dir, ["status", "--porcelain", "--untracked-files=all", "-z"]);
  const entries = out.split("\0").filter((e) => e !== "");
  let newest = null;
  // A rename's second token is the OLD name, which is not a path that exists; a token without a status is skipped.
  for (const entry of entries.slice(0, MAX_PATHS_STAT).filter((token) => /^[ MADRCU?!]{2} /.test(token))) {
    const at = mtime(`${dir}/${entry.slice(3)}`);
    newest = newerOf(newest, at);
  }
  return newest;
}

/**
 * The newer of two mtimes: `at` when it is a time newer than `newest`, `newest` otherwise, so a read that gave no time
 * leaves the newest seen so far standing.
 * @param newest the newest time seen so far
 * @param at the time just read, when the read gave one
 * @returns the newer of the two
 */
function newerOf(newest: number | null, at: number | null): number | null {
  const newer = at !== null && (newest === null || at > newest);
  return newer ? at : newest;
}

/**
 * The commit time (ms) of the newest commit `ref` holds that `origin/main` does not, `null` when it holds none or `ref`
 * does not exist. A branch that is not ahead of main has no commit of its own, and its tip's date is main's, not a move.
 * @param git @param {string} dir @param {string} ref @returns {number | null}
 */
export function newestOwnCommit(git: GitRun, dir: string, ref: string): number | null {
  const exists = git(dir, ["rev-parse", "--verify", "--quiet", ref]);
  if (exists.status === 1) return null;
  if (exists.status !== 0) throw new Unreadable(`git rev-parse ${ref} in ${dir} exited ${exists.status}`);
  const out = mustGit(git, dir, ["log", "-1", "--format=%ct", `origin/main..${ref}`]).trim();
  return out === "" ? null : Number(out) * 1000;
}

/** @param git @param {string} dir @param {string[]} args @returns {string} */
function mustGit(git: GitRun, dir: string, args: string[]): string {
  const ran = git(dir, args);
  if (ran.status !== 0) throw new Unreadable(`git ${args.slice(0, 2).join(" ")} in ${dir} exited ${ran.status}`);
  return ran.out;
}

/**
 * When the claimant last commented on the row after the claim: a comment newer than the record that is not itself a record, and that is
 * EITHER by the claim record's own account OR marked `decided-by` the holder's own session. `null` for none.
 *
 * THE MARKER IS HOW A HOLDER'S COMMENT IS RECOGNISED WHEN THE ACCOUNTS DIFFER (agent-org#913, class `claimed-worker-stalled`, a11ign#4892): the claim
 * record is posted by the scheduler's account and the worker comments as the workers' account (#793), so the account test alone read no worker
 * comment as a move, and a worker whose whole deliverable was a comment was nudged and then released for work that had finished.
 *
 * KNOWN LIMIT, STATED: two sessions on one account (the workers' account, the leads' account) are one author. A comment by `product-manager`
 * on a row held by a leads-account seat therefore counts as a move by the ACCOUNT test, marker or not. That reads MORE movement than there is,
 * which fires the nudge later and never earlier -- the direction `STALL_INTERVAL_MS` already chose. A marker naming another session does not
 * COUNT by itself (it is not this holder's) but is not subtracted from the account test either: the role is a herdr workspace label and
 * need not be the session's name, so subtracting it could read a holder's own comment as silence.
 *
 * @param comments @param {ClaimRecord} record @param {string} session the claimant's session, the one the marker must name
 * @returns
 */
export function commentMove(comments: RowComment[], record: ClaimRecord, session: string): number | null {
  const later = comments.filter((comment) => isHolderProse(comment, record, session))
    .map((comment) => Date.parse(String(comment.createdAt ?? "")))
    .filter((at) => !Number.isNaN(at) && at > record.at);
  return later.length === 0 ? null : Math.max(...later);
}

function isHolderProse(comment: RowComment, record: ClaimRecord, session: string): boolean {
  const ownAccount = record.author !== null && comment.author?.login === record.author;
  if (!ownAccount && decidedBy(comment.body) !== session) return false;
  return !String(comment.body ?? "").includes(CLAIM_RECORD_MARKER);
}

/**
 * (#4789) THE MERGED PULL REQUEST THAT COUNTS AS THIS HOLDER'S LANDED WORK, anchored to when THIS session took the row and not only to the newest claim
 * record. A hand-started engineer writes no record, so the newest one is the PREVIOUS holder's, and a pull request that merged for that holder read as
 * the new one's work: a11ign#4524's `worker-4524` was released four minutes after its start for agent-org#562, merged ten hours before it.
 *
 * A merge counts only if it is after the record AND after the newest `labeled` event of `session:<session>`. The record is applied first (`fromRecord`), and
 * since that is the older anchor whenever a claim was made by `row-claim`, the label is only ever the stricter of the two for a hand start. A caller that
 * gives no `labelEvents` seam keeps the record alone; a seam that cannot answer, or an answer with no such event, gives `held`: the reason a merge that
 * counts from the record is NOT taken, which fails toward not releasing -- a release closes the holder's workspace, and the work is kept either way.
 * @returns
 */
function landedWork({ merged, claimant, record, io, labelledAt: labelledAtOf }: { merged: (MergedPr & { repoKey?: string; })[]; claimant: import("../pr-ownership.ts").Claim; record: ClaimRecord; io: HostReads; labelledAt: () => number | null; }): { merged: ReturnType<typeof newestMergedAfter>; held: string | null; } {
  const fromRecord = newestMergedAfter(merged, claimant, record.at);
  if (fromRecord === null || io.labelEvents === undefined) return { merged: fromRecord, held: null };
  const labelledAt = labelledAtOf();
  if (labelledAt === null) {
    return { merged: null, held: `${prMention(fromRecord.number, fromRecord.repoKey)} merged after the claim record, but when ${SESSION_PREFIX}${claimant.session} was added to #${claimant.row} could not be read, so it is not taken as this holder's landed work` };
  }
  return { merged: newestMergedAfter(merged, claimant, labelledAt), held: null };
}

/**
 * (#612) WHEN THIS HOLDER'S STALL CLOCK STARTS: the later of the newest claim record and the newest `labeled` event of its `session:` label. A hand
 * start writes no record, so the newest one is the PREVIOUS holder's, and a session started ten hours after it had ten idle hours at its first tick:
 * nudged at once, and released after the grace if it had not moved. #4789 anchored a merged pull request the same way; this is the clock's half.
 * A claim by `row-claim` (record and label together) reads exactly as before, the record being the later or the same.
 *
 * THE SEAM IS ASKED ONLY WHEN THE LABEL COULD MOVE THE ANSWER: a record younger than the stall interval is still inside `moving` whatever the label says,
 * so a quiet org spends no call. A caller that gives no `now` or no `labelEvents` seam keeps the record. A label time that cannot be read keeps the
 * record's too, never a later or an earlier one (a refused read is not a reason to nudge SOONER), and `held` says why so the tick can.
 * @param args @returns {{ at: number, held: string | null }}
 * @param args.record the ClaimRecord
 * @param args.input the ClaimInput
 * @param args.io the HostReads
 * @param args.labelledAt the function
 */
function claimClock({ record, input, io, labelledAt }: { record: ClaimRecord; input: ClaimInput; io: HostReads; labelledAt: () => number | null; }): { at: number; held: string | null; } {
  if (io.labelEvents === undefined || input.now === undefined) return { at: record.at, held: null };
  if (input.now - record.at < (input.intervalMs ?? STALL_INTERVAL_MS)) return { at: record.at, held: null };
  const at = labelledAt();
  if (at === null) {
    return { at: record.at, held: `when ${SESSION_PREFIX}${input.session} was added to #${input.row} could not be read, so the stall clock starts at the claim record` };
  }
  return { at: Math.max(record.at, at), held: null };
}

/**
 * When `session:<session>` was last ADDED to a row, from its label events, or `null` when that cannot be said: a read that was refused, or a history
 * with no such `labeled` event (never "the beginning of time", which would count every earlier merge). The newest wins, so a label taken off and put
 * back dates the holder who has it now.
 * @param events @param {string} session @returns {number | null}
 */
export function sessionLabelAddedAt(events: LabelEvent[] | null, session: string): number | null {
  if (events === null) return null;
  const label = `${SESSION_PREFIX}${session}`;
  const times = events.filter((e) => e.event === "labeled" && e.label === label).map((e) => Date.parse(e.at)).filter(Number.isFinite);
  return times.length === 0 ? null : Math.max(...times);
}

/**
 * The newest pull request MERGED that the claimant owns (`ownsPr`) after `since`, or `null`: a merge before this claim is another instance's work on the row,
 * and that is a question about TIME, so it stays here and not in the ownership test.
 * @param merged @param {import("./pr-ownership.ts").Claim} claimant @param {number} since
 * @returns
 */
function newestMergedAfter(merged: (MergedPr & { repoKey?: string; })[], claimant: import("../pr-ownership.ts").Claim, since: number): { number: number; mergedAt: string; repoKey?: string; headRefName?: string; } | null {
  const after = merged.filter((p) => ownsPr(claimant, p) !== null && Date.parse(String(p.mergedAt ?? "")) > since);
  const [newest] = after.sort((a, b) => Date.parse(String(b.mergedAt)) - Date.parse(String(a.mergedAt)));
  return newest === undefined ? null : { number: newest.number, mergedAt: String(newest.mergedAt), repoKey: newest.repoKey, headRefName: newest.headRefName };
}

/**
 * (#3076) A PULL REQUEST'S NUMBER AS A PERSON READS IT: `#38` for the home repository, `agent-org#38` for another tracked one, because `#38` alone
 * opens the home repository's. Every spelling of a release's pull request -- the order's prompt here, the comment `wake.ts` leaves on the row --
 * goes through this and the two below, so no sentence can name one without saying which repository it is in.
 * @param number @param {string | undefined} repoKey @returns {string}
 */
export function prMention(number: number, repoKey: string | undefined): string {
  return subjectMention({ repoKey, number });
}
