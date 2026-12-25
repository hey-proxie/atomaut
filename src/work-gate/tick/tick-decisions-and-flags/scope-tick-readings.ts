/**
 * One declared project (scope) read and ticked from its own lanes: its pull requests, rows and `main`, and the orders its own tick decides (#3095, #4386).
 * The primary project's tick stays with the gate's entry.
 */
import { REPO } from "../../../project/project-identity.ts";
import { homeProjectDeclaration } from "../../../project/project-config.ts";
import { verifyCheckoutOf, withVerifyStamps } from "../../../specs/verify-stamp.ts";
import { readTrunkRed, trunkOfCodeRepository } from "../../../trunk/trunk-red.ts";
import { recordTickFailures as recordFailuresOf } from "../../../failures/failure-recorders.ts";
import { requiredWhenNeeded, ownerOfPr } from "../../pr-orders/pr-gate-readings.ts";
import { withWaitingEdges } from "../../pr-waits.ts";
import { withScopedPrOwners, resolverDefectsOf } from "../../pr-owners.ts";
import type { ResolverDefect } from "../../pr-owners.ts";
import { baseTipWhenRed } from "../../causes/pr-checks.ts";
import { withEvidenceLabelAges, withPatchIds, withCheckMarkers } from "../../causes/pr-reviews.ts";
import { conditionalFor, defaultRun, inRepo, isGhRun, readPrs, readWithFirstWaveTogether, standingFor } from "../../reads/read-memo-and-exit.ts";
import { readOpenRows, readPromotableRows, readReadyRows } from "../../reads.ts";
import type { DeclaredIdentities } from "../../../review/review-trust.types.ts";
import { endedSessionLabels, liveWorkspaceLabels, rowsOwingAnswers } from "../../causes/rows-answers.ts";
import { readChairmanBlocked } from "../../causes/rows-chairman.ts";
import { partitionUnclaimed } from "../../causes/rows-claims.ts";
import { trackerReadings } from "../../../work-gate.ts";
import { REVIEWER_STATE_DIR, type Scope, type ScopeRepository, aimOf, comparablePrFiles, tagged } from "../../vocabulary.ts";
import { withStaleRefusals } from "../tick-decisions-and-flags/stale-refusal-record.ts";
import { readArmingOf } from "../tick-decisions-and-flags/unarmed-pr-arming.ts";
import { decide } from "../tick-decisions-and-flags/decide-orders.ts";

/**
 * The rows a scope without a tracker finds its pull requests' owners in: the primary tracker's, with the repository they live in and where the session labels' ending is read.
 * @param rows the primary tracker's open rows
 */
export type HomeRows = { rows: any[]; repo: string; io?: Parameters<typeof withScopedPrOwners>[2]["io"]; };

/**
 * The primary tracker's open rows, handed to the scopes that have none of their own; `undefined` when the declaration names no primary tracker.
 * @param rows the primary tracker's open rows
 */
export function homeRowsOf(rows: any[]): HomeRows | undefined {
  const repo = homeProjectDeclaration().tracker.find((entry) => entry.key === "")?.repo;
  return repo === undefined ? undefined : { rows, repo, io: { agents: liveWorkspaceLabels, ended: endedSessionLabels } };
}

/**
 * #4450 (move 1a of #4437): the tick's failure events go to `failure-ledger` (`failure-recorders.ts`). #4475: a keyed scope's `main` is recorded too, from the reading `scopeTick` already holds
 * (`keyedTrunkReds`, one per scope, each with the repository it is of: `red` is `undefined` for a scope with no code repository or a `main` that could not be read, `null` for a green one) -- no second ask of GitHub.
 * @param seams the tick's failure readings
 * @param seams.trunkRed the primary's `main`, as `readTrunkRed` read it
 * @param seams.prs the open pull requests, for the owner of each failure
 * @param seams.keyedTrunkReds each keyed scope's `main` and the repository it is of
 * @param seams.stateDir the directory the failure ledger is kept in
 * @param seams.now the clock the ledger's entries are stamped with
 */
export function recordTickFailures({ trunkRed, prs, keyedTrunkReds = [], stateDir = REVIEWER_STATE_DIR, now = Date.now() }: { trunkRed: ReturnType<typeof readTrunkRed>; prs: any[]; keyedTrunkReds?: { repo: string | undefined; red: ReturnType<typeof readScopeTrunkRed>; }[]; stateDir?: string; now?: number; }): void {
  recordFailuresOf({ trunkRed, keyedTrunkReds, prs, stateDir, now, ownerOf: ownerOfPr, homeRepo: REPO });
}

/**
 * Whether a scope's own `main` is red, as `readTrunkRed` says it -- `undefined` for a scope with no code repository, which has no `main` to ask.
 * @param scope the declared project whose `main` is read
 * @param [run] the runner the read goes through, when a test hands one
 */
export function readScopeTrunkRed(scope: Scope, run?: (args: string[]) => string) {
  return scope.code === null ? undefined : readTrunkRed(run, trunkOfCodeRepository(scope.key, scope.code.repo));
}

/**
 * What a scope with NO tracker of its own reads from a tracker: nothing, in the shapes an empty tracker returns. `inRepo(undefined)` means the
 * AMBIENT repository, which is the primary's, so asking would hand the primary's closed rows to a scope that has no such rows, and each would
 * come back as an `answer-owed` order naming a repository where the row does not exist (#3493).
 */
const NO_TRACKER_READINGS = { claimedComments: [], epics: [], closedRows: [], closings: null, chairmanRows: undefined };

/**
 * Every NON-PRIMARY scope, ticked from lanes already read. Each is told the pull requests of every OTHER declared code repository -- the
 * primary's (`primaryPrs`) and its peers' -- for B4 (#3095).
 *
 * @param seams the org's drain state, and the primary tracker's rows
 * @param seams.drain whether the org is draining, which withholds the START causes
 * @param [seams.home] #4386: the primary tracker's rows, which a scope without a tracker names its pull requests' owners from
 * @param others every non-primary scope, with the lanes read for it
 * @param primaryPrs the primary's open pull requests
 */
export function otherScopeTicks({ drain, home }: { drain: boolean; home?: HomeRows; }, others: { scope: Scope; read: ReturnType<typeof readLanes>; }[], primaryPrs: any[]) {
  const trunkReds = readWithFirstWaveTogether((through) => others.map(({ scope }) => readScopeTrunkRed(scope, through)));
  return others.map(({ scope, read }, at) => scopeTick(scope, { drain, read: { ...read, siblingPrs: [...primaryPrs, ...pullRequestsOfOthers(others, scope.key)], home },
    readings: { code: (openPrs, ticked) => codeReadings(openPrs, ticked, trunkReds[at]), tracker: trackerReadings } }));
}

/**
 * THE ENUMERATION: what one scope's two lanes answered. `readPrs` and `readOpenRows` (and the Ready, backlog and chairman
 * reads beside them) were the reads that assumed one repository; here each is asked of the scope's own, through `run`, which
 * is handed the repository as a second argument. EACH LANE IS `null` WHEN ITS READ WAS REFUSED and `[]` when the scope has no
 * such repository, so "could not ask" and "nothing there" never share a value (#1286), and a refusal in one scope
 * is visible beside another scope's answer instead of taking it down.
 * @param scope the declared project whose lanes are read
 * @param [run] the runner `gh` is called through, the real one unless a test hands another
 */
export function readLanes(scope: Scope, run: (args: string[], repo?: string) => string = defaultRun) {
  const codeRepo = aimOf(scope, scope.code);
  const trackerRepo = aimOf(scope, scope.tracker);
  const lane = (part: ScopeRepository | null, read: (run: (args: string[]) => string) => any[] | null) => laneOf({ scope, part, run, read });
  return {
    prs: lane(scope.code, (aim) => readPrs(aim, conditionalOf(run, codeRepo))),
    readyRows: lane(scope.tracker, (aim) => readReadyRows(aim)),
    promotableRows: lane(scope.tracker, (aim) => readPromotableRows(aim)),
    chairmanBlocked: lane(scope.tracker, (aim) => readChairmanBlocked(aim)),
    openRows: lane(scope.tracker, (aim) => readOpenRows(aim, conditionalOf(run, trackerRepo))), codeRepo, trackerRepo,
  };
}

function laneOf({ scope, part, run, read }: { scope: Scope; part: ScopeRepository | null; run: (args: string[], repo?: string) => string; read: (run: (args: string[]) => string) => any[] | null; }) {
  return part === null ? [] : tagged(read(aimedRunOf(run, aimOf(scope, part))), scope.key, aimOf(scope, part));
}

function aimedRunOf(run: (args: string[], repo?: string) => string, repo: string | undefined): (args: string[]) => string {
  return standingFor(run, (args: string[]) => run(args, repo));
}

function conditionalOf(run: (args: string[], repo?: string) => string, repo: string | undefined) {
  return isGhRun(run) ? conditionalFor(repo) : null;
}

/**
 * #3095: THE OPEN PULL REQUESTS OF EVERY DECLARED CODE REPOSITORY BUT ONE -- the one `skip` names (the primary's own, `undefined`, or a
 * scope's key) -- each tagged with the repository it came from. B4 at the claim compares a row with ALL of them (`lookupOpenPrFiles`, #2617),
 * so a gate that compares with fewer offers every tick what the claim refuses every tick. A lane that could not be read contributes nothing:
 * THE GATE FAILS OPEN and the claim stays the authority, and `scopeTick`'s `refused` names the repository (`unreadLanes`).
 *  @param others every declared code repository's scope beside the skipped one, with the lanes read for it
 *  @param [skip] the key of the scope whose own list is not a sibling
 */
export function pullRequestsOfOthers(others: { scope: Scope; read: ReturnType<typeof readLanes>; }[], skip?: string): any[] {
  return others.filter(({ scope }) => scope.key !== skip).flatMap(({ read }) => read.prs ?? []);
}

/**
 * The reads about a scope's PULL REQUESTS that are made per tick beyond the list itself, and about its `main` (#3079). Run inside `inRepo` for the code repository.
 * `trunkRed` is `undefined` for a scope with no code repository or a `main` that could not be read, and `null` for a green one: neither emits an order, but only a `null` ends a standing red in the failure ledger (agent-org#674).
 *   @param openPrs the scope's open pull requests
 *   @param scope the scope whose pull requests and `main` are read
 *   @param [trunkRed] the scope's `main`, when the caller has already asked
 */
function codeReadings(openPrs: any[], scope: Scope, trunkRed: ReturnType<typeof readScopeTrunkRed> = readScopeTrunkRed(scope)) {
  const required = requiredWhenNeeded(openPrs);
  const split = readArmingOf(openPrs, required);
  return { prs: withStaleRefusals(withVerifyStamps(withEjections(withEvidenceLabelAges(withPatchIds(withCheckMarkers(openPrs, defaultRun, required), defaultRun, required)), split?.ejections), { checkout: verifyCheckoutOf(scope.key) }), required), required, baseTip: baseTipWhenRed(openPrs),
    unarmed: split === null ? null : split.unarmed,
    trunkRed };
}

/**
 * #3019: STAMP `ejection` ON THE PULL REQUESTS THE QUEUE EJECTED, so `stallReasonOf` -- which reads only the pull request --
 * can classify them. Absent is not `null`: a pull request nobody read stays unstamped and is never accused.
 * @param prs the pull requests as read
 * @param ejections the ejections the queue made, by pull request number, when they were read
 */
export function withEjections(prs: any[], ejections: Map<number, unknown> | undefined) {
  if (!ejections || ejections.size === 0) return prs;
  return prs.map((pr) => (ejections.has(Number(pr?.number)) ? { ...pr, ejection: ejections.get(Number(pr.number)) } : pr));
}

/**
 * The orders and readings of ONE NON-PRIMARY SCOPE, made from its own lanes. The primary project's tick is `main`'s own, and
 * stays where it is, so one declared project makes the calls it made before and the orders it made before.
 *
 * WHAT IT DOES NOT ASK, and why (each is the primary project's, or a later row's): the local git reads (`rowBranches`, claim
 * stalls) look at THIS checkout and its worktrees; `hostDrift`, the disk and the reviewer's credentials are
 * facts about the host; the scope's OWN `main` is asked (`codeReadings`' `trunkRed`, #3079) and the primary's is not; and Project-1 membership names a board, which 3d and 3f make a
 * declaration's. Each is passed as `undefined`, which `decide` reads as "not asked", so nothing here invents a reading.
 * The tracker readings are tagged here, not inside them: a row or epic with no key would otherwise read as the primary's.
 *
 * @param scope the declared project being ticked, from its own lanes
 * @param options the org's drain state and the reads of this scope, bundled so the function keeps at most three parameters
 * @param options.drain whether the org is draining, which withholds the START causes from the orders
 * @param [options.read] the lanes, when the caller has already asked. #3095: `siblingPrs` are the open pull requests of the OTHER declared code repositories (already read, so the comparison costs no call), which B4 compares a row with too. #4386: `home` is the PRIMARY tracker's open rows and repository, which a scope with NO tracker of its own (agent-org's) takes its pull requests' owners from
 * @param [options.readings] the per-tick reads beyond the lanes; a test hands stubs, so no `gh` is spawned
 * @param options.readings.code the code-lane reading (`codeReadings`), or a test's stub
 * @param options.readings.tracker the tracker-lane reading (`trackerReadings`), or a test's stub
 * @param [options.identities] who the org declares, when the caller already has them; omitted reads the host
 * @param [options.ownerlessAsk] the reading of `OWNERLESS_ASK_FLAG` (`prs.ownerlessAsk`), handed on to `decide`
 * @returns `defects`: the pull requests the ladder could not own though they name a live claimant; `trunkRed`: the scope's `main` as read, for the failure ledger (#4475), and `repo`: the code repository it is the `main` of (agent-org#674: a green reading carries no repository of its own, and the ledger ends a standing red by it)
 */
export function scopeTick(scope: Scope, { drain, read = readLanes(scope), readings = { code: codeReadings, tracker: trackerReadings }, identities, ownerlessAsk }: { drain: boolean; read?: ReturnType<typeof readLanes> & { siblingPrs?: any[]; home?: HomeRows; }; readings?: { code: typeof codeReadings; tracker: (lists: { allOpen: any[]; rows: any[]; }) => Omit<ReturnType<typeof trackerReadings>, "chairmanRows"> & { chairmanRows?: Set<number>; }; }; identities?: DeclaredIdentities; ownerlessAsk?: boolean; }): { orders: any[]; blocked: any[]; refused: string[]; defects: ResolverDefect[]; trunkRed: ReturnType<typeof readScopeTrunkRed>; repo: string | undefined; } {
  const ticked = tickedReadingsOf(scope, read, readings);
  const orders = decideOf({ scope, read, ticked, drain, identities, ownerlessAsk });
  return { orders: orders.map((order) => ({ ...order, prompt: `${order.prompt}${repositoryNote(scope)}` })),
    blocked: partitionUnclaimed(ticked.rows, ticked.prFiles, { rowBranches: null, openRows: ticked.allOpen }).blocked, refused: refusedListings({ prs: read.prs, readyRows: read.readyRows, scope }), defects: ticked.owned.defects, trunkRed: ticked.code.trunkRed, repo: scope.code?.repo };
}

function tickedReadingsOf(scope: Scope, read: ReturnType<typeof readLanes> & { siblingPrs?: any[]; home?: HomeRows; }, readings: { code: typeof codeReadings; tracker: (lists: { allOpen: any[]; rows: any[]; }) => Omit<ReturnType<typeof trackerReadings>, "chairmanRows"> & { chairmanRows?: Set<number>; }; }) {
  const openPrs = read.prs ?? [];
  const rows = read.readyRows ?? [];
  const allOpen = read.openRows ?? [];
  const code = inRepo(read.codeRepo, () => readings.code(openPrs, scope));
  const tracker = scope.tracker === null ? NO_TRACKER_READINGS : inRepo(read.trackerRepo, () => readings.tracker({ allOpen, rows }));
  const prFiles = comparablePrFiles([...openPrs, ...(read.siblingPrs ?? [])], { trackerRepo: scope.tracker?.repo });
  const mark = (list: any[] | null) => tagged(list, scope.key, read.trackerRepo) ?? [];
  const owned = ownedPrsOf(scope, code.prs, { own: allOpen, home: read.home });
  return { openPrs, rows, allOpen, code, tracker, prFiles, mark, owned };
}

function decideOf({ scope, read, ticked, drain, identities, ownerlessAsk }: { scope: Scope; read: ReturnType<typeof readLanes>; ticked: ReturnType<typeof tickedReadingsOf>; drain: boolean; identities: DeclaredIdentities | undefined; ownerlessAsk: boolean | undefined; }) {
  return decide({ prs: ticked.owned.prs, readyRows: ticked.rows, promotableRows: read.promotableRows ?? [], chairmanBlocked: read.chairmanBlocked ?? [], prFiles: ticked.prFiles, drain,
    required: ticked.code.required, baseTip: ticked.code.baseTip, epics: ticked.mark(ticked.tracker.epics),
    answerOwed: rowsOwingAnswers({ openRows: ticked.allOpen, openPrs: ticked.openPrs, closedRows: ticked.mark(ticked.tracker.closedRows) }),
    openRows: ticked.allOpen, claimedComments: ticked.tracker.claimedComments, unarmed: ticked.code.unarmed, closings: ticked.tracker.closings, trunkRed: ticked.code.trunkRed,
    offerHierarchy: ticked.tracker.chairmanRows === undefined ? undefined : { chairmanRows: ticked.tracker.chairmanRows },
    key: scope.key, repo: scopeRepoOf(scope), identities, ownerlessAsk });
}

/**
 * The lane listings `scopeTick` could not read, named for the refusal report: the pull-request list of the
 * scope's code repository and the Ready rows of its tracker repository, each only when that read was
 * refused (`null`).
 *
 * @param lanes the scope's lanes as read
 * @param lanes.prs the scope's open pull requests, or `null` for a refused read
 * @param lanes.readyRows the scope's Ready rows, or `null` for a refused read
 * @param lanes.scope the scope whose repositories are named
 * @returns one line per refused listing
 */
function refusedListings({ prs, readyRows, scope }: { prs: any[] | null; readyRows: any[] | null; scope: Scope; }): string[] {
  return [
    ...(prs === null ? [`the pull-request list of ${scope.code?.repo}`] : []),
    ...(readyRows === null ? [`the Ready rows of ${scope.tracker?.repo}`] : []),
  ];
}

/**
 * The repository `decide` is told the scope's readings under: its code repository, else its tracker's
 * (#4386: a scope with no tracker of its own still has pull requests to route).
 *
 * @param scope the declared project being ticked
 * @returns the code repository's name, or the tracker's when there is no code repository
 */
function scopeRepoOf(scope: Scope): string | undefined {
  return scope.code?.repo ?? scope.tracker?.repo;
}

/**
 * #4386: THE OWNER OF EACH PULL REQUEST OF A NON-PRIMARY SCOPE, by the ladder the primary's use -- the scope's own label, the row it names
 * (GitHub's resolution or a `Closes`/`Row:` line written `<owner/repo>#<n>`), then the row its branch number names. Before this `codeReadings`
 * never ran it, so every atomaut pull request ended at `ceo` ("NOBODY COULD BE NAMED") however plainly its branch named a live worker.
 *
 * THE ROWS ARE THE SCOPE'S OWN TRACKER'S when it declares one, else the primary's (`home`). With neither, the pull requests are returned as they were:
 * nothing is invented from rows nobody read. `defects` are the pull requests that still ended at `ceo` while naming a live claimant.
 * @param scope the declared project whose pull requests are owned
 * @param prs the scope's open pull requests, as read
 * @param seams the rows the owners are looked up in
 * @param seams.own the scope's own open rows
 * @param seams.home the primary's rows, when the scope has no tracker of its own
 */
function ownedPrsOf(scope: Scope, prs: any[], { own, home }: { own: any[]; home?: HomeRows }): { prs: any[]; defects: ResolverDefect[] } {
  const rows = scope.tracker === null ? home : { rows: own, repo: scope.tracker.repo, io: home?.io };
  if (rows === undefined) return { prs, defects: [] };
  const owned = withWaitingEdges(withScopedPrOwners(prs, rows.rows, { rowsRepo: rows.repo, io: rows.io }), rows.rows, { rowsRepo: rows.repo, dir: REVIEWER_STATE_DIR });
  return { prs: owned, defects: resolverDefectsOf(owned, rows.rows, rows.repo) };
}



/**
 * The words that tell an agent WHICH repository a keyed order is about, appended to its prompt. A prompt names `gh` commands with
 * a bare number (`gh issue edit 7 ...`), and the session that runs one in the primary's checkout would edit the PRIMARY's row 7.
 * @param scope the declared project the order belongs to
 */
function repositoryNote(scope: Scope) {
  const repos = [scope.code && `code \`${scope.code.repo}\``, scope.tracker && `rows \`${scope.tracker.repo}\``].filter(Boolean).join(", ");
  return `\n\nREPOSITORY \`${scope.key}\` (${repos}). A number in this order belongs to THAT repository, not the primary's: put `
    + "`--repo <owner/name>` on every `gh` command that names one, and read its name as `<key>#<n>`.";
}
