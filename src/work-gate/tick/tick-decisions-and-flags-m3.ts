/**
 * Split out of `src/work-gate/tick/tick-decisions-and-flags.ts` so every part stays within 500 lines (max-lines burndown, module 28 declarations).,Moved: ACCEPTANCE_GATE_SWITCH_ENV, GREEN_UNARMED_SWITCH_ENV, HomeRows, MAX_ACCEPTANCE_RUNS_PER_TICK, NO_TRACKER_READINGS, REVIEW_BLOCKED_SWITCH_ENV, StaleRefusalPort, TREE_WIDE_GUARDS_SWITCH_ENV, acceptanceJobOf, codeReadings, gateUnarmedOnAcceptance, logSeam, otherScopeTicks, outsideSwitchesOfHome, ownedPrsOf, pullRequestsOfOthers, readArmingOf, readScopeTrunkRed, recordStaleRefusal, recordTickFailures, scopeRepoOf, scopeTick, settleUnarmedPrs, staleRefusalMarker, staleRefusalRecorded, withEjections, withStaleRefusals, withWithheld. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { join } from "node:path";
import { type CanaryState } from "../../org-health/fleet-build-readings.ts";
import { REPO } from "../../project-identity.ts";
import { verifyCheckoutOf, withVerifyStamps } from "../../verify-stamp.ts";
import type { TicketPort } from "../../ticket-port/port.ts";
import { githubTicketAdapter, TRACKER } from "../../ticket-port/github-adapter.ts";
import { readTrunkRed, trunkOfCodeRepository } from "../../trunk-red.ts";
import { recordTickFailures as recordFailuresOf } from "../../failure-recorders.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claim-stall.ts";
import {
  requiredWhenNeeded, type UnarmedFacts, ownerOfPr, acceptanceGateOf, firstRefusalOf,
  treeWideGuardVerdict, settleOutsideArm, settleOutsideRefusals,
} from "../pr-orders/pr-gate-readings.ts";
import { allSlotsHeld } from "../../suite-slot-hold.ts";
import {
  treeWideGuardFilesIn, runTreeWideGuards, outsideGuardsOn, shadowGuardsVerdict, guardSweepJobOf,
  namedJobOf,
} from "../../lib/tree-wide-guard-org-side.ts";
import {
  outsideOwnedPathsOn, ownedPathsVerdict, ownedPathsJobOf, shadowOwnedPathsVerdict,
} from "../../owned-path-signoff.ts";
import { readFileSync } from "node:fs";
import { newestPerName } from "../../newest-check-run.ts";
import { decisionSwitchesPath, readSwitches } from "../../decision-provider.ts";
import { HOME_SETTINGS } from "../../project-config.ts";
import { printDiagnostic, processState } from "../../triage-provider.ts";
import {
  checkoutPullRequestMerge, orgSideAcceptanceEligibility, orgSideAcceptanceVerdict,
  installPullRequestCheckout, releasePullRequestCheckout, outsideAcceptanceOn,
  shadowAcceptanceVerdict, type OrgSideVerdict,
} from "../../acceptance-commands.ts";
import { withWaitingEdges } from "../pr-waits.ts";
import { withScopedPrOwners, resolverDefectsOf } from "../pr-owners.ts";
import type { ResolverDefect } from "../pr-owners.ts";
import { baseTipWhenRed } from "../causes/pr-checks.ts";
import { readReenqueueState, requeueEjected } from "../causes/pr-ejected.ts";
import {
  reviewBlocked, withEvidenceLabelAges, withPatchIds, withCheckMarkers,
} from "../causes/pr-reviews.ts";
import {
  defaultRun, inRepo, readWithFirstWaveTogether, repoNow,
} from "../reads/read-memo-and-exit.ts";
import {
  INSIDE, declaredIdentities, reviewTrustOf, type DeclaredIdentities,
} from "../../review-trust.ts";
import { rowsOwingAnswers } from "../causes/rows-answers.ts";
import { partitionUnclaimed } from "../causes/rows-claims.ts";
import { trackerReadings } from "../../work-gate.ts";
import {
  type ArmingPort, REVIEWER_STATE_DIR, type Scope, comparablePrFiles, tagged,
} from "../vocabulary.ts";
import { attempt } from "../../lib/attempt.ts";
import {
  armOne, armedReadingOf, armingPortOf, everyFamilyOff, readLanes, refusedListings,
  staleRefusalOf,
} from "./tick-decisions-and-flags-m1.ts";
import { decide, repositoryNote } from "./tick-decisions-and-flags-m2.ts";

/** The rows a scope without a tracker finds its pull requests' owners in: the primary tracker's, with the repository they live in and where the session labels' ending is read. */
export type HomeRows = { rows: any[]; repo: string; io?: Parameters<typeof withScopedPrOwners>[2]["io"]; };

/**
 * #4450 (move 1a of #4437): the tick's failure events go to `failure-ledger` (`failure-recorders.ts`). #4475: a keyed scope's `main` is recorded too, from the reading `scopeTick` already holds
 * (`keyedTrunkReds`, one per scope, each with the repository it is of: `red` is `undefined` for a scope with no code repository or a `main` that could not be read, `null` for a green one) -- no second ask of GitHub.
 */
export function recordTickFailures({ trunkRed, prs, keyedTrunkReds = [], stateDir = REVIEWER_STATE_DIR, now = Date.now() }: { trunkRed: ReturnType<typeof readTrunkRed>; prs: any[]; keyedTrunkReds?: { repo: string | undefined; red: ReturnType<typeof readScopeTrunkRed>; }[]; stateDir?: string; now?: number; }): void {
  recordFailuresOf({ trunkRed, keyedTrunkReds, prs, stateDir, now, ownerOf: ownerOfPr, homeRepo: REPO });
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
 * @param [home] #4386: the primary tracker's rows, which a scope without a tracker names its pull requests' owners from
 */
export function otherScopeTicks({ drain }: { drain: boolean; }, others: { scope: Scope; read: ReturnType<typeof readLanes>; }[], primaryPrs: any[], home?: HomeRows) {
  // (#3566, slice 2) Each repository's `main` is asked ONCE here, together, and handed to its tick: seven `ci.yml` reads were 3.5 s of waiting in a row.
  const trunkReds = readWithFirstWaveTogether((through) => others.map(({ scope }) => readScopeTrunkRed(scope, through)));
  return others.map(({ scope, read }, at) => scopeTick(scope, { drain }, { ...read, siblingPrs: [...primaryPrs, ...pullRequestsOfOthers(others, scope.key)], home },
    { code: (openPrs, ticked) => codeReadings(openPrs, ticked, trunkReds[at]), tracker: trackerReadings }));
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
 * The orders and readings of ONE NON-PRIMARY SCOPE, made from its own lanes. The primary project's tick is `main`'s own, and
 * stays where it is, so one declared project makes the calls it made before and the orders it made before.
 *
 * WHAT IT DOES NOT ASK, and why (each is the primary project's, or a later row's): the local git reads (`rowBranches`, claim
 * stalls) look at THIS checkout and its worktrees; `hostDrift`, the disk and the reviewer's credentials are
 * facts about the host; the scope's OWN `main` is asked (`codeReadings`' `trunkRed`, #3079) and the primary's is not; and Project-1 membership names a board, which 3d and 3f make a
 * declaration's. Each is passed as `undefined`, which `decide` reads as "not asked", so nothing here invents a reading.
 *
 * @param scope the declared project being ticked, from its own lanes
 * @param seams the org's drain state, bundled so it does not join the positional parameters
 * @param seams.drain whether the org is draining, which withholds the START causes from the orders
 * @param [read] the lanes, when the caller has already asked. #3095: `siblingPrs` are the open pull requests of the OTHER declared code repositories (already read, so the comparison costs no call), which B4 compares a row with too. #4386: `home` is the PRIMARY tracker's open rows and repository, which a scope with NO tracker of its own (agent-org's) takes its pull requests' owners from
 * @param [readings] the per-tick reads beyond the lanes; a test hands stubs, so no `gh` is spawned
 * @param readings.code the code-lane reading (`codeReadings`), or a test's stub
 * @param readings.tracker the tracker-lane reading (`trackerReadings`), or a test's stub
 * @param [identities] who the org declares, when the caller already has them; omitted reads the host
 * @param asked the machinery flag's reading, when a caller already has one
 * @param [asked.ownerlessAsk] the reading of `OWNERLESS_ASK_FLAG` (`prs.ownerlessAsk`), handed on to `decide`
 * @returns `defects`: the pull requests the ladder could not own though they name a live claimant; `trunkRed`: the scope's `main` as read, for the failure ledger (#4475), and `repo`: the code repository it is the `main` of (agent-org#674: a green reading carries no repository of its own, and the ledger ends a standing red by it)
 */
export function scopeTick(scope: Scope, { drain }: { drain: boolean; }, read: ReturnType<typeof readLanes> & { siblingPrs?: any[]; home?: HomeRows; } = readLanes(scope), readings: { code: typeof codeReadings; tracker: (lists: { allOpen: any[]; rows: any[]; }) => Omit<ReturnType<typeof trackerReadings>, "chairmanRows"> & { chairmanRows?: Set<number>; }; } = { code: codeReadings, tracker: trackerReadings }, identities?: DeclaredIdentities, { ownerlessAsk }: { ownerlessAsk?: boolean; } = {}): { orders: any[]; blocked: any[]; refused: string[]; defects: ResolverDefect[]; trunkRed: ReturnType<typeof readScopeTrunkRed>; repo: string | undefined; } {
  const { prs, readyRows, promotableRows, chairmanBlocked, openRows } = read;
  const openPrs = prs ?? [];
  const rows = readyRows ?? [];
  const allOpen = openRows ?? [];
  const code = inRepo(read.codeRepo, () => readings.code(openPrs, scope));
  const tracker = scope.tracker === null ? NO_TRACKER_READINGS : inRepo(read.trackerRepo, () => readings.tracker({ allOpen, rows }));
  const prFiles = comparablePrFiles([...openPrs, ...(read.siblingPrs ?? [])], { trackerRepo: scope.tracker?.repo });
  // WHAT THE TRACKER READINGS RETURN IS TAGGED HERE, not inside them: an epic or a closed row that carried no key would make `epic-7` and
  // `answer-owed/row-7` the primary's, whatever the reading that produced it.
  const mark = (list: any[] | null) => tagged(list, scope.key, read.trackerRepo) ?? [];
  const owned = ownedPrsOf(scope, code.prs, { own: allOpen, home: read.home });
  const orders = decide({ prs: owned.prs, readyRows: rows, promotableRows: promotableRows ?? [],
    chairmanBlocked: chairmanBlocked ?? [], prFiles, drain, required: code.required, baseTip: code.baseTip,
    epics: mark(tracker.epics), answerOwed: rowsOwingAnswers({ openRows: allOpen, openPrs, closedRows: mark(tracker.closedRows) }),
    openRows: allOpen, claimedComments: tracker.claimedComments, unarmed: code.unarmed, closings: tracker.closings, trunkRed: code.trunkRed,
    // #1085: a keyed tracker's chairman rows are offered first, as a home row's are (#4524); a scope with no tracker has none to ask about
    offerHierarchy: tracker.chairmanRows === undefined ? undefined : { chairmanRows: tracker.chairmanRows },
    key: scope.key, repo: scopeRepoOf(scope), identities, ownerlessAsk });
  return { orders: orders.map((order) => ({ ...order, prompt: `${order.prompt}${repositoryNote(scope)}` })),
    blocked: partitionUnclaimed(rows, prFiles, { rowBranches: null, openRows: allOpen }).blocked, refused: refusedListings({ prs, readyRows, scope }), defects: owned.defects, trunkRed: code.trunkRed, repo: scope.code?.repo };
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
 * Whether a scope's own `main` is red, as `readTrunkRed` says it -- `undefined` for a scope with no code repository, which has no `main` to ask.
 */
export function readScopeTrunkRed(scope: Scope, run?: (args: string[]) => string) {
  return scope.code === null ? undefined : readTrunkRed(run, trunkOfCodeRepository(scope.key, scope.code.repo));
}

/**
 * #3019: STAMP `ejection` ON THE PULL REQUESTS THE QUEUE EJECTED, so `stallReasonOf` -- which reads only the pull request --
 * can classify them. Absent is not `null`: a pull request nobody read stays unstamped and is never accused.
 */
export function withEjections(prs: any[], ejections: Map<number, unknown> | undefined) {
  if (!ejections || ejections.size === 0) return prs;
  return prs.map((pr) => (ejections.has(Number(pr?.number)) ? { ...pr, ejection: ejections.get(Number(pr.number)) } : pr));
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
 */
function ownedPrsOf(scope: Scope, prs: any[], { own, home }: { own: any[]; home?: HomeRows }): { prs: any[]; defects: ResolverDefect[] } {
  const rows = scope.tracker === null ? home : { rows: own, repo: scope.tracker.repo, io: home?.io };
  if (rows === undefined) return { prs, defects: [] };
  const owned = withWaitingEdges(withScopedPrOwners(prs, rows.rows, { rowsRepo: rows.repo, io: rows.io }), rows.rows, { rowsRepo: rows.repo, dir: REVIEWER_STATE_DIR }); // #4606: a wait on an open edge, at the head it began at
  return { prs: owned, defects: resolverDefectsOf(owned, rows.rows, rows.repo) };
}

/** agent-org#488: where the switch for `settleUnarmedPrs` is read; `off` restores the order as it was. */
export const GREEN_UNARMED_SWITCH_ENV = "A11IGN_PR_GREEN_UNARMED_BY_GATE";

/**
 * agent-org#488: THE ARMING READ OF ONE TICK, ITS EJECTIONS AND WHAT THE GATE DID ABOUT THE UNARMED ONES -- `readEjections(readUnarmed(...))` as it was, with
 * `settleUnarmedPrs` between that and the order. `null` is a refused read, as before. The revert is the `unarmed:` line below.
 */
export function readArmingOf(openPrs: any[], required: string[] | null, { scope = repoNow(), run = defaultRun, portFor = armingPortOf, env = process.env, log, state, now = Date.now(), refusals = {} }: {
  scope?: string; run?: (args: string[]) => string; portFor?: (scope: string) => ArmingPort; env?: Record<string, string | undefined>; log?: (line: string) => void; state?: CanaryState; now?: number;
  /** agent-org#1578: the seams of the shadow pass (`on`, `stateDir`, `switchesPath`, `verdictOf`), for a test that runs the tick's own chain; the tick passes none. */
  refusals?: Partial<Parameters<typeof settleOutsideRefusals>[1]>;
} = {}) {
  const say = log ?? ((line: string) => process.stderr.write(line));
  // agent-org#1573: THE OUTSIDE HOME OF ARMING, FIRST: behind `outside.arm` in the project's `decisions.json` (absent = off, and then nothing is read or written). What it arms leaves the unarmed list below.
  settleOutsideArm(openPrs, { scope, run, log: say });
  // agent-org#1578: THE OUTSIDE HOME OF THE DELIBERATE REFUSALS, behind `outside.refusals` (absent = off). SHADOW: it records beside the project's job and returns nothing this function acts on.
  settleOutsideRefusals(openPrs, { scope, run, log: say, stateDir: REVIEWER_STATE_DIR, ...refusals });
  const armed = armedReadingOf(openPrs, required, run);
  if (armed === null) return null;
  // a11ign#5125: BEFORE the orders -- an ejection that was not the PR's own is armed here and leaves `ejections`, so no owner is woken for it; the rest are today's `ejected` orders.
  const requeued = requeueEjected(armed.split.ejections, { prs: openPrs, scope, run, portFor, state: state ?? readReenqueueState(), now, log: say, evidence: armed.split.evidence });
  // agent-org#1502: the org-side acceptance verdict decides WHICH of the unarmed the gate may arm; the ones it withholds are named in the order, never armed.
  const gated = gateUnarmedOnAcceptance(armed.split.unarmed, { openPrs, scope, env, ...logSeam(log) });
  const settled = settleUnarmedPrs(gated.armable, { armed: armed.reading.armed.length, of: armed.candidates.length, portFor, scope, env, ...logSeam(log) });
  const unarmed = gated.withheld.length === 0 ? settled : withWithheld(settled, gated.withheld, { armed: armed.reading.armed.length, of: armed.candidates.length });
  return { unarmed, ejections: requeued.remaining, stranded: requeued.stranded, networkNotRequeued: requeued.networkNotRequeued };
}

/**
 * The log seam the arming settles take: present only when a caller said where to log, so the settle's own
 * `log === undefined` reading does not fire and stderr stays the default.
 *
 * @param log where a line about arming is said, when a caller named one
 * @returns the seam to spread into the settle's options
 */
function logSeam(log: ((line: string) => void) | undefined): { log?: (line: string) => void; } {
  return log === undefined ? {} : { log };
}

/** agent-org#1502: the unarmed list `settleUnarmedPrs` returned, with the ones acceptance withheld added back as `withheld` so the order names them. */
function withWithheld(settled: number[] | UnarmedFacts, withheld: { number: number; why: string; }[], counts: { armed: number; of: number; }): UnarmedFacts {
  const facts: UnarmedFacts = Array.isArray(settled) ? { numbers: settled, ...counts } : settled;
  const numbers = [...facts.numbers, ...withheld.map((w) => w.number)].sort((a, b) => a - b);
  return { ...facts, numbers, withheld };
}

/**
 * agent-org#488 (Phase 1 of a11ign/a11ign#4505): A LONE UNARMED PULL REQUEST IS ARMED BY THE GATE, AND A MANAGER IS WOKEN ONLY WHEN EVERY CANDIDATE IS UNARMED.
 *
 * The cause's own declaration says the act is one command and the judgment is the fork between "this pull request missed its arming event" and "the arming
 * credential is refusing, so nothing in the repository can arm anything" (#1969). The fork is a count the gate already holds, and this reads it:
 *
 *  - ONE candidate unarmed, or several unarmed beside at least one that IS armed: the credential works, so the gate arms each unarmed one through the code-host
 *    port (`arm-pr`'s own command, with its hold, authorship, ejection and blocker checks) and records it with one `postDecision` on the pull request. No order.
 *  - SEVERAL candidates unarmed and none armed: the signature of the outage. The gate arms NOTHING and the order goes to the manager with the count in it,
 *    because getting that fork wrong is the failure this cause exists to end.
 *
 * EVERY DOUBT IS A WAKE, as #490 did it. A pull request the gate did not arm (the command refused, held it, found an open blocker, or the read-back says it is not
 * armed) stays in the order, with what the gate saw. The count is of POSITIVELY armed candidates: one the read did not cover is not evidence the credential works.
 *
 * THE SWITCH: `A11IGN_PR_GREEN_UNARMED_BY_GATE=off` in the tick's environment returns the list as it is, with no write and no port asked, and the order is today's.
 * The one-line revert in code is the call site in `readArmingOf`: `unarmed: settleUnarmedPrs(...)` back to `unarmed: split.unarmed`. Live cutover, no shadow phase.
 *
 * @param unarmed the candidates still unarmed once the ejected ones were split out (`readEjections`)
 * @param armed how many candidates the read says ARE armed now; `of` is how many candidates there were
 * @param armed.armed how many candidates the read says ARE armed now
 * @param armed.of how many candidates there were
 * @param armed.portFor the arming port of one repository, by `owner/name`: the only way this function reaches the code host or a tracker
 * @param [armed.env] the tick's environment, which holds the `A11IGN_PR_GREEN_UNARMED_BY_GATE` switch
 * @param [armed.log] where a line about arming is said, stderr by default
 * @param [armed.now] the clock the record's `runId` is made from, injected so a test moves time
 * @param [armed.scope] the repository the pull requests belong to, `repoNow()` by default
 * @returns the facts the order is made from: `unarmed` itself when the switch is off or nothing is unarmed, else the ones the gate did not arm
 */
export function settleUnarmedPrs(unarmed: number[], { armed, of, portFor, env = process.env, log = (line) => process.stderr.write(line), now = Date.now(), scope = repoNow() }: {
  armed: number; of: number; portFor: (scope: string) => ArmingPort; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string;
}): number[] | UnarmedFacts {
  if (env[GREEN_UNARMED_SWITCH_ENV] === "off" || unarmed.length === 0) return unarmed;
  if (unarmed.length > 1 && armed === 0) return { numbers: unarmed, of, armed };
  const left: number[] = [];
  const tried: { number: number; why: string; }[] = [];
  for (const number of unarmed) {
    const why = armOne(number, scope, portFor, now, log);
    if (why !== null) { left.push(number); tried.push({ number, why }); }
  }
  return left.length === 0 ? [] : { numbers: left, of, armed, tried };
}

/** agent-org#1502: where the org-side acceptance gate is switched ON. OPT-IN, unlike `GREEN_UNARMED_SWITCH_ENV`: it runs a command the pull request names, on the host. */
export const ACCEPTANCE_GATE_SWITCH_ENV = "A11IGN_PR_ACCEPTANCE_BY_GATE";

/** agent-org#1503: where the org-side TREE-WIDE GUARDS are switched ON. A second, independent switch: it runs the pull request's own test files, on the host. */
export const TREE_WIDE_GUARDS_SWITCH_ENV = "A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE";

/** How many org-side runs (acceptance commands and guard runs together) one tick may RUN; the rest are withheld "deferred" and run on a later tick, so one tick is never the length of a suite times a queue. */
export const MAX_ACCEPTANCE_RUNS_PER_TICK = 2;

/**
 * agent-org#1502 (ADR 0045 cut c): THE ORG-SIDE VERDICTS GATE ARMING. Of the unarmed candidates, the same-repository `agent/*` ones by a declared
 * identity (`orgSideAcceptanceEligibility`, and ONLY those) get each switched-on family run on the host, in a checkout of the pull request's merge ref, and
 * are armed only on a `pass` of every one AT THEIR CURRENT HEAD; the rest of the unarmed are returned untouched. A verdict is remembered by head (`pass` and
 * `fail`, never `not-run`), so a failing pull request is not re-run every tick and a push is. Two families: the pull request's acceptance command
 * (#1502) and its tree-wide guards (#1503), which are a11ign's `guardSweep` read on the org side.
 *
 * SWITCHES: `A11IGN_PR_ACCEPTANCE_BY_GATE=on` and `A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE=on`, each alone. Both off (the default), `armable` is `unarmed` and
 * nothing is read, checked out or run. The one-line revert in code is the call site in `readArmingOf`.
 *
 * @returns `armable` for `settleUnarmedPrs`, `withheld` for the order
 */
export function gateUnarmedOnAcceptance(unarmed: number[], { openPrs, scope, env = process.env, declared = declaredIdentities(), verdictOf, guardsOf, stateDir = REVIEWER_STATE_DIR, log = (line: string) => process.stderr.write(line), outsideSwitches = outsideSwitchesOfHome }: {
  openPrs: any[]; scope: string; env?: Record<string, string | undefined>; declared?: DeclaredIdentities; verdictOf?: (pr: any) => OrgSideVerdict;
  /** agent-org#1580: the project's `.agent-org/decisions.json` switches, read only when something could use them. `outside.guards` ON records a SHADOW guard verdict and arms nothing. */
  outsideSwitches?: () => Readonly<Record<string, unknown>>;
  guardsOf?: (pr: any) => OrgSideVerdict; stateDir?: string; log?: (line: string) => void;
}): { armable: number[]; withheld: { number: number; why: string; }[]; } {
  const acceptanceOn = env[ACCEPTANCE_GATE_SWITCH_ENV] === "on";
  const guardsOn = env[TREE_WIDE_GUARDS_SWITCH_ENV] === "on";
  if (unarmed.length === 0) return { armable: unarmed, withheld: [] };
  const switches = outsideSwitches();
  const shadowGuards = !guardsOn && outsideGuardsOn(switches);
  const shadowAcceptance = !acceptanceOn && outsideAcceptanceOn(switches);
  const shadowOwned = outsideOwnedPathsOn(switches);
  if (everyFamilyOff({ acceptanceOn, guardsOn, shadowGuards, shadowAcceptance, shadowOwned })) return { armable: unarmed, withheld: [] };
  const byDeclaredIdentity = (pr: any) => reviewTrustOf(pr, declared) === INSIDE;
  const file = join(stateDir, "acceptance-verdicts.json");
  const remembered: Record<string, OrgSideVerdict> = readJsonObject(file);
  let ran = 0;
  const repoRoot = env.A11IGN_ACCEPTANCE_REPO_ROOT ?? process.cwd();
  const checkout = () => checkoutPullRequestMerge({ repoRoot, scratch: join(stateDir, "acceptance-checkouts") });
  const keepVerdict = (key: string, verdict: OrgSideVerdict, number: number) => {
    remembered[key] = verdict;
    const written = attempt(() => writeJsonObject(file, remembered));
    if (!written.ok) log(`acceptance-gate: COULD NOT REMEMBER the verdict of #${number} (${String((written.error as any)?.message ?? written.error).split("\n")[0].slice(0, 120)}) -- it is run again.\n`);
  };
  /** One family's verdict for one pull request: remembered by head, deferred past the per-tick limit, and remembered only when it is a `pass` or a `fail`. */
  const familyOf = (family: string, deferredWhy: string, produce: (pr: any) => OrgSideVerdict) => (pr: any): OrgSideVerdict => {
    const key = `${scope}#${pr.number}@${pr.headRefOid}${family === "" ? "" : `:${family}`}`;
    const known = remembered[key];
    const knownVerdict = known !== undefined && (known.kind === "pass" || known.kind === "fail");
    if (knownVerdict) return known;
    if (ran >= MAX_ACCEPTANCE_RUNS_PER_TICK) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: deferredWhy };
    if (allSlotsHeld(env)) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: "deferred to a later tick (every test suite slot on this host is held)" };
    ran++;
    const verdict = produce(pr);
    if (verdict.kind !== "not-run") keepVerdict(key, verdict, pr.number);
    return verdict;
  };
  const acceptance = verdictOf ?? familyOf("", "acceptance is deferred to a later tick (the per-tick run limit)", (pr) =>
    orgSideAcceptanceVerdict(pr, { byDeclaredIdentity, baseRepo: scope, checkout: checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot }) }));
  const guards = guardsOf ?? familyOf("tree-wide-guards", "tree-wide guards are deferred to a later tick (the per-tick run limit)", (pr) =>
    treeWideGuardVerdict(pr, { eligible: (p) => orgSideAcceptanceEligibility(p, { byDeclaredIdentity, baseRepo: scope }), checkout: checkout(), prepare: installPullRequestCheckout(),
      discover: (cwd) => treeWideGuardFilesIn(cwd), run: (files, cwd) => runTreeWideGuards(files, cwd), release: releasePullRequestCheckout({ repoRoot }) }));
  /** agent-org#1580: the outside home's SHADOW. The verdict is recorded in the log, `blocks` is false, and the gate is handed `null` (the org said nothing), so it arms exactly as without the flag. */
  const shadowOf = (pr: any): null => {
    const shadow = shadowGuardsVerdict(pr, { switches, verdictOf: guards, job: guardSweepJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
    if (shadow.on) log(`outside-guards: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
    return null;
  };
  /** agent-org#1598: the outside home of `ownedPaths`, SHADOW only. Recorded in the log and returns nothing: it is not a family of the gate, so it never withholds an arming. */
  const eligibleOf = (pr: any) => orgSideAcceptanceEligibility(pr, { byDeclaredIdentity, baseRepo: scope });
  const shadowOwnedOf = (pr: any): void => {
    const shadow = shadowOwnedPathsVerdict(pr, { switches, verdictOf: (p) => ownedPathsVerdict(p, { eligible: eligibleOf }), job: ownedPathsJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
    if (shadow.on) log(`outside-ownedpaths: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
  };
  /** agent-org#1579: the outside home of the acceptance family's SHADOW. The verdict is the one `acceptance` remembers by head, so a shadow costs no more run than the gate would; blocks nothing. */
  const shadowAcceptanceOf = (pr: any): null => {
    const shadow = shadowAcceptanceVerdict(pr, { switches, job: acceptanceJobOf(newestPerName(pr?.statusCheckRollup ?? [])), verdictOf: acceptance, byDeclaredIdentity, baseRepo: scope,
      checkout: checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot }) });
    if (shadow.on) log(`outside-acceptance: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
    return null;
  };
  const gated = acceptanceGateOf(unarmed, {
    prOf: (number) => openPrs.find((pr) => Number(pr.number) === number),
    gateOf: (pr) => {
      if (!eligibleOf(pr).eligible) return null;
      // The shadows log and return nothing; the real families below decide alone, so a switched-on gate is never skipped because a shadow is on beside it.
      if (shadowOwned) shadowOwnedOf(pr);
      if (shadowGuards) shadowOf(pr);
      if (shadowAcceptance) shadowAcceptanceOf(pr);
      return firstRefusalOf([...(acceptanceOn ? [acceptance(pr)] : []), ...(guardsOn ? [guards(pr)] : [])]);
    },
  });
  for (const { number, why } of gated.withheld) log(`acceptance-gate: #${number} is NOT armed -- ${why}.\n`);
  return gated;
}

/** agent-org#1580: the switches of the project this tool serves; absent or unusable is `{}`, which is every flag off. */
const outsideSwitchesOfHome = () => readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: printDiagnostic, state: processState, read: readFileSync });

/** agent-org#1579: the a11ign `acceptance` job's verdict on a head (see `namedJobOf`); `null` is read by the shadow as not-compared, never as agreement. */
export const acceptanceJobOf = (rollup: { name?: string; conclusion?: string | null; }[] | null | undefined): "pass" | "fail" | null => namedJobOf(rollup, "acceptance");

/** agent-org#489: where the switch for `withStaleRefusals` is read; `off` restores the order as it was. */
export const REVIEW_BLOCKED_SWITCH_ENV = "A11IGN_PR_REVIEW_BLOCKED_BY_GATE";

/** What `withStaleRefusals` is given for one repository: the ticket port's one write, the record on the pull request. */
export type StaleRefusalPort = Pick<TicketPort, "postDecision">;

/**
 * agent-org#489 (Phase 1 of a11ign/a11ign#4505): A REFUSAL POSTED AT AN OLDER HEAD THAN THE PULL REQUEST HAS NOW ORDERS NO ONE, AND THE GATE SAYS SO ON THE PULL REQUEST.
 *
 * The cause's own declaration names this arm as the one only reading settles: `dismiss_stale_reviews` does not clear a `CHANGES_REQUESTED`, so one may stand at a
 * head the author has since replaced (#2049 sat seven hours on one). The reading is a comparison of the review's `commit.oid` with `headRefOid`, data the gate
 * already holds, so the gate does it. What the order asked of the author or the manager (compare, then route) has nothing left to decide:
 *  - the rework is not owed for a head the review never saw (`staleRefusalOf`; an equal patch is the one case it keeps), so the author is not asked for it;
 *  - the fresh look IS owed, and it is the reviewer seat's, which `draft-awaiting-verdict` asks for any green head that carries no verdict at its patch -- the
 *    same cause that already starts `reviewer-<n>` for an AWAITING_REVIEW pull request (#3592). `pr-review-blocked` asking a manager too was a second order for one fact.
 *
 * A REFUSAL AT THE CURRENT HEAD IS UNCHANGED, and is ordered to its labelled owner session directly (`reviewBlockedOrders`'s `ownedBy`) with the manager's set
 * order only for the unowned ones. That routing was already the cause's code; this row adds the comparison in front of it and does not move it.
 *
 * ONE RECORD PER REFUSAL, FOUND IN THE PULL REQUEST'S OWN COMMENTS (the list this tick already read), so a standing stale refusal is said once and not once a tick,
 * and a pull request whose record cannot be posted stays in the order: THE RECORD FIRST, THE STAMP AFTER, so a refusal nobody was told of is never one nobody is
 * ordered about. The stamp (`staleRefusal`) names the commit it was made for.
 *
 * THE SWITCH: `A11IGN_PR_REVIEW_BLOCKED_BY_GATE=off` in the tick's environment returns the pull requests untouched, with no write and no port asked, and the
 * order is today's. The one-line revert in code is the `withStaleRefusals(...)` wrapper in `codeReadings` and in `main`'s `decideArgs`. Live cutover, no shadow phase.
 *
 * @param prs the pull requests as the rest of the tick will read them (`withPatchIds` first: the patch comparison is read off them)
 * @param required the required checks, which `reviewBlocked`'s population is derived from
 * @param portFor the ticket port of one repository, by `owner/name`: the only way this function reaches a tracker
 * @param [portFor.portFor] the ticket port of one repository, by `owner/name`
 * @param [portFor.env] the tick's environment, which holds the `A11IGN_PR_REVIEW_BLOCKED_BY_GATE` switch
 * @param [portFor.log] where a line about the record is said, stderr by default
 * @param [portFor.now] the clock the record's `runId` is made from, injected so a test moves time
 * @param [portFor.scope] the repository the pull requests belong to, `repoNow()` by default
 * @returns `prs` itself when the switch is off or none is stale, else the same list with `staleRefusal` stamped on the ones whose record is on the pull request
 */
export function withStaleRefusals(prs: any[], required: string[] | null, { portFor = (scope: string): StaleRefusalPort => githubTicketAdapter({ run: defaultRun, scope }),
    env = process.env, log = (line: string) => { process.stderr.write(line); }, now = Date.now(), scope = repoNow() }: {
  portFor?: (scope: string) => StaleRefusalPort; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string;
} = {}): any[] {
  if (env[REVIEW_BLOCKED_SWITCH_ENV] === "off") return prs;
  const byNumber = new Map(prs.map((pr) => [Number(pr?.number), pr]));
  const stamped = new Map<number, string>();
  for (const { number } of reviewBlocked(prs, required)) {
    const pr = byNumber.get(number);
    const oid = staleRefusalOf(pr);
    if (oid === null) continue;
    if (staleRefusalRecorded(pr, oid)) { stamped.set(number, oid); continue; }
    try {
      const head = recordStaleRefusal({ pr, number, oid, portFor, scope, now });
      log(`pr-review-blocked: #${number} was refused at ${oid.slice(0, 8)}, the head is ${head.slice(0, 8)} -- recorded on it, no order.\n`);
    } catch (err) {
      log(`pr-review-blocked: COULD NOT RECORD the stale refusal on #${number} (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}) -- it stays in the order.\n`);
      continue;
    }
    stamped.set(number, oid);
  }
  return stamped.size === 0 ? prs : prs.map((pr) => (stamped.has(Number(pr?.number)) ? { ...pr, staleRefusal: stamped.get(Number(pr.number)) } : pr));
}

/** Whether the pull request's own comments already carry the record for this refusal. */
const staleRefusalRecorded = (pr: any, oid: string): boolean =>
  Array.isArray(pr?.comments) && pr.comments.some((c: any) => String(c?.body ?? "").includes(staleRefusalMarker(oid)));

function recordStaleRefusal({ pr, number, oid, portFor, scope, now }: { pr: any; number: number; oid: string; portFor: (scope: string) => StaleRefusalPort; scope: string; now: number; }): string {
  const head = String(pr.headRefOid);
  portFor(scope).postDecision({ tracker: TRACKER, scope, id: number }, { role: "work-gate", runId: `tick-${now}`, kind: "pr-review-blocked", text:
    `**work-gate, pr-review-blocked:** the review holding this pull request (\`CHANGES_REQUESTED\`) was posted at \`${oid.slice(0, 8)}\`, and the head is now \`${head.slice(0, 8)}\`, `
    + "pushed after it. The review is not about this head, so neither its author nor a manager was ordered about it (agent-org#489). Only a newer review lifts it, and "
    + "the reviewer seat is asked for one by `draft-awaiting-verdict`, as for any head with no review at its patch.\n\n"
    + `<!-- ${staleRefusalMarker(oid)} -->` });
  return head;
}

/** The token a record carries, so the next tick's read of the pull request's own comments finds it and says nothing twice. */
const staleRefusalMarker = (oid: string) => `stale-refusal: ${oid}`;
