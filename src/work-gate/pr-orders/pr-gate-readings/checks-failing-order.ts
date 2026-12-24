/**
 * The `pr-checks-failing` order: one order for a red pull request nobody is answering, its prompt, the key a re-fail at the same head adds to,
 * and the holds and waits that answer a red instead.
 */
import { newestPerName } from "../../../ci/newest-check-run.ts";
import { blockingChecks, checksSettledGreen, conclusionOf } from "../../../ticket-mode/reviewer-gate/verdict-orders.ts";
import { isHeldRed, isWaitingRed } from "../../../pulls/red-pr.ts";
import { CONFLICT_STATE, conflictStateOf } from "../../pr-state.ts";
import { subjectMention, subjectRef } from "../../../review/review-attribution.ts";
import { SESSION_PREFIX } from "../../../project/project-vocabulary.ts";
import { DEAD_OWNER_FALLBACK, capitalised, deadOwnerBasis, nobodyBasis, ownerOfPr, type PrOwner } from "./pr-owner-ladder.ts";
import { MS_PER_MINUTE, failingRunStartedAt, redOnlyBySupersededRun, reviewGateOf } from "./pr-check-readings.ts";

/**
 * agent-org#1185: the machinery flag behind which a re-fail at the same head is its own order. Its switch is `machinery:flag`; `decide` reads it (`sameHeadRefailFlagOn`, in
 * `tick.ts`) and passes the reading in, so this file stays pure of the state directory. OFF is the key every red head has had.
 */
export const SAME_HEAD_REFAIL_FLAG = "checks.sameHeadRefail";
/** A run that REPORTED a failure. `CANCELLED` is not one: a run superseded in its group (a push, or a rerun of a sibling run of the same head) is cancelled, and that is not the check failing. */
const REPORTED_FAILURES = ["FAILURE", "TIMED_OUT"];

/**
 * A pull request whose checks have SETTLED RED, and nobody is fixing it.
 *
 * THE THIRD BLIND SPOT, and the one where work actually dies. Found 2026-09-17 by the chairman looking at
 * a queue the gate called quiet: #1650 sat `mergeStateStatus: BLOCKED` on a failing `changeset` check --
 * a trivial, entirely fixable process failure -- while `worker-capture`, the session named on its own
 * label, sat idle. The gate asked whether a draft needed a verdict and whether a row needed claiming, and
 * both were honestly no. A red build is neither, so nothing asked about it and nothing ever would have.
 *
 * `checksSettledGreen` already answered this: `false` means SETTLED AND RED, distinct from `null` for
 * still-running. Reading only `=== true` and discarding `false` threw the answer away, the same shape as
 * the verdict bug one function below.
 *
 * DRAFTS COUNT TOO. A red draft is not "not ready yet" -- it is a branch whose author stopped, and it
 * will never earn a verdict because the reviewer lane requires green.
 *
 * THE PROMPT CARRIES A FACT AND MAKES NO JUDGMENT (#2117). `baseTip` changes only the words -- never
 * whether the order is sent, to whom, or under which key -- so it can excuse no genuine red. See
 * `failingChecksPrompt`.
 *
 * A RED PULL REQUEST THAT ALSO CONFLICTS IS A NEW CAUSE, THOUGH THE HEAD HAS NOT MOVED (#3005). `stallReasonOf` puts `red`
 * before `conflicted`, so such a PR is ordered here alone; and a branch that conflicts gets no `pull_request` run, so
 * the red stays on the head while the real work turns from "fix the check" into "rebase". #2990 sat 63 minutes at
 * one key, delivered six times, with its owner never told. `/conflicting` is therefore part of the key: a
 * conflict-free red PR keeps its key byte for byte, and red-to-conflicted restarts the count.
 *
 * A RE-FAIL AT THE SAME HEAD IS A NEW CAUSE TOO, BEHIND `SAME_HEAD_REFAIL_FLAG` (agent-org#1185, half 2 of #1166). The key names the head and not the run, so a
 * rerun that fails the same way was the first failure's key and the delivered ledger dropped it: agent-org#1130's `suite` failed, its rerun failed identically, and nobody
 * was told. ON, `/refail-<n>` follows the key, `n` being how many EARLIER runs of a still-red check failed at this head ({@link earlierFailuresOnHead}); `n` is absent
 * for a head that has failed once, so every key a head has today is byte for byte the same. OFF (the default, and every caller that does not pass it) never reads the
 * earlier runs at all. Only a check that can hold the pull request counts as red: a red job outside the required set is somebody's problem, not a block on this pull request. A review-gated red is a reviewer's question, never the author's.
 * @param pr the pull request whose checks are read
 * @param options the required check names, the base branch's tip and the switches the order is built with
 * @param options.required the required check names, or null when unread
 * @param options.baseTip the base branch's tip when it was read, or null
 * @param options.sameHeadRefail whether a re-fail at the same head is its own order
 */
export function failingChecksOrder(pr: any, { required = null, baseTip = null, sameHeadRefail = false }: { required?: string[] | null; baseTip?: { sha: string; date: string; } | null; sameHeadRefail?: boolean } = {}) {
  const bound = failingBoundOf({ pr, required, baseTip, sameHeadRefail });
  return bound === null ? null : failingChecksOrderOf(bound);
}

/** What the `pr-checks-failing` order is built from: the owner, the pull request, its short head, the blocking checks, the base tip, whether it conflicts, the re-failed checks and the re-fail count. */
type FailingChecksOrderBound = Readonly<{ session: string; pr: any; shortHead: string; blocking: any[]; baseTip: { sha: string; date: string; } | null; conflicting: boolean; refailed: { name: string; earlier: number }[]; refails: number; }>;

function failingBoundOf({ pr, required, baseTip, sameHeadRefail }: { pr: any; required: string[] | null; baseTip: { sha: string; date: string; } | null; sameHeadRefail: boolean; }): FailingChecksOrderBound | null {
  const onHead = newestPerName(pr.statusCheckRollup ?? []);
  const blocking = blockingChecks(onHead, required);
  const head = String(pr.headRefOid ?? "");
  if (!isOrderableRed({ pr, required, onHead, blocking }) || !head) return null;
  const { session } = ownerOfPr(pr);
  const conflicting = conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING;
  const refailed = sameHeadRefail ? earlierFailuresOnHead(pr.statusCheckRollup ?? [], blocking) : [];
  const refails = Math.max(0, ...refailed.map(({ earlier }) => earlier));
  return { session, pr, shortHead: head.slice(0, 8), blocking, baseTip, conflicting, refailed, refails };
}

function isOrderableRed({ pr, required, onHead, blocking }: { pr: any; required: string[] | null; onHead: any[]; blocking: any[]; }): boolean {
  if (checksSettledGreen(blocking) !== false) return false;
  if (redOnlyBySupersededRun(blocking, onHead)) return false;
  if (reviewGateOf(pr, required) !== null) return false;
  return !redOnlyFromAHold(pr) && !redWhileWaiting(pr);
}

/**
 * PURE. Is this pull request red ONLY because somebody holds it? A HOLD IS AN ANSWER (#2400), and it was read as an unanswered question.
 * #2376 carried `hold:product-manager` on purpose; the hold made `deliberateRefusals` red and `gate` with it, and the order asking
 * `product-manager` to fix the cause went to the very session that had placed the hold 35 times, each answered "nothing to fix".
 * `MAX_DELIVERIES` then labelled the PR `needs:chairman`, and clearing the label did not hold: the order was still emitted, so the count
 * stayed at the cap and the breaker re-added it (`escalateStuck` reads only what `deliver` sees, so an order never emitted can never
 * escalate -- which is why the fix is here and not in `wake.ts`).
 *
 * WHO PLACED THE HOLD DOES NOT MATTER (#2993). #2400's clause 1 ("a hold by anyone else is not an answer from the session being asked") was
 * written for a hold the ADDRESSEE placed. For a hold the addressee is the SUBJECT of it was wrong: the order asks "fix your build", nothing in
 * the build is broken, and #2990's owner was asked five times at one head, each answered "no fix needed". So the question is `red-pr.ts`'s
 * `isHeldRed`, the decider `org-health` already asks (#2956): at least one red check, every one of them the hold's own two jobs, and the PR
 * carries ANY `hold:*`. THE EXEMPTION ENDS WITH EITHER KEY: remove the hold or let a third job go red (a real `ts / run` failure under a
 * foreign hold still reaches its owner) and the order is emitted again, and the run of deliveries it earned while suppressed starts from
 * nothing (`endedRuns` writes `RESET` for the key that stopped being emitted).
 *
 * WHAT IT CANNOT SEE: `deliberateRefusals` also carries #549's `Closes` comparison, and a rollup names the JOB, not the step. A held PR whose
 * body ALSO declares the wrong `Closes` is red for two reasons and silent about one of them until the hold is released, when the refusal
 * reappears with nothing else red.
 * @param pr the pull request whose red checks are read
 */
function redOnlyFromAHold(pr: any) {
  return isHeldRed(pr);
}

/**
 * PURE. A RED PULL REQUEST WHOSE ROW WAITS ON AN OPEN NATIVE `blockedBy` EDGE, AT THE HEAD THE WAIT WAS RECORDED AT, IS AN ANSWERED ORDER (#4606).
 * A hold was the only wait the gate read as an answer, so a worker that carried its wait as DATA the way `waiting-conditions.md` prescribes
 * (`--add-blocked-by`) was treated as one that ignored its order: lab#49 at `a5b63eaf` was ordered 6 times against a cap of 3, escalated to
 * `orchestrator`, and `STUCK ... delivered 6 times and the cause is still true` repeated for 63 minutes. Same shape as {@link redOnlyFromAHold},
 * so the same ending: a push (new head) or a closed edge and the order is emitted again, and `endedRuns` writes `RESET` for the key that stopped.
 * NOT "any open edge hides a red": a new head is new work, which is the whole of the guard. `isWaitingRed` is the decider; the stamp is `pr-waits.ts`'s.
 * @param pr the pull request whose wait is read
 */
function redWhileWaiting(pr: any) {
  return isWaitingRed(pr);
}

/**
 * Each still-red blocking check that ALSO failed in an earlier run at this head, with how many earlier runs did; empty when none did. `rollup` is the RAW `statusCheckRollup`, which unions superseded runs
 * (`newest-check-run.ts`), and `blocking` is the newest run of each name narrowed from it, so an entry of `rollup` that is not the one in `blocking` is an earlier attempt.
 * Runs are told apart by their job URL (a rerun is a new job), so one run listed twice counts once. Two workflows that each have a job of the same name are one name here,
 * as `newestPerName` already reads them.
 */
function earlierFailuresOnHead(rollup: any[], blocking: any[]): { name: string; earlier: number }[] {
  const earlierRuns = (newest: any) => new Set(rollup.filter((c) => c !== newest && c?.name === newest.name && REPORTED_FAILURES.includes(conclusionOf(c)))
    .map((c, at) => (typeof c.detailsUrl === "string" && c.detailsUrl !== "" ? c.detailsUrl : `entry-${at}`))).size;
  return blocking.filter((c) => checksSettledGreen([c]) === false).map((c) => ({ name: String(c.name), earlier: earlierRuns(c) })).filter(({ earlier }) => earlier > 0);
}

/**
 * The `pr-checks-failing` order for a red pull request that is nobody's answered wait. `session` is the owner the ladder named, `pr` the pull
 * request, `shortHead` its first head characters, `blocking` the checks that can hold it, `baseTip` the base it last saw, `conflicting` whether it
 * conflicts, `refailed` the checks that re-failed at the head and `refails` how many times; they feed the prompt and the key.
 */
function failingChecksOrderOf({ session, pr, shortHead, blocking, baseTip, conflicting, refailed, refails }: FailingChecksOrderBound) {
  return {
    session,
    ...(session === DEAD_OWNER_FALLBACK ? {} : { fallback: DEAD_OWNER_FALLBACK, fallbackOnlyIfAbsent: true, fallbackPrompt: deadOwnerPrompt({ pr, head8: shortHead, session, conflicting }) }),
    cause: "pr-checks-failing",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: shortHead,
    prompt: failingChecksPrompt({ pr, head8: shortHead, blocking, baseTip, conflicting, nowMs: Date.now(), refailed }),
    causeKey: `${session}/pr-checks-failing/pr-${subjectRef(pr.repoKey, pr.number)}/${shortHead}${conflicting ? "/conflicting" : ""}${refails > 0 ? `/refail-${refails}` : ""}`,
  };
}

/**
 * The words the FALLBACK is typed instead of the owner's (#3078): `wake.ts` swaps this in for `prompt` only when the order is
 * delivered to {@link DEAD_OWNER_FALLBACK}. The owner's `prompt` reads as though its addressee were alive and says "yours to fix",
 * which would send the fallback to fix code it does not own; so this one says the session is gone and what the receiver does.
 * @param order the pull request and what the order is built from
 * @param order.pr the pull request
 * @param order.head8 the head's first eight characters
 * @param order.session the label of the session that no longer exists
 * @param order.conflicting whether the pull request also conflicts with `main`
 */
function deadOwnerPrompt({ pr, head8, session, conflicting }: { pr: any; head8: string; session: string; conflicting: boolean; }) {
  return `${subjectMention(pr)} at \`${head8}\` has FAILING checks${conflicting ? " and also CONFLICTS with `main`" : ""}, and the session that owns it, `
    + `\`${session}\`, NO LONGER EXISTS (no workspace carries that label), so nobody is fixing it and this order reached you instead. The fix is NOT yours. `
    + `Read why it is red (\`gh pr checks\` on it) and re-lane it by putting the label of a session that can fix it (\`${SESSION_PREFIX}<name>\`) on the pull request, `
    + "or close it if it is abandoned. A red pull request whose owner is gone keeps other rows out of the pool until someone does.";
}

/**
 * FIRST THING TO DO for a red pull request that also conflicts: a conflicting branch gets no `pull_request` run, so
 * the red on its head is the last run's and nothing will re-test it until the branch is rebased (#3005).
 */
const CONFLICTING_RED_SENTENCE = "IT ALSO CONFLICTS with `main` (GitHub reports it cannot merge), and a branch that conflicts gets no "
  + "`pull_request` run, so the red below is stale and will not clear by itself: FIRST merge or rebase `main` into the branch, "
  + "resolve the conflicts and push, then read what is red on the new run. ";

/**
 * agent-org#1185: what a re-fail's order says first. The check FAILED AGAIN at this head, so the rerun the owner (or the tick) made did not clear it and a further rerun is the
 * one thing that cannot: the failing assertion, read from the job's log, is added to the order by the wake tick (`withCiFailureClass`).
 * @param refailed the checks that failed again, each with how many earlier runs failed
 */
const sameHeadRefailSentence = (refailed: { name: string; earlier: number }[]) => `${refailed.map(({ name }) => `\`${name}\``).join(", ")} FAILED AGAIN at this same head: `
  + `${refailed.map(({ name, earlier }) => `${earlier} earlier run${earlier === 1 ? "" : "s"} of \`${name}\``).join(", ")} failed here and a rerun did not clear it, so rerunning it again will not either. `
  + "Read the failing assertion and fix it, or push the change that does. ";

/**
 * The words of a `pr-checks-failing` order: when the failing run started, whether `main` has moved since,
 * and the question that decides the fix (#2117).
 *
 * TWO REGIMES WITH OPPOSITE REMEDIES, and this prompt names both and picks neither. A run that tested a
 * `main` since fixed (its merge ref computed against the old one) needs a PUSH or `update-branch` --
 * `gh run rerun` reuses the same merge ref and cannot clear it. A run that could not ASK (the rate-limit
 * `arm` regime) needs `gh run rerun`, and there is nothing to push. Same red; what tells them apart is
 * whether the failing assertion names a defect or a refusal. #2087 (2026-09-23) cost two sessions a cycle
 * each, and they reached opposite readings of one PR.
 * @param opts the pull request and what the order is built from
 * @param opts.pr the pull request
 * @param opts.head8 the head's first eight characters
 * @param opts.blocking the checks that can hold the pull request
 * @param opts.baseTip the base branch's tip when it was read, or null
 * @param opts.conflicting whether the pull request conflicts with `main`
 * @param opts.nowMs the clock the run's age is measured against
 * @param opts.refailed the checks that failed again at this head
 */
function failingChecksPrompt({ pr, head8, blocking, baseTip, conflicting, nowMs, refailed = [] }: { pr: any; head8: string; blocking: any[]; baseTip: { sha: string; date: string; } | null; conflicting: boolean; nowMs: number; refailed?: { name: string; earlier: number }[]; }) {
  return `${subjectMention(pr)} at \`${head8}\` has FAILING checks and is blocked. `
    + (refailed.length > 0 ? sameHeadRefailSentence(refailed) : "")
    + (conflicting ? CONFLICTING_RED_SENTENCE : "")
    + `${ownershipSentence(pr, { blocking, nowMs })} `
    + `${baseMovedSentence(failingRunStartedAt(blocking), baseTip)} `
    + failingFixChoiceText();
}

function failingFixChoiceText(): string {
  return "WHICH FIX is decided by what the failing assertion names, and this order does not choose: "
    + "(a) a real defect on your branch -- fix it and push; "
    + "(b) a run that tested a `main` since fixed (a stale merge ref) -- a PUSH or `update-branch`, because "
    + "`gh run rerun` reuses the same merge ref and cannot clear it; "
    + "(c) a check that could not ASK (a rate-limit or other refusal, no defect at all) -- `gh run rerun`, "
    + "there is nothing to push. Read the failing job to see which.";
}

/**
 * The sentence of `failingChecksPrompt` that says whose the fix is, and on whose authority.
 * @param pr the pull request whose owner is named
 * @param opts the checks and the clock the sentence may need
 * @param opts.blocking the checks that can hold the pull request
 * @param opts.nowMs the clock the run's age is measured against
 */
function ownershipSentence(pr: any, { blocking, nowMs }: { blocking: any[]; nowMs: number; }) {
  const { source } = ownerOfPr(pr);
  return source === "ceo" ? unownedSentence(pr, { blocking, nowMs }) : ownedSentenceOf(pr, source);
}

function ownedSentenceOf(pr: any, source: Exclude<PrOwner["source"], "ceo">): string {
  switch (source) {
    case "dependency-bot":
    case "owner-gone":
    case "automation-writer":
    case "chairman-author":
      return routedSentenceOf(pr, source);
    default:
      return attachedSentenceOf(pr, source);
  }
}

function attachedSentenceOf(pr: any, source: "label" | "closing-row" | "branch-row" | "branch-name" | "stamp"): string {
  const branch = `\`${pr.headRefName}\``;
  const sentences = {
    label: "It carries your session label, so it is yours to fix.",
    "closing-row": `It carries no session label, but the row it closes (#${pr?.rowOwner?.row}) is held by you, so it is yours to fix.`,
    "branch-row": `It carries no session label and closes no row you hold, but its branch ${branch} was claimed for row #${pr?.rowOwner?.row}, which is held by you, so it is yours to fix.`,
    "branch-name": `It carries no session label and closes no row you hold, but its branch ${branch} names you, so it is yours to fix.`,
    stamp: `It carries no session label and closes no row you hold, but the worktree its branch ${branch} is checked out in was stamped by you, so it is yours to fix.`,
  };
  return sentences[source];
}

function routedSentenceOf(pr: any, source: "dependency-bot" | "owner-gone" | "automation-writer" | "chairman-author"): string {
  const sentences = {
    "dependency-bot": "A dependency bot opened it and no session works such a pull request, so it is yours to route: re-lane it to a session that should fix it, or close it.",
    "owner-gone": `${capitalised(deadOwnerBasis(pr))}, so it is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR) to a session that can fix it, or close it.`,
    "automation-writer": "The writer app opened it on an `automation/` branch and no session works such a pull request, so it is yours to route: re-lane it (`" + SESSION_PREFIX + "<name>` on the PR) to a session that should fix it, or close it.",
    "chairman-author": "The chairman opened it and no session works it, so it is yours to route: re-lane it (`" + SESSION_PREFIX + "<name>` on the PR) to a session that should fix it, or close it.",
  };
  return sentences[source];
}

/**
 * THE LAST RUNG'S WORDS: the PR number, the red checks and how long they have been red, because nothing else
 * names the PR to a session that was handed it with no history.
 * @param pr the pull request to route
 * @param opts the checks and the clock the sentence may need
 * @param opts.blocking the checks that can hold the pull request
 * @param opts.nowMs the clock the run's age is measured against
 */
function unownedSentence(pr: any, { blocking, nowMs }: { blocking: any[]; nowMs: number; }) {
  const names = blocking.filter((c) => checksSettledGreen([c]) === false).map((c) => String(c?.name ?? c?.context)).join(", ");
  const started = failingRunStartedAt(blocking);
  const age = started === null ? "for an UNKNOWN time (no check carried a start time)"
    : `since ${started} (${Math.max(0, Math.round((nowMs - Date.parse(started)) / MS_PER_MINUTE))} min ago)`;
  const basis = nobodyBasis(pr, `no session label, no live session holding a row it closes or its branch \`${pr.headRefName}\` names, and no live session stamped its worktree`);
  return `NOBODY COULD BE NAMED as its owner: ${basis}. You are the last answer, so it is yours to route. ${subjectMention(pr)} is red on ${names || "an unnamed check"} ${age}. `
    + `Re-lane it to the session that should fix it (\`${SESSION_PREFIX}<name>\` on the PR), or close it if it is abandoned.`;
}

/**
 * The one sentence of fact. Three unknowns stay UNKNOWN rather than collapsing to "has not moved": absence
 * of a start time or of a tip is not evidence that `main` stood still.
 * @param startedAt when the failing run started, or null when no check carried one
 * @param baseTip the base branch's tip when it was read, or null
 */
function baseMovedSentence(startedAt: string | null, baseTip: { sha: string; date: string; } | null) {
  if (startedAt === null) {
    return "The failing check carried no start time, so whether `main` has moved since it ran is UNKNOWN.";
  }
  if (baseTip === null) {
    return `The failing run started at ${startedAt}. Whether \`main\` has moved since was NOT READ this tick, `
      + "so it is UNKNOWN, not \"no\".";
  }
  return baseTipMovedText(startedAt, baseTip);
}

function baseTipMovedText(startedAt: string, baseTip: { sha: string; date: string; }): string {
  const tip = `\`main\`'s tip \`${baseTip.sha.slice(0, 8)}\` is dated ${baseTip.date}`;
  return Date.parse(baseTip.date) > Date.parse(startedAt)
    ? `The failing run started at ${startedAt}; \`main\` has MOVED since (${tip}, after that start), so the `
      + "run may have tested a `main` that no longer exists."
    : `The failing run started at ${startedAt}; \`main\` has NOT moved since (${tip}, no later than that start).`;
}
