/**
 * The repository comes from the project's declaration, never a literal.
 * Every GitHub read in this file goes through the code host's rows, never a search.
 * The log readers re-exported here live in `ci-log-lines.ts`, which must read no project declaration.
 * The incident row is the only state: nothing is kept in a file.
 */
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { rows } from "../plugins/rows.ts";
import type { RecentRunRead, RedCheckRead } from "../plugins/contracts/code-host-rows-classes.types.ts";
import { decide, MAX_STATE_BYTES, type Decision, type DecisionDeps, type Question } from "../decisions/decision-provider.ts";
import { CI_CLASS, ERROR_LINE, FAILING_ASSERTION, LOG_LINES_KEPT, LOG_TIMESTAMP, NOT_THE_FAILURE, rateLimitOrLostRunner, READS_OUTSIDE, withoutColour } from "./ci-log-lines.ts";
import { attempt } from "../lib/attempt.ts";
import { MAX_LINE_CHARS, type HeldOrder, type OrderLike, type ReleasedOrder, type RedPr, type Run, type SharedGroup, type Standing } from "../ci-failure-class/shared-failure-groups.ts";
import { HOLD_MAX_MS, markerOf, readRows, recordIncident, refreshFixed, refusedOf, standingOf, type IncidentRow } from "../ci-failure-class/shared-failure-rows.ts";
import { holdSharedFailures, notedAs } from "../ci-failure-class/shared-failure-groups.ts";

export { CI_CLASS, ERROR_LINE, LOG_TIMESTAMP, NOT_THE_FAILURE, rateLimitOrLostRunner, READS_OUTSIDE };
export type { FailureSignature, RedCheck, RedPr, Run, SharedGroup } from "../ci-failure-class/shared-failure-groups.ts";
export { holdSharedFailures, notedAs, readSignature, sharedFailureGroups, touchesDiff } from "../ci-failure-class/shared-failure-groups.ts";
export { recordIncident, refreshFixed, readRows, SHARED_FAILURE_LABEL, standingOf } from "../ci-failure-class/shared-failure-rows.ts";

export const CI_FAILURE_CLASSES = Object.freeze(["own-defect", "flaky", "another-repository-changed", "infrastructure", "stale-merge-ref"] as const);
export type CiFailureClass = (typeof CI_FAILURE_CLASSES)[number];
type CiFailureRoute = "owner" | "rerun-once" | "cross-repo-incident" | "rerun-after-reset" | "push-or-update-branch";

/** At most this many error lines are sent, so the state stays a few fields and never a log. */
export const MAX_ERROR_LINES = 40;
/** Room left under the decision seam's own state limit for the fields that are not error lines. */
const FACTS_HEADROOM_BYTES = 512;
const QUESTION = "class";
const INSTRUCTIONS = "A pull request's CI check is red. From the failing test's error lines and the facts, which class is the failure?";

/** What is known about one red check. The four booleans are computed in code; `rerunAlready` is whether this run was already rerun once. */
type CiFailureFacts = {
  /** The same test is red on `main` at the same time. */
  redOnMain: boolean;
  /** The same test is red on other open pull requests at the same time. */
  redOnOtherPrs: boolean;
  /** The test reads outside its repository (another repository's checkout, the network, the host). */
  readsOutsideRepository: boolean;
  /** The error text is a rate limit or a runner that was lost. */
  rateLimitOrRunnerLost: boolean;
  rerunAlready: boolean;
  /**
   * agent-org#1524: the acceptance gate could not read the diff, because the merge commit the run checked out has no parents (a superseded merge). A rerun checks out that same
   * commit, so it cannot clear it. Absent is `false`, so a caller that does not read it is today's classifier.
   */
  staleMergeRef?: boolean;
};
export type CiFailure = CiFailureFacts & { errorLines: readonly string[] };
type CiFailureDecision = {
  failureClass: CiFailureClass;
  route: CiFailureRoute;
  /** `jev` when the provider chose the class, else `none`. */
  via: "jev" | "none";
  /** The provider's answer was replaced by the rule (or never asked); `reason` says why. */
  fellBack: boolean;
  reason?: string;
  confidence?: number;
};

/** The class of a run that checked out a superseded merge commit (agent-org#1524). Offered to the provider only when {@link CiFailureFacts.staleMergeRef} was READ true. */
const STALE_REF = "stale-merge-ref" satisfies CiFailureClass;

const CRITERIA: Readonly<Record<CiFailureClass, string>> = Object.freeze({
  "own-defect": "the failure comes from this pull request's own change: the error names code or a test it touched and nothing else explains it.",
  flaky: "the test passes and fails without a change: a timing, ordering or race error, red on this pull request alone and not on main.",
  "another-repository-changed": "the test reads another repository or a pinned dependency, and that repository changed: the same test is red on main or on other pull requests.",
  infrastructure: "the runner, the network or a rate limit failed, whatever the code did.",
  [STALE_REF]: "the acceptance gate could not read the diff because the merge commit the run checked out is a superseded one with no parents: the pull request's own change is not what failed, and a rerun checks out the same commit.",
});

const ROUTES: Readonly<Record<CiFailureClass, CiFailureRoute>> = Object.freeze({
  "own-defect": "owner",
  flaky: "rerun-once",
  "another-repository-changed": "cross-repo-incident",
  infrastructure: "rerun-after-reset",
  [STALE_REF]: "push-or-update-branch",
});

const stateOf = (failure: CiFailure, errorLines: readonly string[]) => ({
  errorLines,
  redOnMain: failure.redOnMain,
  redOnOtherPrs: failure.redOnOtherPrs,
  readsOutsideRepository: failure.readsOutsideRepository,
  rateLimitOrRunnerLost: failure.rateLimitOrRunnerLost,
  ...(failure.staleMergeRef === true ? { staleMergeRef: true } : {}),
});

/**
 * The classes the provider may pick: {@link STALE_REF} only when its fact was read, so a provider cannot route an ordinary red to a push.
 * @param failure the red check's facts
 */
const criteriaFor = (failure: CiFailure): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(CRITERIA).filter(([failureClass]) => failureClass !== STALE_REF || failure.staleMergeRef === true));

const isClass = (value: unknown, failure: CiFailure): value is CiFailureClass =>
  typeof value === "string" && Object.hasOwn(criteriaFor(failure), value);

/**
 * CLASSIFY ONE RED CHECK AND NAME WHERE IT GOES. Never throws and always returns a class: the provider's when it answered at or over the floor, {@link fallbackClass} otherwise.
 * `deps` is `decide`'s (the host, the switches, the log); pass `id` (the causeKey) so `recordOutcome` can later say whether the class was right.
 * The provider only classifies: the gate reruns, labels or comments from the route, and the facts are read by code and never asked of the provider.
 * It is called from `wake.ts`, not the gate, because the gate is synchronous and a provider call is not.
 * @param failure the red check's facts and its error lines
 * @param deps the decision seam's dependencies
 */
export async function classifyCiFailure(failure: CiFailure, deps: DecisionDeps): Promise<CiFailureDecision> {
  const fallback = fallbackClass(failure);
  const question: Question = { type: "choice", instructions: INSTRUCTIONS, criteria: criteriaFor(failure), fallback };
  const decision = await decide("ci-failure-class", { state: stateOf(failure, trimErrorLines(failure.errorLines)), questions: { [QUESTION]: question }, deps });
  return decisionOf(failure, fallback, decision);
}

/**
 * The decision the classifier returns: the provider's class when it is one the failure may take, the fallback otherwise, with the route the class names.
 * @param failure the red check's facts
 * @param fallback the class the rule gives
 * @param decision what the decision seam answered
 */
function decisionOf(failure: CiFailure, fallback: CiFailureClass, decision: Decision): CiFailureDecision {
  const answer = decision.answers[QUESTION];
  const failureClass = isClass(answer.value, failure) ? answer.value : fallback;
  return {
    failureClass,
    route: routeFor(failureClass, { rerunAlready: failure.rerunAlready }),
    via: decision.via,
    fellBack: decision.fellBack,
    ...(answer.reason === undefined && decision.reason === undefined ? {} : { reason: answer.reason ?? decision.reason }),
    ...(answer.confidence === undefined ? {} : { confidence: answer.confidence }),
  };
}

/**
 * The first non-blank lines with colour codes removed and each line cut, kept under {@link MAX_ERROR_LINES} and the bytes the seam allows beside the facts.
 * @param lines the log's lines, in order
 */
export function trimErrorLines(lines: readonly string[]): string[] {
  const kept: string[] = [];
  for (const raw of lines) {
    if (!keepLine(kept, raw)) break;
  }
  return kept;
}

function keepLine(kept: string[], raw: string): boolean {
  const line = withoutColour(raw).trim().slice(0, MAX_LINE_CHARS);
  if (line === "") return true;
  if (kept.length >= MAX_ERROR_LINES || bytesWith(kept, line) > MAX_STATE_BYTES) return false;
  kept.push(line);
  return true;
}

/** The bytes the state would take with `line` kept after `kept`: the headroom, each kept line's JSON bytes and a separator, and the line's own. */
function bytesWith(kept: readonly string[], line: string): number {
  const keptBytes = kept.reduce((bytes, each) => bytes + Buffer.byteLength(JSON.stringify(each)) + 1, FACTS_HEADROOM_BYTES);
  return keptBytes + Buffer.byteLength(JSON.stringify(line)) + 1;
}

/**
 * The class's route. A flaky failure is rerun ONCE: one already rerun goes to its owner, never a second rerun.
 * @param failureClass the failure's class
 * @param args the facts the route reads
 * @param args.rerunAlready whether this run was already rerun once
 */
export function routeFor(failureClass: CiFailureClass, { rerunAlready }: { rerunAlready: boolean; }): CiFailureRoute {
  return failureClass === "flaky" && rerunAlready ? ROUTES["own-defect"] : ROUTES[failureClass];
}

/**
 * THE RULE WITH NO PROVIDER. A rate-limit or runner-lost text is infrastructure FIRST, because a runner lost on `main` too is still not a repository that changed; the same test red on
 * `main` is another repository's change; everything else is the pull request's own defect, which is today's order unchanged.
 * A superseded merge commit the acceptance gate could not read is {@link STALE_REF} (#1524): after the runner, before `main`, since `main` being red says nothing about it.
 * @param facts the red's facts: the rate-limit or lost-runner read, the stale-merge read, and whether `main` is red
 */
export function fallbackClass(facts: Pick<CiFailureFacts, "redOnMain" | "rateLimitOrRunnerLost" | "staleMergeRef">): CiFailureClass {
  if (facts.rateLimitOrRunnerLost) return "infrastructure";
  if (facts.staleMergeRef === true) return STALE_REF;
  return facts.redOnMain ? "another-repository-changed" : "own-defect";
}

/**
 * The line the order and the decision log carry: the class, the route and who chose.
 * @param d the decision the line describes
 */
export const classLine = (d: CiFailureDecision): string => `CI failure class: ${d.failureClass} -> ${d.route} (${d.via === "jev" ? "provider" : "rule"}${d.reason === undefined ? "" : `: ${d.reason}`})`;


/** The code host's program, as an injected seam: the arguments, the stdout back. The code host's operations below are run on it. */
export type Gh = (args: string[]) => string;
/** The pull request a red order is about: `repo` is `owner/name`, and `head8` is the head the order's cause key carries. */
type RedPullRequest = { repo: string; number: number; head8: string };

/** A run this recent counts as "at the same time". A red `main` from last week is a different failure. */
const SAME_TIME_MS = 6 * 60 * 60 * 1000;
const RUNS_LISTED = 50;
const MAIN_RUNS_LISTED = 10;
const MAX_ASSERTIONS_NAMED = 5;
/**
 * agent-org#1185: THE FAILING ASSERTION LINES of a failure, for the order a same-head re-fail sends. Only the lines that say a TEST failed ({@link FAILING_ASSERTION}), so a passing
 * test's printed "rate limit" is not quoted; and when the log names no test (a step that failed before any ran) the first error lines are the best the log has, never nothing.
 * @param errorLines the log's error lines
 */
export function failingAssertionLines(errorLines: readonly string[]): string[] {
  const named = errorLines.filter((line) => FAILING_ASSERTION.test(line));
  return (named.length > 0 ? named : errorLines.filter((line) => !NOT_THE_FAILURE.test(line))).slice(0, MAX_ASSERTIONS_NAMED).map((line) => line.trim());
}
/** The acceptance gate's own words for a merge commit with no parents, whose diff it cannot read. */
const STALE_MERGE_REF = /the diff could not be read|could not read the diff/;

type WorkflowRun = RecentRunRead;

const recent = (run: WorkflowRun, now: number): boolean => now - Date.parse(String(run.updatedAt)) <= SAME_TIME_MS;

/**
 * THE FACTS OF ONE RED PULL REQUEST, or `null` when they could not be read or there is nothing red at the head the order names (the head moved, or the red check is not an Actions job).
 * The first failing check that is not the roll-up `gate` is the one classified (the roll-up's log names no cause, #5151): a pull request with several red checks is told about the first,
 * and the order's own text still lists them all. The log's colour codes are stripped once, here, so a coloured error line matches its pattern.
 * @param pr the red pull request these facts are read of
 * @param pr.repo its repository
 * @param pr.number its number
 * @param pr.head8 its head's first 8 characters
 * @param gh the `gh` the log and run reads go through
 * @param options the injected clock and the rate-limit read, both optional
 * @param options.now an injected clock, so "at the same time" is testable
 * @param options.flags {@link CI_CLASS}: the rate-limit read of the failing assertions (#1166); the default is today's read of the whole log
 * @param options.flags.assertionsOnly whether only a named failing assertion's lines are read for the rate-limit text
 */
export function readCiFailure({ repo, number, head8 }: RedPullRequest, gh: Gh, options: { now?: number; flags?: { assertionsOnly: boolean } } = {}): CiFailure | null {
  const { now = Date.now(), flags = CI_CLASS } = options;
  const red = rows().redCheckOf({ repo, number, head8, run: gh });
  if (red === null) return null;
  return failureOf(red, { repo, gh, now, flags });
}

type ReadScope = { repo: string; gh: Gh; now: number; flags: { assertionsOnly: boolean } };

function failureOf(red: RedCheckRead, scope: ReadScope): CiFailure {
  return { ...recentFactsOf(red, scope), rerunAlready: red.runAttempt > 1, ...(STALE_MERGE_REF.test(withoutColour(red.log)) ? { staleMergeRef: true } : {}) };
}

function recentFactsOf(red: RedCheckRead, scope: ReadScope) {
  const log = withoutColour(red.log);
  const errorLines = log.split("\n").filter((line) => ERROR_LINE.test(line)).slice(-LOG_LINES_KEPT);
  return { errorLines, ...runFactsOf(red, scope), readsOutsideRepository: errorLines.some((line) => READS_OUTSIDE.test(line)), rateLimitOrRunnerLost: rateLimitOrLostRunner(log, scope.flags) };
}

function runFactsOf(red: RedCheckRead, { repo, gh, now }: ReadScope): { redOnMain: boolean; redOnOtherPrs: boolean } {
  const onMain = rows().recentRunsOf({ repo, kind: "on-main", limit: MAIN_RUNS_LISTED, run: gh });
  const failing = rows().recentRunsOf({ repo, kind: "failing-for-pull-requests", limit: RUNS_LISTED, run: gh });
  return { redOnMain: redOnMainNow(onMain, red.workflow, now), redOnOtherPrs: redOnOtherPrsNow(failing, { workflow: red.workflow, branch: red.branch, now }) };
}

/**
 * Does another branch's recent run of `workflow` fail too? Compared by BRANCH, because a fork's run carries no pull request number.
 * @param runs the recent runs of the repository
 * @param args the workflow, the branch and the clock
 * @param args.workflow the workflow's name
 * @param args.branch the red pull request's branch
 * @param args.now the instant now, in milliseconds
 */
function redOnOtherPrsNow(runs: readonly WorkflowRun[], { workflow, branch, now }: { workflow: string; branch: string; now: number }): boolean {
  return runs.some((run) => run.name === workflow && run.conclusion === "failure" && run.headBranch !== branch && run.headBranch !== "main" && recent(run, now));
}

/**
 * Is the newest run of `workflow` on `main` red, and recent? The newest only: a green run since then is a repair.
 * @param runs the recent runs of the repository
 * @param workflow the workflow's name
 * @param now the instant now, in milliseconds
 */
function redOnMainNow(runs: readonly WorkflowRun[], workflow: string, now: number): boolean {
  const newest = runs.find((run) => run.name === workflow);
  return newest !== undefined && newest.conclusion === "failure" && recent(newest, now);
}

const ROUTE_WORDS: Readonly<Record<CiFailureRoute, string>> = Object.freeze({
  owner: "The failure is this pull request's own: fixing it is yours.",
  "rerun-once": "A flaky failure: rerun the failed job ONCE (`gh run rerun <run id> --failed`); red again, it is your defect.",
  "cross-repo-incident": "Another repository or a pinned dependency changed: this is not this pull request's defect, so do not fix it here; file or join the cross-repository incident for the cause.",
  "rerun-after-reset": "The runner or a rate limit failed, not the code: change nothing; rerun the failed job after the limit resets.",
  "push-or-update-branch": "The merge commit this run checked out is a superseded one, not your change: re-push the branch or update it (`update-branch`) so GitHub builds a new merge commit; a rerun reuses the same merge commit and cannot clear it.",
});

/**
 * Does the order gain {@link classNote}: always when the PROVIDER chose, and when a RULE chose only for a route whose reader would otherwise act wrongly: the route that tells a holder a rerun
 * cannot clear the red (#1524). Every other rule's class is the gate's own order already ("fix it"), so a note would repeat it.
 * @param decision the classified failure
 */
export const notesTheOrder = (decision: CiFailureDecision): boolean =>
  decision.via === "jev" || decision.route === "push-or-update-branch";

/**
 * What the order's text gains when {@link notesTheOrder}: the line, and what the route asks of its reader.
 * @param decision the classified failure
 */
export function classNote(decision: CiFailureDecision): string {
  return `${classLine(decision)}. ${ROUTE_WORDS[decision.route]}`;
}


/** The tick's dependencies: the red pull requests, the gh reader, and optionally the line writer and the clock. */
type TickDeps = { prs: readonly RedPr[]; run: Run; log?: (line: string) => void; nowMs?: number };
type TickResult<Order> = { orders: Order[]; held: HeldOrder[]; released: ReleasedOrder[]; refreshed: string[] };

/**
 * THE TICK'S ONE CALL. Refresh what a merged fix owes, hold what a shared failure owes nobody, file or join the incident, and return what remains. Never throws: a tick that cannot
 * do this sends the orders as it always did. A group is held only while {@link standingOf} says so AND its incident row is on record: a row that cannot be filed releases it.
 * A failure shared by many pull requests is one incident, since the four classes are per pull request and one broken setup step would wake every red pull request's worker.
 * A refreshed pull request's CI is running again, so nobody is woken for its old red.
 * @param orders the orders the tick would send
 * @param deps the pull requests, the gh reader, the log and the clock
 * @param deps.prs the red open pull requests
 * @param deps.run the gh reader
 * @param deps.log the line writer
 * @param deps.nowMs the instant now, in milliseconds
 */
export function sharedFailureTick<Order extends OrderLike>(orders: readonly Order[], deps: TickDeps): TickResult<Order> {
  const log = deps.log ?? ((line: string) => void process.stderr.write(line));
  const nowMs = deps.nowMs ?? Date.now();
  const tick = attempt(() => holdTick(orders, { ...deps, log, nowMs }));
  if (tick.ok) return tick.value;
  log(`ci-shared-failure: could not run (${String((tick.error as Error).message).split("\n")[0]}); the orders go out as they were\n`);
  return { orders: [...orders], held: [], released: [], refreshed: [] };
}

function holdTick<Order extends OrderLike>(orders: readonly Order[], deps: TickDeps & { log: (line: string) => void; nowMs: number }): TickResult<Order> {
  const { log, nowMs } = deps;
  const { refreshed, refused } = refreshFixed({ run: deps.run, log, nowMs, open: deps.prs });
  for (const ref of refreshed) log(`ci-shared-failure: updated ${ref} from main (its incident's fix merged) -- no worker woken\n`);
  const incidents = { open: readRows(deps.run, "open"), closed: readRows(deps.run, "closed"), nowMs };
  const waiting = new Set(deps.prs.filter((pr) => refreshed.includes(notedAs(pr))).map((pr) => pr.ref));
  const pending = orders.filter((o) => !(o.cause === "pr-checks-failing" && waiting.has(String(o.subject))));
  const out = holdSharedFailures(pending, { prs: deps.prs, run: deps.run, refused: [...refused, ...refusedOf([...incidents.open, ...incidents.closed])], standing: standingOfGroup(deps.run, log, incidents) });
  noteHoldTick(out, { open: incidents.open, nowMs, log });
  return { orders: out.orders, held: out.held, released: out.released, refreshed };
}

function standingOfGroup(run: Run, log: (line: string) => void, incidents: { open: readonly IncidentRow[]; closed: readonly IncidentRow[]; nowMs: number }): (group: SharedGroup) => Standing {
  return (group) => {
    const said = standingOf(group, incidents);
    return said.hold && recordIncident(group, { run, log }) === null ? { hold: false, why: "unrecorded" } : said;
  };
}

function noteHoldTick(out: { held: HeldOrder[]; released: ReleasedOrder[] }, scope: { open: readonly IncidentRow[]; nowMs: number; log: (line: string) => void }): void {
  if (out.held.length > 0) scope.log(`ci-shared-failure: holding ${out.held.length} red order(s) of a shared failure:${out.held.map((h) => ` ${h.subject}`).join("")}\n`);
  if (out.released.length > 0) scope.log(`ci-shared-failure: released ${out.released.length} red order(s), their hold is over:${out.released.map((r) => ` ${r.subject} (${r.why})`).join("")}\n`);
  for (const key of new Set(out.held.map((h) => h.key))) noteUnclaimedHeldRow({ key, open: scope.open, nowMs: scope.nowMs, log: scope.log });
}

function noteUnclaimedHeldRow({ key, open, nowMs, log }: { key: string; open: readonly IncidentRow[]; nowMs: number; log: (line: string) => void }): void {
  const row = open.find((r) => r.body.includes(markerOf(key)));
  const isOldUnclaimedRow = row !== undefined && !(row.labels ?? []).includes(CLAIM_LABEL) && nowMs - Date.parse(String(row.createdAt)) >= HOLD_MAX_MS;
  if (isOldUnclaimedRow) {
    log(`ci-shared-failure: incident #${row.number} has been open ${HOLD_MAX_MS / 60_000} minutes with no claim; its held pull requests wait for it to close, and no worker is woken\n`);
  }
}
