// @ts-check
/**
 * A leaf that imports only `herdr-agents.ts` and the vocabulary, and stays pure: `work-gate.ts` runs before any `pnpm install`.
 */
import { listingIsComplete } from "../agents/herdr-agents.ts";
import { reviewerSeat } from "../review/review-attribution.ts";
import type { Agent, ExcusedInput, IdleClaimantClock, IdleClaimantFacts, IdleClockInput, IdleLimitFacts, IdlePr, IdleReading, RedPr, StoppedHolder, UnreadyInput, WaitingInput } from "./idle-claimant.types.ts";

const MINUTE_MS = 60_000;

/**
 * N: how long a holder may sit `idle` with no wait field before it is a stall.
 *
 * DERIVED, NOT CHOSEN (2026-10-02, `worker-2999`, posted on #2999 before this code; a reading at a moment, so re-derive before quoting).
 *   POPULATION  the eight claims made 2026-10-02 07:00Z-10:40Z that opened a pull request, from `gh issue list` / `gh pr list`: the claim
 *               record and the PR's creation (a worktree mtime is not retained after a merge, so it can only shorten a gap).
 *   THE GAP     claim to first pull request: seven opened one in 27-42 minutes (the longest, 42, #2968); the eighth (#2979) took 134 and was
 *               nudged at 120.
 *   RESULT      a holder that is going to move has moved inside 42 minutes; one tick (about 2 minutes) of margin makes 44, rounded to 45.
 * WHAT THIS DOES NOT PROVE: that 45 is right for a slower regime, and that those holders were `idle` throughout -- `herdr` keeps no status
 * history, so the gap is the proxy and an idle session's real gap is at least as long. The sizing is therefore on the low side of "idle".
 *
 * THE FIGURE IS NOW THE CHAIRMAN'S, NOT THE DERIVATION'S (2026-10-11, a11ign#4957 cause 3, agent-org#860): "idle 30 minutes with no PR, no declaration and
 * no wake is nudged". Twelve atomaut holders sat idle on claimed rows for up to 10 hours at 45, and the same figure is the length of the second idle
 * period after which an unanswered nudge is an incident (`claim-stall.ts`'s `idleAgain`), so lowering it moves both.
 */
export const IDLE_CLAIMANT_MINUTES = 30;
export const IDLE_CLAIMANT_MS = IDLE_CLAIMANT_MINUTES * MINUTE_MS;

/**
 * M: how long a holder that has STOPPED may sit `idle` -- a claim that names a branch, no open pull request, no declared wait -- before it is woken
 * with "continue" (#458, class `claimed-worker-stalled`). N above is a figure for a row that has not moved while its holder looks busy; the four
 * workers of #4437 had ended a turn on "Next I'll ..." or lost their background tasks, were 40 to 58 minutes in and none was yet woken.
 *
 * THE CAP BINDS; IT IS NOT DERIVED ABOVE THE LONGEST GAP (measured 2026-10-10, `worker-agent-org-458`, posted on #458 before this code with its script).
 *   POPULATION  912 worker sessions that went on to open a pull request (1,474 transcripts, 2026-09-19 .. 2026-10-10), 355 between-turn gaps before the
 *               first pull request, from the session transcripts: neither the tick journal nor `herdr` keeps a worker's status by time.
 *   RESULT      a healthy wait (the gap ended by the session's own background task finishing, n=146): p50 3.7, p90 11.3, p95 16.5, max 90.5 minutes.
 *               "Above the longest, one tick of margin" is about 93 minutes, which the row's own ceiling (10) refuses, so M is the ceiling: 10 sits at
 *               the 87.7th percentile and 18 of 146 healthy waits in three weeks (under one a day) draw one "continue" turn they did not need.
 * WHAT THIS DOES NOT PROVE: that `herdr` reads `idle` while a live background task runs (inferred from the four in the row, which were `idle`/`done`
 * with LOST tasks, not observed for a live one); and the orders-ended gaps are a mix of stops and answered waits, so they are no stop population.
 */
export const STOPPED_CLAIMANT_MINUTES = 10;
export const STOPPED_CLAIMANT_MS = STOPPED_CLAIMANT_MINUTES * MINUTE_MS;

/**
 * The `herdr` statuses that mean "nobody is working": `idle`, and `done` (a finished turn the person has not looked at yet). The row said
 * `idle`; the live listing at 2026-10-02T12:50Z was 7 `done`, 4 `idle`, 4 `working`, and a holder is exactly as stopped in either. `working`
 * is not a stall, `blocked` is a session asking a person, and `unknown` is a pane with no agent -- `goneReading`'s case, not this one.
 */
export const IDLE_STATUSES = Object.freeze(["idle", "done"]);

/**
 * `awaiting-evidence` as `work-gate.ts` declares it (`AWAITING_EVIDENCE_LABEL`). A leaf cannot import its importer, so this is the one
 * restatement; `idle-claimant.test.ts` pins it equal to the gate's own export, so the two cannot drift silently.
 */
export const EVIDENCE_LABEL = "awaiting-evidence";

/**
 * `pr-hold-state.ts`'s `HOLD_PREFIX`, restated for the reason `EVIDENCE_LABEL` is (a leaf cannot import what imports `wait-condition.ts`);
 * `idle-claimant.test.ts` pins it equal to the original.
 */
export const HOLD_LABEL_PREFIX = "hold:";

/** @param pr @returns {string[]} */
const labelNames = (pr: IdlePr): string[] => (pr.labels ?? []).map((label) => String(typeof label === "string" ? label : label?.name));

/** @param pr @returns {boolean} */
const hasEvidenceLabel = (pr: IdlePr): boolean => labelNames(pr).includes(EVIDENCE_LABEL);

/**
 * THE PULL-REQUEST KINDS THAT ARE INFERENCES, which a declared state replaces (#460, class `worker-state-ambiguous`). A pending check, a reviewer pane and
 * an approval are what a worker that `waiting-ci` / `waiting-review` would be looking at, and a worker that stopped mid-task on "Next I'll ..." with its pull
 * request open looks identical to it from them. Under the declaration regime they no longer excuse an idle worker; the declaration does, while the
 * thing it names holds. `awaiting-evidence` and `pr-held` stay: each is a LABEL the worker itself set, which is a declaration already.
 */
export const INFERRED_PR_KINDS = Object.freeze(["review-requested", "checks-pending", "review-approved"]);

/**
 * (agent-org#743) A DECLARATION THAT A RED CHECK VOIDS: `waiting-ci` and `waiting-review` say the holder waits on something that is not its own to move, which is
 * not true of a check that has FAILED -- the failure is the holder's to fix and nothing it waits for will fix it. `done` and `blocked` are other claims: `done`
 * lapses on its own facts (`worker-state.ts`), and `blocked` is also a row field (`answer:`), which is read as one.
 */
const RED_VOIDS = Object.freeze(["waiting-ci", "waiting-review"]);

/**
 * IS THIS HOLDER AN IDLE CLAIMANT WITH NO DECLARED WAIT?
 *
 * ORDER IS THE DESIGN. A listing that is not the whole org PROVES NOTHING (#2465, `listingIsComplete`), and it is `unknown` even when it
 * names the holder: a partial listing's idea of a status is not one to start a clock on. Then the holder's own status: `working` and
 * `blocked` never trip it. Then the fields -- ANY ONE clears it. Only then the clock: `idleSince` is the first tick of an unbroken run of
 * idle readings (the caller keeps it; `herdr` reports a status and never since when), and a holder idle for less than N is `watching`.
 *
 * THE DECLARATION REGIME (#460) is ON only when the caller passes `declared` (the gate does, for a claim that names a branch; every other caller, and a
 * `Claimed-nothing:` claim, reads as before). Under it an idle holder is excused by an explicit field (a row's `blocked-by`, `answer:` ..., a PR's `hold:` or
 * evidence label) or by a declaration that is FRESH and still true; the inferred PR kinds are not an excuse, and the clock is M whether or not a pull request
 * is open. A holder that stopped with its pull request up is exactly what the old reading could not see.
 *
 * @param facts `waitKinds` are the ROW's, already decided by the gate;
 *   `built` turns the stopped clock on ({@link isStoppedHolder}) and is OFF for a caller that does not say, so a reading made without it is N's, as it was
 * @param facts.session the string or literal
 * @param facts.waitKinds `waitKinds` are the ROW's, already decided by the gate
 * @param facts.prs the list of IdlePr
 * @param facts.built `built` turns the stopped clock on ({@link isStoppedHolder}) and is OFF for a caller that does not say, so a reading made without it is N's, as it was
 * @param facts.declared THE DECLARATION REGIME (#460) is ON only when the caller passes `declared` (the gate does, for a claim that names a branch
 * @param context the clock, the whole-org listing and the start of the idle run
 * @param context.now the time, in ms
 * @param context.agents the whole-org listing, or null when herdr could not be asked
 * @param context.idleSince the first tick of the unbroken idle run, or null
 */
export function idleClaimantReading(facts: IdleClaimantFacts, context: IdleClaimantClock): IdleReading {
  const agents = context.agents ?? null;
  if (agents === null) return { kind: "unknown", why: "herdr could not be asked" };
  const unready = unreadyReading({ session: facts.session, agents });
  if (unready !== null) return unready;
  const isRegime = facts.declared !== undefined && facts.built === true;
  const isRed = facts.built === true && redOwnPrs(facts.prs).length > 0;
  const excused = declaredExcusedReading({ regime: isRegime, red: isRed, declared: facts.declared });
  if (excused !== null) return excused;
  return waitingReading({ facts, agents, ignoreInferred: isRegime || isRed }) ?? idleClockReading({ facts, context, regime: isRegime });
}

function waitingReading({ facts, agents, ignoreInferred }: WaitingInput): IdleReading | null {
  const prKinds = (facts.prs ?? []).flatMap((pr) => prWaitKinds(pr, agents)).filter((kind) => !ignoreInferred || !INFERRED_PR_KINDS.includes(kind));
  const fields = [...(facts.waitKinds ?? []), ...prKinds];
  return fields.length > 0 ? { kind: "waiting", fields: [...new Set(fields)] } : null;
}

function idleClockReading({ facts, context, regime }: IdleClockInput): IdleReading {
  const since = context.idleSince ?? context.now;
  const idleMs = context.now - since;
  const limit = idleLimitMs(facts);
  if (idleMs < limit) return { kind: "watching", since, idleMs };
  return regime ? { kind: "stall", since, idleMs, declared: facts.declared } : { kind: "stall", since, idleMs };
}

/**
 * The reading a holder earns before its own status is read: `unknown` when the listing lacks a standing pane (a partial listing proves nothing, #2465), and `not-idle` for a status
 * that is not an idle one. Null when the holder stands in the listing and its status is an idle one.
 * @param need whose status is read
 * @param need.session the holder's session label
 * @param need.agents the whole-org listing
 * @returns the reading, or null
 */
function unreadyReading({ session, agents }: UnreadyInput): IdleReading | null {
  if (!listingIsComplete(agents)) return { kind: "unknown", why: "the listing lacks a standing pane, so it is not the whole org" };
  const status = agents.find((a) => a.label === session)?.status ?? null;
  if (status === null || !IDLE_STATUSES.includes(status)) return { kind: "not-idle", status };
  return null;
}

/**
 * The `waiting` reading an excused declaration earns (agent-org#743): the holder is under the declaration regime and its declaration is an `excused` one, and the regime does not
 * void it with a RED check of the holder's own in a voided state. Null for any other holder, which reads on.
 * @param need what the declaration is read against
 * @param need.regime whether the declaration regime is on
 * @param need.red whether the holder's own pull request is red
 * @param need.declared the declaration reading, if any
 * @returns the reading, or null
 */
function declaredExcusedReading({ regime, red, declared }: ExcusedInput): IdleReading | null {
  if (!regime || declared === undefined || declared.kind !== "excused") return null;
  if (red && RED_VOIDS.includes(declared.state)) return null;
  return { kind: "waiting", fields: [`declared:${declared.state}`] };
}

/**
 * (agent-org#743) THE HOLDER'S OWN PULL REQUESTS THAT ARE RED, with the names of the failing checks, as the caller derived them into `failingChecks`. The decider is
 * `red-pr.ts`'s `brokenChecks` (the one the gate's `pr-checks-failing` order and the retrospective ask, and `org-health.test.ts` pins it as the only one): the NEWEST
 * run of each name decides, and the two jobs a `hold:` label turns red by design are left out. THIS LEAF CANNOT ASK IT: `red-pr.ts` imports `pr-hold-state.ts`, which
 * imports `IDLE_STATUSES` from this file, so an import is a module cycle (`Cannot access 'ANSWER_PREFIX' before initialization`, the review of #1151) and a
 * restated list is a second decider. `claim-stall.ts`'s `withRedChecks` fills `failingChecks`; a caller that does not (`org-health.ts`, `idle-claim-incident.ts`) reads
 * a pull request as not red, as it did before. It does not know which checks are REQUIRED (that is a `gh` read): `gate` is the one required job and `needs` every
 * other, so a red job is a red `gate`.
 * @param prs @returns {RedPr[]}
 */
export function redOwnPrs(prs: IdlePr[] = []): RedPr[] {
  const reds: RedPr[] = [];
  for (const pr of prs) {
    const checks = [...new Set(pr?.failingChecks)];
    if (checks.length > 0) reds.push({ number: pr?.number, repoKey: pr?.repoKey, checks });
  }
  return reds;
}

/**
 * THE IDLE PERIOD THAT APPLIES TO ONE HOLDER, in ms: M for a holder under the declaration regime, one that stopped with no pull request, or one whose own
 * pull request is RED (agent-org#743: a red check is told within M whatever was declared), N otherwise.
 * ONE DEFINITION, because the reading and the "idle again after its nudge" incident (`claim-stall.ts`) both ask how long a period is.
 * @param facts @returns {number}
 * @param facts.built the boolean
 * @param facts.prs the list of IdlePr
 * @param facts.declared the DeclarationReading
 */
export function idleLimitMs(facts: IdleLimitFacts): number {
  const isRegime = facts.declared !== undefined && facts.built === true;
  const isRed = facts.built === true && redOwnPrs(facts.prs).length > 0;
  return isRegime || isRed || isStoppedHolder({ built: facts.built, prs: facts.prs }) ? STOPPED_CLAIMANT_MS : IDLE_CLAIMANT_MS;
}

/**
 * IS THIS HOLDER ONE THE STOPPED CLOCK APPLIES TO: its claim names a git object (`built`: a `Claimed-nothing:` claim is a host act or a reading, which
 * is idle at its prompt by design) and it holds NO open pull request. A holder with a pull request is waiting on the org's review or checks, and
 * those have their own causes and the 45-minute clock above. ONE DEFINITION, because the reading and the order's text both ask it.
 * @param holder @returns {boolean}
 * @param holder.built IS THIS HOLDER ONE THE STOPPED CLOCK APPLIES TO: its claim names a git object (`built`: a `Claimed-nothing:` claim is a host act or a reading, which is idle at its prompt by design) and it holds NO open pull request.
 * @param holder.prs the list of IdlePr
 */
export function isStoppedHolder({ built, prs = [] }: StoppedHolder): boolean {
  return built === true && prs.length === 0;
}

/**
 * The wait kinds ONE open pull request carries. `review-requested` is a live `reviewer-<n>` pane that holds an agent: the gate starts it
 * (#2401) and it is how a review is asked for here -- the reviewers act as the account, so `reviewRequests` on GitHub never names them.
 * GREEN CHECKS ARE NOT A KIND: a green pull request with nobody asked to review it is waiting on nothing anybody can read.
 * A pull request in another tracked repository is asked for by its own repository's reviewer seat, since `reviewer-7` and `reviewer-agent-org-7` are two seats.
 * @param pr the open pull request
 * @param agents the whole-org listing
 */
function prWaitKinds(pr: IdlePr, agents: Agent[]): string[] {
  const kinds: string[] = [];
  if (agents.some((a) => a.label === reviewerSeat({ number: Number(pr.number), repoKey: pr.repoKey }) && a.status !== "unknown")) kinds.push("review-requested");
  if (pr.checksPending === true) kinds.push("checks-pending");
  if (pr.reviewDecision === "APPROVED") kinds.push("review-approved");
  if (hasEvidenceLabel(pr)) kinds.push("awaiting-evidence");
  if (labelNames(pr).some((name) => name.startsWith(HOLD_LABEL_PREFIX))) kinds.push("pr-held");
  return kinds;
}
