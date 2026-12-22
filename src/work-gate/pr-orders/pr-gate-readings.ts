import { join } from "node:path";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { newestPerName } from "../../newest-check-run.ts";
import { subjectRef } from "../../review-attribution.ts";
import { HOME_SETTINGS } from "../../project-config.ts";
import { decisionSwitchesPath } from "../../decision-provider.ts";
import { deliberateRefusalVerdict, outsideRefusalsOn } from "../../deliberate-refusal.ts";
import { conflictStateOf, CONFLICT_STATE, anyChecksRed, REVIEW_STATE } from "../pr-state.ts";
import { requiredCheckNames } from "../causes/pr-checks.ts";
import {
  checksSettledGreen, blockingChecks, conclusionOf,
} from "../../ticket-mode/reviewer-gate/verdict-orders.ts";
import {
  headAuthorOf, ownedReviewBlockedOrder, redOnlyBySupersededRun, redOnlyFromAHold, reviewGateOf,
} from "./pr-gate-readings-m1.ts";
import { DEAD_OWNER_FALLBACK, ownerOfPr } from "./pr-gate-readings-m2.ts";
import { anyGreenDraft, deadOwnerPrompt, failingChecksPrompt, isExternalPull, redWhileWaiting, refusalDetail, reviewBlockedSetOrder, seenKeyOf, verdictWords } from "./pr-gate-readings-m3.ts";
import type { RefusalsShadow } from "./pr-gate-readings-m3.ts";
export { CHECK_RUNNING_TOO_LONG_MINUTES, HOLD_RED_JOBS, MS_PER_MINUTE, PR_OWNER_ROUTING_FLAG, ROW_REVIEW_SKILL_FLAG, SAME_HEAD_REFAIL_FLAG, STALL_REASONS_WITHOUT_A_CAUSE, failingRunStartedAt, firstRefusalOf, hungCheckOf, stallOrderOf, stallReasonOf, stalledPrOrders, treeWideGuardVerdict } from "./pr-gate-readings-m3.ts";
export type { RefusalsShadow } from "./pr-gate-readings-m3.ts";
export { DEAD_OWNER_FALLBACK, UNOWNED_PR_SESSION, isAutomationWriterPr, isChairmanAuthoredPr, isDependencyBotPr, ownerOfPr, ownershipOf, settledVerdictOrder } from "./pr-gate-readings-m2.ts";
export { CAUSE_OF_STALL, STALL_REASON, acceptanceGateOf, approvedAtHead, greenUnarmedOrders, mergeConflictOrders, redOnlyBySupersededRun, reviewGateOf, settleOutsideArm } from "./pr-gate-readings-m1.ts";
export type { UnarmedFacts } from "./pr-gate-readings-m1.ts";
export { type ReviewHeads, reviewerRoleFile } from "../../ticket-mode/reviewer-gate/verdict-orders.ts";

/**
 * PAID BY A RED TICK, OR BY ONE HOLDING A GREEN DRAFT (#3448). A healthy queue of ready pull requests never asks what is required, so
 * the UNCONDITIONAL read count is unchanged -- see `GH_READS` for what that count actually is, and for the correction that had to be
 * made to this very comment. A green DRAFT is the other asker: it is the pull request the ready-flip reaches, and the flip over a red
 * verify stamp is allowed only on a list of required checks that was actually read (`stampWithholdsReady`).
 *
 * (Extracted from `main`, which reached `complexity` 17 with the ternary inline -- the same seam the
 * dead man's switch took, and for the same reason: `main` is about delivering what the gate found.)
 *
 * @param prs the queue's pull requests, judged for red checks or a green draft
 * @param [read] the required-checks read, a seam so a test can count the calls
 */
export function requiredWhenNeeded(prs: any[], read: () => string[] | null = requiredCheckNames) {
  return anyChecksRed(prs) || anyGreenDraft(prs) ? read() : null;
}

/** agent-org#1578: the project's own job, whose verdict the home is read beside. */
export const REFUSALS_JOB = "deliberateRefusals";
/** How many shadow verdicts one tick may compute: each is several `gh` reads, and a pull request not reached waits for the next tick. */
export const MAX_REFUSAL_SHADOWS_PER_TICK = 3;
/** The record file, in the gate's state directory: one JSON line per pull request head, which is what the canary counts. */
export const REFUSALS_SHADOW_FILE = "outside-refusals-shadow.jsonl";

/**
 * agent-org#1578: THE HOST GATE'S HOME OF a11ign's `deliberateRefusals` JOB, behind `outside.refusals` in the project's `decisions.json` (shipped OFF). ON IS SHADOW.
 *
 * For each open, same-repository pull request by an org identity (ADR 0045 D4: an outside contributor never meets the org's process) whose job has SETTLED at its current head, the
 * home asks the verdict the arming doors already ask (`deliberateRefusalVerdict`: `mergeSafetyVerdict` and `closesVerdictOf`, the job's own commands) and appends it to
 * {@link REFUSALS_SHADOW_FILE} beside the job's. It returns nothing the gate acts on: a disagreement is a line in the log and a record, never a hold, a label or a refusal to arm.
 * IDEMPOTENT BY RECORD: a head already in the file is not asked again, so the second pass over the same tick writes nothing. Off or unreadable: no read and no write at all.
 */
export function settleOutsideRefusals(openPrs: any[], { scope, run, log, switchesPath = decisionSwitchesPath(HOME_SETTINGS), on, stateDir, now = () => new Date().toISOString(), verdictOf = deliberateRefusalVerdict }: {
  scope: string; run: (args: string[]) => string; log: (line: string) => void; stateDir: string; switchesPath?: string; on?: boolean; now?: () => string; verdictOf?: typeof deliberateRefusalVerdict;
}): { recorded: RefusalsShadow[]; } {
  const result: { recorded: RefusalsShadow[]; } = { recorded: [] };
  if (!(on ?? outsideRefusalsOn(switchesPath))) return result;
  const file = join(stateDir, REFUSALS_SHADOW_FILE);
  const seen = readSeenHeads(file, log);
  if (seen === null) return result;
  let asked = 0;
  for (const pr of openPrs) {
    const { head, author } = headAuthorOf(pr);
    if (isExternalPull(pr, head, author)) continue;
    if (seen.has(`${scope}#${pr.number}@${head}`)) continue;
    const job = refusalsJobVerdict(pr);
    if (job === null) continue;
    if (asked >= MAX_REFUSAL_SHADOWS_PER_TICK) break;
    asked++;
    const verdict = verdictOf({ number: pr.number, repo: scope, run, author });
    const { home, reason } = verdictWords(verdict);
    const record: RefusalsShadow = { repo: scope, number: Number(pr.number), head, at: now(), home, reason, job, agreement: home === job ? "agree" : "disagree" };
    try {
      mkdirSync(stateDir, { recursive: true });
      appendFileSync(file, `${JSON.stringify(record)}\n`);
    } catch (cause) {
      log(`OUTSIDE-REFUSALS: COULD NOT RECORD #${pr.number} (${errorLine(cause)}).\n`);
      continue;
    }
    result.recorded.push(record);
    log(`OUTSIDE-REFUSALS: #${pr.number}@${head.slice(0, 8)} home=${home} job=${job} ${record.agreement.toUpperCase()}${refusalDetail(home, reason)}\n`);
  }
  return result;
}

/**
 * The heads already in the refusals shadow file `file`, as `repo#number@head` keys, so a head is not asked again. Null when the file could not be read
 * for a reason other than its absence -- the line is `log`ged and nothing is recorded. `file` is the shadow file's path and `log` where a read failure is said.
 */
function readSeenHeads(file: string, log: (line: string) => void): Set<string> | null {
  const seen = new Set<string>();
  try {
    readFileSync(file, "utf8").split("\n").forEach((line) => { if (line !== "") seen.add(seenKeyOf(line)); });
    return seen;
  } catch (cause) {
    if ((cause as { code?: string; })?.code !== "ENOENT") { log(`OUTSIDE-REFUSALS: COULD NOT READ ${file} (${errorLine(cause)}), so nothing was recorded this tick.\n`); return null; }
    return seen;
  }
}

/** The first line of `cause`'s message, cut to 120 characters, for a log line. `cause` is whatever a read or a write threw. */
function errorLine(cause: unknown): string {
  return String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 120);
}

/**
 * agent-org#1578: WHAT THE PROJECT'S `deliberateRefusals` JOB SAID AT THIS HEAD, from the check rollup the tick already holds (no extra read). `null` is "not said yet or said nothing usable":
 * no run, a run still going, a cancelled one, or a conclusion this does not know. A skipped job is a pass, as `gate` counts it. Absence is never a pass.
 */
export function refusalsJobVerdict(pr: { statusCheckRollup?: unknown; }): "pass" | "refuse" | null {
  const run = newestPerName(Array.isArray(pr?.statusCheckRollup) ? pr.statusCheckRollup as any[] : []).find((check: any) => check?.name === REFUSALS_JOB) as { status?: string; conclusion?: string; } | undefined;
  if (!run || run.status !== "COMPLETED") return null;
  const conclusion = String(run.conclusion ?? "").toUpperCase();
  if (conclusion === "SUCCESS" || conclusion === "SKIPPED" || conclusion === "NEUTRAL") return "pass";
  const isFailedConclusion = conclusion === "FAILURE" || conclusion === "TIMED_OUT" || conclusion === "ACTION_REQUIRED" || conclusion === "STARTUP_FAILURE";
  if (isFailedConclusion) return "refuse";
  return null;
}

/**
 * #2084: ONE ORDER NAMING EVERY GREEN, UNHELD PULL REQUEST THAT GITHUB'S REVIEW REQUIREMENT IS HOLDING.
 *
 * THE BLIND SPOT, AND IT IS THE LAST ONE IN THIS FAMILY. `pr-checks-failing` names a red PR,
 * `pr-green-unarmed` names a green one nothing armed, and `queue-stalled.ts` names an armed one that
 * cannot merge -- and NONE of them can see a pull request that is green, unheld, armed, and refused by
 * GitHub's own `reviewDecision`. Measured 2026-09-23: #2049 sat in exactly that state for over seven hours
 * on a stale `CHANGES_REQUESTED` posted at a head the author had already fixed, and every org read
 * returned green-and-armed. Measured again at `468a74f1b` while this was being built: #2198, opened ready
 * at 17:39:37Z with ZERO reviews, `mergeStateStatus: BLOCKED`, `reviewDecision: REVIEW_REQUIRED`, armed --
 * and `decide` returned no order of any kind for it.
 *
 * THAT SECOND READING IS THE MEASUREMENT THE ROW ASKED FOR, AND IT SETTLES A QUESTION IT LEFT OPEN.
 * #2084 says of this done-when that "done-when 1 removes most of the need for it". It does not. #2198 has
 * NO REVIEW TO DISMISS -- it is a docs-and-tests PR, which `agent-practices.md` says opens READY rather
 * than as a draft, so the reviewer lane never sees it: until #2176 `draftOrder` returned `null` on its first
 * line for anything that is not a draft. Dismissing stale reviews cannot reach a pull request that has none. The
 * two halves of this row are therefore NOT the same fact stated twice, and the evidence is one PR that
 * neither half alone would have found.
 *
 * `product-manager`, AND ONE ORDER FOR THE SET -- `greenUnarmedOrders`' shape, for its reasons and one
 * more. The routing rule makes `product-manager` first reader for "the queue and process", and
 * `agent-practices.md` already gives it this exact act: "a draft with no verdict 30 minutes after the
 * author's prompt is reported to `product-manager`, who re-prompts once and then tells `ceo`". So this
 * cause needs no new reviewer-prompting machinery -- it hands an existing owner a state they could not
 * previously see. #2084 warned against building the reviewer half without measuring the remainder, and
 * routing to the reader whose brief already covers re-prompting is how that warning is honoured rather
 * than argued with.
 *
 * KEYED ON THE SET WITH EACH DECISION IN IT, AND DELIBERATELY NOT ON THE HEAD. A head in the key would
 * re-fire on every push, which during a rework is every few minutes; the STATE is what has to change
 * before the question is a new one. This also makes the key the row's own diagnosis in one string: with
 * `dismiss_stale_reviews: false` a push leaves `CHANGES_REQUESTED` standing, so the key does not move and
 * `product-manager` is not re-woken about an unchanged refusal -- and once it is `true`, that same push
 * dismisses the review, the decision becomes `REVIEW_REQUIRED`, the key moves, and the order fires with
 * the state that now needs a reviewer.
 *
 * #2283, THE #2001 PRINCIPLE APPLIED TO THIS CAUSE: A PULL REQUEST THAT CARRIES A `session:` LABEL IS THAT
 * SESSION'S ORDER, and only an unlabelled one stays in the set order below. `ceo`'s rule is that an order whose
 * subject carries a machine-readable owner goes to that owner, and `failingChecksOrder` and `notConvincedOrder`
 * already do it. It holds here because the reader has the label (`reviewBlocked` reads it off the same list) and
 * the one state it routes to a session is the author's to act on: a REFUSED pull request, whose rework the author owes.
 * (#3592: AWAITING_REVIEW is not routed here at all -- `draftOrder` starts its reviewer.)
 *
 * `UNRECOGNISED` STAYS AT `product-manager` WHOEVER OWNS THE PR (`ownedBy`). It is a value of GitHub's this gate
 * has never seen -- a fact about the gate's vocabulary, which the author can neither read nor fix.
 *
 * KEYED ON THE STATE AND NEVER THE HEAD, for the set order and the per-PR ones alike (#2084): the per-PR key is
 * `<session>/pr-review-blocked/pr-<n>/<CODE>`, so a push during a rework does not re-fire it. The head
 * is in the PROMPT of a refusal instead, as its first fact, where it informs without re-waking.
 */
export function reviewBlockedOrders(blocked: {
        number: number; code: string; why: string; session?: string | null; head?: string;
        refusedAt?: string | null;
    }[]): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const owned = blocked.filter(ownedBy);
  const unowned = blocked.filter((b) => !ownedBy(b));
  return [...reviewBlockedSetOrder(unowned), ...owned.map(ownedReviewBlockedOrder)];
}

/** A pull request whose blocked state is its own session's to act on: labelled and REFUSED (#3592: AWAITING_REVIEW is its reviewer's, never reported here). */
function ownedBy(b: { code: string; session?: string | null; }) {
  return Boolean(b.session) && b.code === REVIEW_STATE.REFUSED;
}

// The login the writer app opens a pull request as (a11ign/agent-org#1239) is `AUTOMATION_WRITER_LOGIN`, in `review-trust.ts`: the trust
// decision and this order must name the same account, so the constant lives where both can read it.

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
 * earlier runs at all.
 */
export function failingChecksOrder(pr: any, required: string[] | null = null, baseTip: { sha: string; date: string; } | null = null,
  { sameHeadRefail = false }: { sameHeadRefail?: boolean } = {}) {
  // ONLY A CHECK THAT CAN HOLD THE PULL REQUEST COUNTS AS RED. A settled-red job outside the required
  // set is a real failure and somebody's problem -- it is not THIS pull request being blocked, and
  // waking its session to "fix the cause on that branch" is a prompt spent on a PR that merges anyway.
  const onHead = newestPerName(pr.statusCheckRollup ?? []);
  const blocking = blockingChecks(onHead, required);
  if (checksSettledGreen(blocking) !== false) return null;
  if (redOnlyBySupersededRun(blocking, onHead)) return null;
  // a11ign#5528: a review-gated red is a reviewer's question (`draftOrder`), never the author's `pr-checks-failing`
  if (reviewGateOf(pr, required) !== null) return null;
  const head = String(pr.headRefOid ?? "");
  if (!head) return null;
  const shortHead = head.slice(0, 8);
  // `ownerOfPr` IS TOTAL (#2941): an unlabelled red PR is still a stalled PR, and its last answer is a session that can act.
  const { session } = ownerOfPr(pr);
  if (redOnlyFromAHold(pr) || redWhileWaiting(pr)) return null;
  const conflicting = conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING;
  const refailed = sameHeadRefail ? earlierFailuresOnHead(pr.statusCheckRollup ?? [], blocking) : [];
  const refails = Math.max(0, ...refailed.map(({ earlier }) => earlier));
  return failingChecksOrderOf({ session, pr, shortHead, blocking, baseTip, conflicting, refailed, refails });
}

/** What the `pr-checks-failing` order is built from: the owner, the pull request, its short head, the blocking checks, the base tip, whether it conflicts, the re-failed checks and the re-fail count. */
type FailingChecksOrderBound = Readonly<{ session: string; pr: any; shortHead: string; blocking: any[]; baseTip: { sha: string; date: string; } | null; conflicting: boolean; refailed: { name: string; earlier: number }[]; refails: number; }>;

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

/** A run that REPORTED a failure. `CANCELLED` is not one: a run superseded in its group (a push, or a rerun of a sibling run of the same head) is cancelled, and that is not the check failing. */
const REPORTED_FAILURES = ["FAILURE", "TIMED_OUT"];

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

/** The causes that ask a reviewer for a verdict. With the flag on, these are the only orders an outside or chairman-authored pull request keeps. */
export const REVIEW_CAUSES: readonly string[] = Object.freeze(["draft-awaiting-verdict", "verdict-comment-unreviewed"]);

/**
 * agent-org#1368: the pool a dependency bot's pull request's follow-up goes to, with the flag on. `ownerOfPr` names no session for such a pull request
 * (rung 6), so its orders were `ceo`'s. A worker is addressed by the pool, which `wake.ts` resolves to the first free engineer for any cause.
 */
export const DEPENDENCY_BOT_WORKER_SESSION = "engineers";

/** agent-org#1368: the follow-ups a dependency bot's pull request keeps with the flag on: its red checks, conflict and not-convinced verdict. */
export const DEPENDENCY_BOT_WORKER_CAUSES: readonly string[] = Object.freeze(["pr-checks-failing", "pr-merge-conflict", "verdict-not-convinced"]);
