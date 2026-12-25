import type { RunCommand } from "../org-health/index.types.ts";
import type { ReadMemoCounts, ArmingAnswer, BranchNamed, BranchOfRow, BranchPullRequest, DueIndexArguments, ElsewherePrsOptions, LanePrs, MergedPr, ReadOpenRowsOptions, ReplaceableBranch, RowBranch, RunProgram } from "./reads.types.ts";
import { execFileSync } from "node:child_process";
import { READY_LABEL, CLAIM_LABEL } from "../claims/claim-labels.ts";
import { waitingOn, todayIso } from "../holds/waiting-condition.ts";
import { LS_REMOTE_ARGS, rowBranchesInListing } from "../row-claim/row-branch-rule.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { webhookMode } from "./event-gate.ts";
import { armedFromApi, openPullRequestsQueryArguments } from "../pulls/auto-arm-sweep.ts";
import { rows } from "../plugins/rows.ts";
import { herdrRun as herdrProbe } from "../agents/herdr-agents.ts";
import { HOME_CHECKOUT, homeProjectDeclaration } from "../project/project-config.ts";
import { BACKLOG_LABEL, NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { recordDueInstants } from "./due-index-write.ts";
import { NOT_STARTABLE, PARKED_LABEL, ROW_BLOCKED_BY, ROW_LABELS, type Scope, type ScopeRepository, labelledRows, labelsOf, scopesOf, sessionOf, tagged } from "./vocabulary.ts";
import { OPEN_ROWS_LIMIT, conditionalFor, conditionalOpenRows, defaultRun, defaultSpawn, holdReadMemo, isAmbientRun, isGateProcess, isGhRun, readMemo, readMemoReading, readOpenRowsAsListed, readPrs, readWithFirstWaveTogether, releaseReadMemo, repositoryNow, runBatch, type ConditionalReads } from "./reads/read-memo-and-exit.ts";
export { eventGateOf, eventUnreadForTick, otherScopesForTick, otherScopesToRead, primaryDue, primaryLanes, rememberOtherScopesRead, unreadScopes, webhookMode } from "./event-gate.ts";
export type { EventGate, GateFacts } from "./event-gate.types.ts";

/** The line the gate's process says as it ends: `hits` reads answered from memory, `held` distinct answers. */
export const readMemoLineOf = ({ hits, held }: ReadMemoCounts): string =>
  `read memo: ${hits} identical read(s) answered from memory, ${held} distinct answer(s) held at the end of the tick.`;

if (isGateProcess()) holdReadMemo();
else releaseReadMemo();
if (readMemo.on) {
  process.on("exit", () => {
    const { hits, held } = readMemoReading();
    process.stderr.write(`${readMemoLineOf({ hits, held })}\n`);
  });
}

/**
 * `git`'s leading arguments for every read about the PROJECT: `-C <the project checkout>`. #3091: the tick's
 * `WorkingDirectory` is this TOOL's checkout since the cut-over, so a bare `git ls-remote --heads origin` asked
 * the TOOL's repository about the PROJECT's rows -- a tool branch ending `-3064` shelved row #3064 for 88
 * ticks. `HOME_CHECKOUT` is what every other project-file read in the tool already asks.
 */
export const PROJECT_GIT = Object.freeze(["-C", HOME_CHECKOUT]);

/**
 * WHAT ORIGIN ACTUALLY HOLDS -- every branch whose name ends `-<digits>`, with that row number.
 *
 * #2031: THE GATE HAD NO WAY TO SEE PUSHED WORK, and `ready` with no `session:` label was the entire
 * question it asked before offering a row as a fresh start. Measured 2026-09-22 on #2000: the branch
 * `agent/worktree-prune-unit-2000` was pushed at 21:02:36Z and the row read `ready` and unclaimed until
 * 21:22Z, with `gh pr list --head <branch> --state all` returning `[]` for that whole window. The gate
 * offered it throughout and routed a second session into the same three Region paths at 21:06Z; what
 * stopped that session was a worktree-PATH collision, which is not a guard aimed at this.
 *
 * `ls-remote` RATHER THAN A `gh` CALL, AND THAT IS THE DESIGN RATHER THAN A SAVING. Opening the pull
 * request is the act that makes a row look claimed, and that act spends GraphQL -- #1996's PR was never
 * opened because the shared 5,000-point pool was exhausted until 21:20:11Z. So the board goes stale
 * exactly when the pool is gone, and a detector that spent the pool would be blind in the one outage it
 * exists for. This is a LOCAL git call: it fits inside the tick's budget without widening `GH_READS`.
 *
 * `null` FOR A REFUSAL, NEVER `[]` -- #1286's rule, and here it means the cause is not evaluated this
 * tick and NOTHING is shelved. "Could not ask origin" is not "no row has a branch", and it is not
 * "every row has one" either: a tick that cannot reach the remote must go on offering rows exactly as it
 * did before this existed. `row-claim.ts` THROWS on the same failure and that difference is deliberate
 * -- a claim is about to write and must refuse on a guess; a tick is about to say nothing new.
 *
 *
 * @param run how the git call runs, defaulted to the real spawn
 * @returns `null` when refused, never `[]`
 */
export function readRowBranches(run: RunProgram = defaultSpawn): RowBranch[] | null {
  try {
    return rowBranchesInListing(run("git", [...PROJECT_GIT, ...LS_REMOTE_ARGS]));
  } catch {
    return null;
  }
}

/** How many pull requests one branch's list is asked for. A page that comes back this full may have been CUT, and `gh` cuts the OLDEST -- the ones a merge hides behind. */
const BRANCH_PRS_LIMIT = 100;

/**
 * PURE. The ROWS whose every branch on `origin` has at least one pull request and ONLY closed-unmerged ones -- the branches a replacement may be built from
 * (#3892), keyed by row number.
 *
 * A ROW IS REPLACEABLE ONLY WHEN NO BRANCH ON IT IS ANYTHING ELSE. A branch with no pull request is #2031's (nobody knows whether it is finished), one with
 * an OPEN pull request is #3010's (`--adopt` it), and one with a MERGED pull request is landed work; each keeps the row shelved, and one such branch
 * keeps it shelved whatever the others are. ABSENT `branchPrs` is "not asked or refused" and releases nothing.
 *
 * @param rowBranches every branch on `origin` with the row it carries
 * @param branchPrs every pull request of those branches; absent when not asked
 */
export function branchesToReplace(rowBranches: RowBranch[] | null | undefined, branchPrs: BranchPullRequest[] | null | undefined): Map<number, ReplaceableBranch[]> {
  const replaceable: Map<number, ReplaceableBranch[]> = new Map();
  if (!Array.isArray(branchPrs)) return replaceable;
  const byRow = branchesByRow(rowBranches);
  for (const [row, branches] of byRow) {
    const closed = branches.map((found) => ({ found, prs: closedPullRequestNumbers(found, branchPrs) }));
    if (closed.every(({ prs }) => prs !== null)) {
      replaceable.set(row, closed.map(({ found, prs }) => ({ branch: found.branch, head: found.head, prs: (prs as number[]) })));
    }
  }
  return replaceable;
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- readRowBranches answers null for a refused listing (#1286), and `??` must keep that null out of the loop
function branchesByRow(rowBranches: RowBranch[] | null | undefined): Map<number, RowBranch[]> {
  const byRow: Map<number, RowBranch[]> = new Map();
  const listed = rowBranches ?? [];
  for (const found of listed) byRow.set(found.row, [...(byRow.get(found.row) ?? []), found]);
  return byRow;
}

function closedPullRequestNumbers({ branch }: BranchNamed, branchPrs: BranchPullRequest[]): number[] | null {
  const mine = branchPrs.filter((pr) => pr.branch === branch);
  return mine.length > 0 && mine.every((pr) => pr.state === "CLOSED") ? mine.map((pr) => pr.number) : null;
}

/**
 * #3892: `readBranchPrs` for the branches the question is ABOUT -- those carrying an UNCLAIMED ready row's number -- and for no others, so a tick with none pays no call.
 * A claimed row's branch is its holder's and nothing here releases it.
 * @param readyRows the ready rows whose unclaimed numbers select the branches to ask about
 *  @param rowBranches `null` (not asked) asks nothing
 * @param run how commands run, defaulted to the real run
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- `rowBranches` is null for a listing that was not asked or refused (#1286), and `??` must keep that null out of the filter
export function readBranchPrsOfUnclaimed(readyRows: any[], rowBranches: BranchOfRow[] | null, run: RunCommand = defaultRun) {
  const unclaimed = new Set(readyRows.filter((row) => !labelsOf(row).includes(CLAIM_LABEL) && !sessionOf(row)).map((row) => Number(row.number)));
  const asked = (rowBranches ?? []).filter(({ row }) => unclaimed.has(row));
  return asked.length === 0 ? null : readBranchPrs(asked, run);
}

/**
 * #3892: EVERY PULL REQUEST EVER OPENED FROM THESE BRANCHES, one `gh pr list --head` each, so {@link branchesToReplace} can tell a branch whose pull request was
 * CLOSED ON PURPOSE from one no pull request carries. `ls-remote` cannot (#2031), and `--state all` is what makes a closed one visible at all: the tick's own
 * `pr list` is `--state open`.
 *
 * `null` FOR ONE REFUSED READ, NEVER `[]` (#1286): a branch whose list could not be read is not a branch with no pull request, and the whole answer is `null`
 * so no row is released on a guess -- each stays shelved exactly as before, which is what the absent answer already means.
 *
 * A FULL PAGE IS A REFUSED READ TOO. `gh` cuts the list at its limit, newest first, so a branch with more pull requests than that can lose an OLD MERGED one
 * and read as closed-only: the page is then not the branch's history, and "every pull request is closed" was never established. A page with room left is the
 * whole list (the rule {@link OPEN_PRS_FIRST_PAGE} reads the open list by).
 *
 * @param branches the branches whose pull requests are asked for
 * @param run how commands run, defaulted to the real run
 */
export function readBranchPrs(branches: readonly BranchNamed[], run: RunCommand = defaultRun): BranchPullRequest[] | null {
  const found: BranchPullRequest[] = [];
  try {
    for (const { branch } of branches) found.push(...pullsOfWholeBranch(branch, run));
    return found;
  } catch {
    return null;
  }
}

function pullsOfWholeBranch(branch: string, run: RunCommand): BranchPullRequest[] {
  const parsed = rows().pullsOfBranch({ branch, limit: BRANCH_PRS_LIMIT, run });
  if (parsed === null || parsed.length >= BRANCH_PRS_LIMIT) throw new Error("a branch's pull-request list could not be read, or came back full");
  return parsed.map((pr) => ({ branch, number: pr.number, state: pr.state }));
}

/**
 * The open `backlog` rows carrying NO label that already means unpickable.
 *
 * RETURNS THE ROWS, NOT A COUNT, because the lane matters and re-reading to learn it would be a second
 * `gh` call for a fact the first one already fetched. Callers that only want a number take `.length`.
 *
 * A COUNT IS NOT A TARGET. `product-manager`'s brief says Ready holds at least three product rows, and
 * nothing here enforces that number: `ready:audit` was filed 2026-09-06 after `dispatcher` labelled two
 * rows `ready` TO HIT THE FLOOR -- one disputed, one with no Region or Acceptance -- and its finding is
 * the rule here, *"a floor met by a label I control is not a measurement"*.
 *
 *
 * @returns `null` when the read was refused -- never [], which would read as "nothing there"
 *
 * @param run how commands run, defaulted to the real run
 */
export function readPromotableRows(run: RunCommand = defaultRun): any[] | null {
  try {
    return promotableRowsOf(labelledBacklogRows(run));
  } catch {
    return null;
  }
}

/**
 * The rows that are stock for promotion. A row with a `NOT_STARTABLE` label, a `needs:chairman` row (#2604) and a `parked` row (#2653) are not stock, and
 * neither is a row `waitingOn` says is waiting, which also holds an `answer:` row (#1899): `partitionUnclaimed` asks the same question through `waitingOn`,
 * so the two cannot answer differently (#2005).
 *
 * @param parsed the open backlog rows, as `labelledBacklogRows` reads them
 */
function promotableRowsOf(parsed: ReturnType<typeof labelledRows>): ReturnType<typeof labelledRows> {
  const today = todayIso();
  return parsed.filter((r) => labelsOf(r).every((n: string) => !NOT_STARTABLE.includes(n)))
    .filter((r) => !labelsOf(r).includes(CHAIRMAN_LABEL))
    .filter((r) => !labelsOf(r).includes(PARKED_LABEL))
    .filter((r) => waitingOn(r, today) === null);
}

function labelledBacklogRows(run: RunCommand): ReturnType<typeof labelledRows> {
  return labelledRows({ label: BACKLOG_LABEL, state: "OPEN", newest: 200, run,
    select: `number title createdAt ${ROW_LABELS} body ${ROW_BLOCKED_BY}` });
}

/**
 * Open rows carrying `ready`. FILTERED SERVER-SIDE by the label the API already indexes, so this stays
 * one call and this file never spells the literal -- `claim-labels.ts` owns it (#804).
 *
 * @param run how commands run, defaulted to the real run
 */
export function readReadyRows(run: RunCommand = defaultRun): any[] | null {
  try {
    return labelledRows({ label: READY_LABEL, state: "OPEN", newest: 100, run,
      select: `number title ${ROW_LABELS} body ${ROW_BLOCKED_BY} milestone{number title}` });
  } catch {
    return null;
  }
}

/**
 * #3486: THE CLAIMED ROWS' COMMENTS AS THE OUTCOME CLOCK READS THEM. `claimedRowCommentsWhenHeld` answers `null` for TWO things -- no row is claimed (nothing
 * was asked) and the read was refused -- and the clock must tell them apart: the first is "no claimed row to age", the second is "unread", reported as such
 * and never as nothing overdue. A claimed row and a `null` is the refusal; no claimed row is `[]`.
 *
 * @param openRows every open row, to tell whether any row is claimed
 * @param claimedComments the claimed rows' comments, or `null` when the read was refused
 */
export function claimedCommentsForClock(openRows: any[], claimedComments: any[] | null): any[] | null {
  return claimedComments ?? (openRows.some((r) => labelsOf(r).includes(CLAIM_LABEL)) ? null : []);
}

/**
 * Every open row that carries an `answer:` label, and nothing else.
 *
 * SERVER-SIDE IS NOT AVAILABLE HERE. `gh issue list --label` matches one exact label, and this is a
 * PREFIX over eight possible names, so the filter is local. The read is still one call and asks only for
 * `number,labels` -- no bodies, which is what keeps a 500-row page cheap.
 *
 * EVERY OPEN ROW, not just the promotable ones. A question can sit on a `blocked` or `epic` row -- #914,
 * the row that cost 6.5 hours, is `fleet-gated` and would have been outside a promotable-only read. A
 * cause that could not see the row it was written for would be the same defect one level up.
 *
 *
 * @param run how commands run, defaulted to the real run
 * @param conditional the conditional reader, defaulted for a real `gh` run
 * @param options the read's scopes and the due index it records to, one field each below
 * @param options.home whether this is the ambient run's read, defaulted from `run`
 * @param options.webhook whether this host declares webhook events, defaulted from `home`
 * @param options.dueIndexPath the due-index file, defaulted under the state directory
 * @returns `null` when refused, never `[]`
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- src/packaging/work-gate-scopes-and-due-index.test.ts and src/packaging/gate-graphql-pacing/lanes.test.ts are held and pass the conditional positionally
export function readOpenRows(run: RunCommand = defaultRun, conditional: ConditionalReads | null = isGhRun(run) ? conditionalFor(undefined) : null, { home = isAmbientRun(run), webhook = home && webhookMode(), dueIndexPath }: ReadOpenRowsOptions = {}): any[] | null {
  const rows = conditional === null ? readOpenRowsAsListed(run) : conditionalOpenRows({ run, conditional });
  const isWebhookRows = webhook && rows !== null && rows.length > 0 && rows.length < OPEN_ROWS_LIMIT;
  if (isWebhookRows) {
    recordDueInstantsOrSay({ path: dueIndexPath ?? stateEntryPath(DUE_INDEX_ENTRY), repo: repositoryNow(), rows });
  }
  return rows;
}

/** The due-index file under the state directory: `work-tick.ts`'s `DUE_INDEX_ENTRY`, named again here because this file does not import the tick (a test holds the two equal). */
export const DUE_INDEX_ENTRY = "due-index.json";

/** A failed write is said and the rows are still returned: the tick then reads an index that is older than the rows, which only makes it read more, never less than it did.
 *
 * @param dueIndex the index's path, the repository it is for, and the open rows
 * @param dueIndex.path the file the index is written to
 * @param dueIndex.repo the repository the index is for
 * @param dueIndex.rows the open rows the waits are recorded from
 */
function recordDueInstantsOrSay(dueIndex: DueIndexArguments): void {
  try {
    recordDueInstants(dueIndex);
  } catch (error) {
    process.stderr.write(`work-gate: the due instants could not be recorded (${String((error as Error).message).split("\n", 1)[0]})\n`);
  }
}

/**
 * The comments on every CLAIMED row, in one call.
 *
 * `--label in-progress` IS THE WHOLE POINT. The claimed population is the only one this cause has a
 * question about, and filtering server-side is what makes this a bounded read rather than 500 rows of
 * comment bodies through a 32MB buffer. See `GH_READS.conditionalOnClaimedRows` for the arithmetic.
 *
 * `null` FOR A REFUSAL, NEVER `[]` -- #1286's rule, and here it means the comment half of
 * `claimed-row-amended` is not evaluated this tick. The body and edge halves still are, because they ride
 * the read that has already happened.
 *
 * #3821: `gh issue list --json comments` RETURNS AT MOST THE FIRST 100 COMMENTS OF A ROW, OLDEST FIRST, AND SAYS NOTHING ABOUT THE REST. On a row
 * with more, the newest claim record is not in the page, `claimRecordOf` takes an OLD one for the newest, and a pull request merged since then reads as
 * "merged after the claim": #3566 was released twice within two minutes of being claimed. A row that comes back AT the cap is therefore re-read from
 * its END (`readNewestComments`), in ONE batched call for all such rows and none on a tick where no row is at the cap. A row whose end could not be
 * read is LEFT OUT of the page: the claim-stall pass finds no claim record for it and SKIPS it, which costs a tick, where a release destroys a worktree's claim.
 *
 * agent-org#747: `repository` is the tracker the claimed rows are of, which the capped re-read must ask too: `run` is already aimed at it, but the batched read names its
 * repository in the query itself, and the ambient one would read the home tracker's rows of the same numbers.
 *
 * @param run how commands run, defaulted to the real run
 * @param repository the tracker the claimed rows are of, defaulted to the repository of this run
 * @returns `null` when refused, never `[]`
 */
export function readClaimedRowComments(run: RunCommand = defaultRun, repository: string = repositoryNow()): any[] | null {
  try {
    const parsed = labelledRows({ label: CLAIM_LABEL, state: "OPEN", newest: 200, run,
      select: `number comments(first:${ISSUE_LIST_COMMENT_CAP}){nodes{id body createdAt author{login}}}` });
    return withNewestCommentsOfCappedRows(parsed, run, repository);
  } catch {
    return null;
  }
}

/** What `gh issue list --json comments` returns of a row: its first this-many comments, whatever the row holds (#3821). */
export const ISSUE_LIST_COMMENT_CAP = 100;

/**
 * `rows` with each capped row's comments replaced by its LAST `ISSUE_LIST_COMMENT_CAP`, oldest first -- the shape `issue list` gives, so no reader changes --
 * and a capped row whose end could not be read dropped.
 *
 * @param rows the open rows, as the listing gave them
 * @param run how commands run
 * @param repository the repository the rows are of
 */
function withNewestCommentsOfCappedRows(rows: any[], run: RunCommand, repository: string): any[] {
  const capped = rows.filter((row) => (row?.comments?.length ?? 0) >= ISSUE_LIST_COMMENT_CAP);
  if (capped.length === 0) return rows;
  const newest = readNewestComments(capped.map((row) => Number(row.number)), run, repository);
  return rows.flatMap((row) => {
    if (!capped.includes(row)) return [row];
    const comments = newest?.get(Number(row.number));
    if (comments !== undefined) return { ...row, comments };
    process.stderr.write(`claim-stall: #${row.number} has ${ISSUE_LIST_COMMENT_CAP} or more comments and its newest could not be read -- the row is NOT evaluated this tick.\n`);
    return [];
  });
}

/**
 * The last `ISSUE_LIST_COMMENT_CAP` comments of each named row, in ONE GraphQL call (an aliased `issue(number:)` per row, so the cost is not a function of
 * how many rows are capped), or `null` when the call was refused or its answer is not whole: `errors` beside `data` is refused too (#555), and a row the
 * answer does not carry is left out of the map, never filled with `[]`.
 *
 * @param numbers the numbers of the rows whose newest comments are asked for
 * @param run how commands run
 * @param repository the repository the rows are of
 */
function readNewestComments(numbers: number[], run: RunCommand, repository: string): Map<number, any[]> | null {
  try {
    return rows().newestCommentsOf({ repo: repository, numbers, last: ISSUE_LIST_COMMENT_CAP, run });
  } catch {
    return null;
  }
}

/**
 * (#3075) THE OTHER TRACKED CODE REPOSITORIES' OPEN AND MERGED PULL REQUESTS, for `claimFactsFrom`: a claim's work can be in a repository other than the
 * one holding the row (`a11ign/agent-org`'s #38 for #3039), and a list of this repository's alone reads that holder as one with nothing built. Each lane
 * is read by the readers the scope enumeration already uses (`readPrs`, `readMergedPrs`), aimed at the repository, and its members are tagged with the key.
 * `undefined` for a project with one code repository, so its reads are exactly what they were. An OPEN list is `null` when ANY repository's was refused (the
 * claim is then skipped); a merged one only when EVERY repository's was.
 *
 * (#3566) `known` IS WHAT `readOtherScopes` ALREADY ASKED THIS TICK. Its `prs` lane is the same `readPrs`, aimed at the same repository and tagged the
 * same way, so asking again was one repeated `gh pr list` per other repository per tick (5 of 53 calls, about 4.6 s, measured by the census's `GH_REPO`
 * field). A scope present in `known` has its open list taken from there, `null` (refused) included: a refusal is not retried, since a retry is a new read.
 *
 * (#3566, slice 2) Its merged lists, one per repository, go out together (`readWithFirstWaveTogether`).
 *
 * @param scopes the repositories to read; the home project's own when omitted
 * @param options how commands run, the open lists this tick already read, and the batched runner
 * @param options.run how commands run, defaulted to the real run
 * @param options.known the open lists this tick already read, by scope
 * @param options.batch the batched runner, given only for the real run
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- src/work-tick-cost/open-reads.test.ts is held and passes the scopes first, so the scopes stay positional
export function readElsewherePrs(scopes: readonly Scope[] = scopesOf([homeProjectDeclaration()]), { run = defaultRun, known = [], batch = run === defaultRun ? runBatch : undefined }: ElsewherePrsOptions = {}): LanePrs | undefined {
  const lanes: LanePrs[] = readWithFirstWaveTogether((through) => scopes.filter((scope) => scope.key !== "" && scope.code !== null).map((scope) => {
    const repository = (scope.code as ScopeRepository).repo;
    const aimed = (commandArguments: string[]) => through(commandArguments, repository);
    const already = known.find((entry) => entry.scope.key === scope.key);
    return { open: already === undefined ? tagged(readPrs(aimed), scope.key, repository) : already.read.prs, merged: tagged(readMergedPrs(aimed), scope.key, repository) };
  }), { run, batch });
  if (lanes.length === 0) return undefined;
  return { open: lanes.some((lane) => lane.open === null) ? null : lanes.flatMap((lane) => lane.open ?? []),
    merged: lanes.every((lane) => lane.merged === null) ? null : lanes.flatMap((lane) => lane.merged ?? []) };
}

/**
 * The newest merged pull requests, in ONE call, for the claimed branches whose work landed while the row stayed open.
 * `null` FOR A REFUSAL, NEVER `[]` (#1286): an unread list is not "nothing merged", and the merged release is simply not
 * evaluated this tick.
 *
 * @param run how commands run, defaulted to the real run
 */
export function readMergedPrs(run: RunCommand = defaultRun): MergedPr[] | null {
  try {
    return rows().newestMergedPulls({ run });
  } catch {
    return null;
  }
}

export const systemctlRun = (commandArguments: string[]) => execFileSync("systemctl", commandArguments, { encoding: "utf8", timeout: 10_000 });

/** The project checkout this tool serves (`HOME_CHECKOUT`, not `src` up three): where `../wt-<row>` claim records are resolved against. */
export const REPO_CHECKOUT = HOME_CHECKOUT;

/**
 * Which of these candidates has NOTHING armed -- read from the API, and `null` when it could not be read.
 *
 * THE COST, AND WHY IT IS A GRAPHQL CALL AND NOT A FIELD. `armedFromApi`'s third state is
 * `mergeQueueEntry`, and the merge queue is a GraphQL-only object: measured 2026-09-23 against
 * `gh version 2.100.0`, `gh pr list --json` offers `autoMergeRequest` and NOT `mergeQueueEntry`, so the
 * gate's existing `pr list` structurally cannot answer this however many fields are added to it. One
 * conditional call is the cheapest form the question has.
 *
 * `null` MEANS REFUSED, NEVER EMPTY -- `readPrs`'s rule (#1286) and for its reason. An empty list here
 * says "every green unheld PR is armed", which during the very outage this was built for is the one
 * answer that must never be invented.
 *
 * A CANDIDATE THE QUERY DID NOT RETURN IS DROPPED, NOT REPORTED. `=== false` and not `!== true`: an
 * absent number means the read did not cover it (a PR against another base, or past the 100-PR window),
 * and calling that "unarmed" would wake somebody to arm a pull request nothing has looked at.
 *
 * @param candidates the pull request numbers to check
 * @param run how commands run, defaulted to the real run
 */
export function readUnarmed(candidates: number[], run: RunCommand = defaultRun): number[] | null {
  return readArming(candidates, run)?.unarmed ?? null;
}

/**
 * agent-org#488: `readUnarmed`'s read, WITH THE COUNT IT ALREADY HOLDS. The same one call, the same `null` for a refused read; `armed` is the
 * candidates the API says ARE armed now (a candidate the query did not return is in neither list, as it is in neither for `readUnarmed`).
 * "One unarmed among armed ones" and "every candidate unarmed" are the two arms of a fork, and the count is what tells them apart.
 *
 * @param candidates the pull request numbers to check
 * @param run how commands run, defaulted to the real run
 */
export function readArming(candidates: number[], run: RunCommand = defaultRun): ArmingAnswer | null {
  if (candidates.length === 0) return { unarmed: [], armed: [] };
  return readArmingAnswer(candidates, run);
}

function readArmingAnswer(candidates: number[], run: RunCommand): ArmingAnswer | null {
  try {
    const listing = run(openPullRequestsQueryArguments(repositoryNow()));
    return armingFromNodes(candidates, JSON.parse(listing));
  } catch {
    return null;
  }
}

function armingFromNodes(candidates: number[], nodes: unknown): ArmingAnswer | null {
  if (!Array.isArray(nodes)) return null;
  const armed = new Map(nodes.map((n) => [Number(n?.number), armedFromApi(n)]));
  return { unarmed: candidates.filter((n) => armed.get(n) === false), armed: candidates.filter((n) => armed.get(n) === true) };
}

export const herdrRun = (commandArguments: string[]) => herdrProbe(commandArguments, 10_000);
