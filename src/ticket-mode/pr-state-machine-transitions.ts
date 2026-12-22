/**
 * Split out of `src/ticket-mode/pr-state-machine.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CONFLICT, CancelledStep, CancelledTries, CheckEvent, CheckStep, ChecksRead, FAILED_CHECKS, FailedRead, HEAD_CHARS, HOLD_AFTER, MAX_CANCELLED_RERUNS, MAX_REARMS, MAX_REFUSALS, QUEUE_ACTOR, QUEUE_RERUNS_PER_HEAD, QueuePull, QueueRound, RED_RERUNS_PER_HEAD, RERUN_REASONS, RERUN_SETTLE_MS, RERUN_WAIT_MS, RETRY_WAIT_MS, ReadCheck, ReadJob, ReadReds, RerunReason, STILL_OUT, SettleStep, approvedAtHead, cancelledStep, candidatesOf, carriedFrom, checkNames, isUnsettledRerun, named, namedNote, noArmBecause, onInfrastructure, onLogs, onOwn, onRefused, passOnRerun, reasons, removedNote, rerunCameOutGreen, rerunRecord, rerunVerdict, reviewAtHead, runIdOf, runStillGoing, settleStep, shortHead, stillTheRerunFailure, takenRerun, withoutNote. The reasoning each declaration carries moved with it.
 */
// @ts-check

import type {
  CiRun, PullFeedback, QueueFailure, QueueFailureJob, QueueRemoval,
} from "../plugins/contracts/code-host.ts";
import {
  type CheckHead, openPulls, type PullHead, type ViewEntry,
} from "./board-view/view-types-and-filters.ts";
import type { FlakeCandidate, RerunRecord } from "./board-view/check-rerun-record.ts";
import type { QueueHead } from "./board-view/queue-head.ts";
import { MAX_CANCELLED_RUNS } from "./board-view/cancelled-rerun-words.ts";
import { failedTestOf } from "./failure-words.ts";
import { settledByPulls } from "./board-view/pull-settled.ts";
import type { PullState } from "./source.ts";
import { withoutKeys } from "../lib/without-keys.ts";

/**
 * A failing check with what its job's log says of it: the lines to quote, and why it is the infrastructure's and not the code's, when it is. `refusals` are the log's lines that say the check refused
 * (A11-179): a refusal names the ticket that owns what it refuses, and its words are not an error line's.
 */
export type ReadCheck = Readonly<{ name: string; lines: readonly string[]; refusals: readonly string[]; infrastructure: string | null; readable: boolean; detailsUrl: string | null }>;

/** The longest a red check that has others still running waits for its run to finish before the board reruns it anyway: GitHub reruns the failed jobs of a run only once the whole run has finished (A11-300). */
export const RERUN_WAIT_MS = 45 * 60_000;

/** How long after a rerun a failure that finished before it is read as the failure that was rerun, still on the check's page, and not as the rerun failing again: GitHub's read can lag the rerun by a few seconds. */
export const RERUN_SETTLE_MS = 5 * 60_000;

/** The reasons a red check is rerun for at one head: the code failed it, the worker's reply says it is not the change's, or the infrastructure failed it. */
export const RERUN_REASONS = ["code", "reply", "infrastructure"] as const;

/** Why a red check was rerun. */
export type RerunReason = (typeof RERUN_REASONS)[number];

/** The most reruns of one red check at one head, as many as there are reasons: the property tests of `pr-state-machine.test.ts` hold every random sequence to it. */
export const RED_RERUNS_PER_HEAD = RERUN_REASONS.length;

/** The most reruns the board makes of the cancelled runs that block a head: the first run is cancelled once before any rerun, so {@link MAX_CANCELLED_RUNS} cancelled runs are the first and the reruns. */
export const MAX_CANCELLED_RERUNS = MAX_CANCELLED_RUNS - 1;

/** How many refused reruns of cancelled runs the board puts up with for one head before it stops asking. */
export const MAX_REFUSALS = 3;

/** The characters of a head the card names, as GitHub's own short form does. */
const HEAD_CHARS = 8;

/** What the machine reads of a pull request at a watch: the parts of the code host's feedback the check rules turn on. */
export type ChecksRead = Pick<PullFeedback, "head" | "failing" | "failures" | "failedAt" | "pendingRequired"> & Partial<Pick<PullFeedback, "state">>;

/** The red checks of a head once their logs are read: the code's own, the infrastructure's, and how many fail where the run's files are not (A11-179). */
export type ReadReds = Readonly<{ own: readonly ReadCheck[]; infrastructure: readonly ReadCheck[]; outside: number }>;

/**
 * What the board has found, fed to {@link checkStep}: a watch's read of the pull request; the logs of its red checks, once a step asked for them; the checks a worker's reply calls unrelated (A11-300); or a rerun the code host refused, with its reason.
 * `now` is the caller's clock, read once, so the machine reads none.
 */
export type CheckEvent =
  | Readonly<{ on: "watch"; read: ChecksRead; now: number }>
  | Readonly<{ on: "logs"; head: string; reds: ReadReds; now: number }>
  | Readonly<{ on: "unrelated-reply"; head: string; checks: readonly ReadCheck[]; now: number }>
  | Readonly<{ on: "refused"; head: string; rerun: Extract<CheckStep, { do: "rerun" }>; why: string }>;

/**
 * What the board does next, from {@link checkStep}:
 * - `nothing`: no head, nothing red, or the head is answered already;
 * - `end`: the pull request merged or was closed, and its record goes;
 * - `wait`: not yet, and `reason` says why;
 * - `record-pass`: the rerun of the code's checks came out green: write its `flakes` and keep `record`, or, when the flake log cannot be written, do `otherwise`;
 * - `read-replies`: a round ended with the head where it was and the checks still red: read the worker's replies (A11-300);
 * - `read-logs`: read the red checks' logs and the checks red elsewhere, and feed them back as `logs`; `reran` is the head's record when the board reran at it already;
 * - `rerun`: rerun the jobs behind `checks` and keep `record`, whose note the log says, or feed a refusal back;
 * - `round`: brief a worker on `own`, naming `infrastructure`;
 * - `name`: a person decides, and `record` says why;
 * - `hold`: every red check fails where the run's files are not (A11-179): the hold rules answer it.
 */
export type CheckStep =
  | Readonly<{ do: "nothing" }>
  | Readonly<{ do: "end"; as: "merged" | "closed" }>
  | Readonly<{ do: "wait"; reason: string }>
  | Readonly<{ do: "record-pass"; record: CheckHead & { rerun: RerunRecord }; flakes: readonly FlakeCandidate[]; otherwise: CheckStep }>
  | Readonly<{ do: "read-replies" }>
  | Readonly<{ do: "read-logs"; reran: CheckHead | undefined }>
  | Readonly<{ do: "rerun"; for: RerunReason; checks: readonly ReadCheck[]; record: CheckHead & { note: string }; own: readonly ReadCheck[]; infrastructure: readonly ReadCheck[] }>
  | Readonly<{ do: "round"; own: readonly ReadCheck[]; infrastructure: readonly ReadCheck[]; record: CheckHead }>
  | Readonly<{ do: "name"; record: CheckHead & { note: string } }>
  | Readonly<{ do: "hold" }>;

/** Whether the pull request has checks still running, and the failure is recent enough to wait for them: the failed jobs of a run can be rerun only once the run has finished. A failure with no time is not waited for. PURE. */
export const runStillGoing = (read: ChecksRead, now: number): boolean => (read.pendingRequired ?? []).length > 0 && read.failedAt !== null && now - read.failedAt < RERUN_WAIT_MS;

/** Whether a rerun's red check is still the failure that was rerun, not yet replaced on the host by the rerun's own run (A11-300): it finished before the rerun, shortly after it. PURE. */
export const stillTheRerunFailure = (known: CheckHead | undefined, read: ChecksRead, now: number): boolean =>
  known?.rerun !== undefined && read.failedAt !== null && read.failedAt <= known.rerun.at && now - known.rerun.at < RERUN_SETTLE_MS;

/**
 * The rerun step once the code host has taken it, `now` being the time the board read then: the rerun a worker's reply asked for is stamped with it (A11-300), so a failure the host reports from while it was being made is still the one
 * that was rerun; the code's own rerun keeps the time it was decided at, read before it was made, and an infrastructure rerun has no time. PURE.
 */
export function takenRerun(step: Extract<CheckStep, { do: "rerun" }>, now: number): Extract<CheckStep, { do: "rerun" }> {
  const { record } = step;
  return step.for === "reply" && record.rerun !== undefined ? { ...step, record: { ...record, rerun: { ...record.rerun, at: now } } } : step;
}

/** A rerun the code host refused: the code's own checks get their round as before A11-300; an infrastructure or a reply's rerun is named for a person, since asked again on every watch it would be refused for ever. PURE. */
export function onRefused(head: string, rerun: Extract<CheckStep, { do: "rerun" }>, why: string): CheckStep {
  const { checks } = rerun;
  if (rerun.for === "code") return { do: "round", own: rerun.own, infrastructure: rerun.infrastructure, record: { head, step: "round" } };
  if (rerun.for === "reply") return named(head, `${checkNames(checks)} failed on ${shortHead(head)}, and the worker's reply says the failure is not from the change, but it could not be rerun (${why}): a person decides`);
  return named(head, `${checkNames(checks)} failed on ${shortHead(head)} for an infrastructure reason (${reasons(checks)}) and could not be rerun (${why}): a person decides`);
}

/** The red checks of a head once their logs are read. PURE. */
export function onLogs(known: CheckHead | undefined, head: string, reds: ReadReds, now: number): CheckStep {
  const { own, infrastructure, outside } = reds;
  if (own.length > 0) return onOwn(known, head, reds, now);
  // The rerun of the code's own checks is still under way, and what is red now is neither the code's own nor an infrastructure failure: its record is kept, not replaced by a hold or an infrastructure rerun that would forget what to record if it passes (A11-300).
  if (infrastructure.length === 0 && isUnsettledRerun(known, head)) return { do: "wait", reason: `the rerun of ${known.rerun.candidates.map(({ check }) => check).join(", ")} at ${shortHead(head)} is still under way` };
  if (infrastructure.length === 0 && outside > 0) return { do: "hold" };
  return onInfrastructure(known, head, infrastructure);
}

/**
 * The code's own red checks at a head (A11-300): rerun once before any worker is asked, unless one has no job to rerun or the head was rerun at already; red again after a rerun the worker's reply asked for, a person decides; else a round. PURE.
 */
function onOwn(known: CheckHead | undefined, head: string, reds: ReadReds, now: number): CheckStep {
  const { own, infrastructure } = reds;
  const reran = known?.head === head && known.step === "rerun" ? known : undefined;
  if (reran === undefined && own.every(({ detailsUrl }) => detailsUrl !== null)) {
    const note = `Reran ${checkNames(own)} on ${shortHead(head)} before asking a worker: a worker is asked only if ${own.length === 1 ? "it fails" : "they fail"} again`;
    return { do: "rerun", for: "code", checks: [...own, ...infrastructure], record: rerunRecord(head, note, "code", now, own), own, infrastructure };
  }
  if (reran?.rerun?.for === "reply") return named(head, `${checkNames(own)} failed again on ${shortHead(head)} after a rerun the worker's reply asked for: a person decides`, { redAgain: own.map(({ name }) => name) });
  return { do: "round", own, infrastructure, record: { head, step: "round" } };
}

/** The record of a rerun of the code's own red checks (A11-300), with what failed kept for the flake log. PURE. */
export const rerunRecord = (head: string, note: string, kind: "code" | "reply", at: number, checks: readonly ReadCheck[]): CheckHead & { note: string } =>
  ({ head, step: "rerun", note, rerun: { for: kind, at, candidates: candidatesOf(checks) } });

/** The flake candidates of the checks a rerun is for: the test or step that failed in each, and the run it failed in. PURE. */
const candidatesOf = (checks: readonly ReadCheck[]): FlakeCandidate[] =>
  checks.flatMap((check) => (check.detailsUrl === null ? [] : [{ test: failedTestOf(check), check: check.name, run: check.detailsUrl }]));

/** Checks that failed for an infrastructure reason and no check of the code's (A11-154): rerun once; red again after an infrastructure rerun at the same head, a person decides. PURE. */
function onInfrastructure(known: CheckHead | undefined, head: string, checks: readonly ReadCheck[]): CheckStep {
  const reranForIt = known?.head === head && known.step === "rerun" && known.rerun === undefined;
  if (reranForIt) return named(head, `${checkNames(checks)} failed again on ${shortHead(head)} after a rerun (${reasons(checks)}): a person decides`);
  const note = `Reran ${checkNames(checks)} on ${shortHead(head)}: ${reasons(checks)}`;
  return { do: "rerun", for: "infrastructure", checks, record: { head, step: "rerun", note }, own: [], infrastructure: checks };
}

/** The names of checks, as a note lists them. PURE. */
export const checkNames = (checks: readonly Pick<ReadCheck, "name">[]): string => checks.map((check) => check.name).join(", ");

const reasons = (checks: readonly ReadCheck[]): string => [...new Set(checks.map((check) => check.infrastructure))].join(" and ");

/** A step that names a person, with the record that says why. PURE. */
export const named = (head: string, note: string, extra: Partial<CheckHead> = {}): CheckStep => ({ do: "name", record: { head, step: "named", note, ...extra } });

/** THE PASS ON A RERUN (A11-300): the record that says the rerun of the code's checks passed and was recorded as a flake, or null when the head's record is no such rerun or it has not come out green. PURE. */
export function passOnRerun(known: CheckHead | undefined, read: ChecksRead, otherwise: CheckStep): CheckStep | null {
  if (!isUnsettledRerun(known, read.head) || !rerunCameOutGreen(known.rerun, read)) return null;
  const note = `${known.rerun.candidates.map(({ check }) => check).join(", ")} failed on ${shortHead(known.head)} and passed on rerun: recorded as a flake`;
  return { do: "record-pass", record: { ...known, note, rerun: { ...known.rerun, passed: true } }, flakes: known.rerun.candidates, otherwise };
}

/** A head as the card names it. PURE. */
export const shortHead = (head: string): string => head.slice(0, HEAD_CHARS);

/** Whether a record is the rerun of the code's own checks at `head`, which has not yet come out green and been recorded. PURE. */
export const isUnsettledRerun = (known: CheckHead | undefined, head: string | null): known is CheckHead & { rerun: RerunRecord } =>
  known?.step === "rerun" && known.head === head && known.rerun !== undefined && known.rerun.passed !== true && known.rerun.candidates.length > 0;

/** Whether none of a rerun's checks is red or running now: the host says which required checks are running, and says none, and none of the rerun's checks is among the failures. PURE. */
const rerunCameOutGreen = (record: RerunRecord, read: ChecksRead): boolean =>
  read.pendingRequired !== undefined && read.pendingRequired.length === 0 && !record.candidates.some(({ check }) => read.failures.some(({ name }) => name === check));

/** The reruns of the cancelled runs that block a head, as the run's log records them (A11-403): taken by the host, refused by it, and whether the board stopped. */
export type CancelledTries = Readonly<{ taken: number; refused: number; stopped: boolean }>;

/**
 * What the board does about the cancelled runs that block an approved, armed head: nothing more (`leave`: it stopped, whose line the card shows, or the host refused {@link MAX_REFUSALS} reruns, each of which the run's timeline shows),
 * `ask-busy` the code host whether a run of the workflow is in progress there, `wait` while one is, `stop` and say so, or `rerun` one. `reason` says why it leaves or waits.
 */
export type CancelledStep = Readonly<{ do: "ask-busy" | "stop" | "rerun" }> | Readonly<{ do: "leave" | "wait"; reason: string }>;

/**
 * THE TRANSITION OF THE CANCELLED RUNS THAT BLOCK A HEAD (A11-342, A11-403). `tries` is what the log records at the head; `busy` is whether the code host says a run of the workflow is still in progress there, or `unread` before the
 * board asked, which it does only when the step is not `leave`. At most {@link MAX_CANCELLED_RERUNS} reruns, then one stop; refusals are asked again up to {@link MAX_REFUSALS}. PURE.
 */
export function cancelledStep(tries: CancelledTries, busy: boolean | "unread"): CancelledStep {
  const spent = tries.taken >= MAX_CANCELLED_RERUNS;
  if (tries.stopped) return { do: "leave", reason: `the cancelled runs were rerun ${MAX_CANCELLED_RERUNS} times at the head and cancelled again: the board has stopped rerunning them` };
  if (!spent && tries.refused >= MAX_REFUSALS) return { do: "leave", reason: `the code host refused ${MAX_REFUSALS} reruns of the cancelled runs at the head: the board has stopped asking` };
  if (busy === "unread") return { do: "ask-busy" };
  if (busy) return { do: "wait", reason: "a run of the cancelled check's workflow is still in progress at the head: a rerun now would cancel it" };
  return spent ? { do: "stop" } : { do: "rerun" };
}

/** How many removals for failed checks, with no push between, the board puts up with before it holds the pull request from the arm bot: the ticket says "more than twice". */
export const HOLD_AFTER = 3;

/** How many times the board asks the arm bot to arm a pull request again at one head, for a removal the change did not cause or a round that pushed nothing: the ticket says "at most two re-arms per head". */
export const MAX_REARMS = 2;

/** How many times the failed jobs of a merge group are rerun at one head before a worker is asked (A11-371): once, and a second removal goes to the run. */
export const QUEUE_RERUNS_PER_HEAD = 1;

/** The longest the board waits for the rerun of a merge group's jobs before it asks a worker anyway: the pull request must not sit out of the queue for more than half an hour (A11-371). */
export const RETRY_WAIT_MS = 30 * 60_000;

/** The reason the queue gives for a removal after a failed `merge_group` run. */
export const FAILED_CHECKS = /^failed_checks$/i;

/** The reasons that are a merge conflict. */
export const CONFLICT = /conflict/i;

/** The account the queue itself removes as: a removal by anyone else is a person's decision. */
const QUEUE_ACTOR = /^github-merge-queue(?:\[bot\])?$/i;

/** What the log says of a pull request still out of the queue after an ask the arm bot refused. */
export const STILL_OUT = "it is still out of the merge queue";

/**
 * One open pull request as the queue rules read it: its address, the code host's read of it, whether the code host can ask the arm bot (`canRearm`) and read a run's conclusion (`canReadRuns`), since when the watch has found it approved, green and unarmed for too long in a repository with a merge flow (`unarmedSince`, HEY-56), and whether the round the board started for it is over
 * and left it where it was (`roundOver`: the run is finished with a worker neither waiting on a person's answer nor handed back at the round cap, both of which are a person's to decide).
 */
export type QueuePull = Readonly<{
  url: string;
  read: Pick<PullFeedback, "head" | "queue" | "approvedAtHead" | "verdictAtHead" | "reviewDecision" | "conflicting">;
  canRearm: boolean;
  canReadRuns: boolean;
  roundOver: boolean;
  unarmedSince?: number;
}>;

/** One failing job of the merge group, with its log read. */
export type ReadJob = Readonly<{ job: QueueFailureJob; check: ReadCheck }>;

/** A removal for failed checks once the run behind it (`failure`, null when it could not be read) and the logs of the jobs a round is about are read; `count` is the removals for failed checks at the head, and `prior` the record a re-arm or a rerun left. */
export type FailedRead = Readonly<{ removal: QueueRemoval; count: number; prior: QueueHead | undefined; failure: QueueFailure | null; jobs: readonly ReadJob[] }>;

/** The round a removal starts, which the caller briefs: a fix round for a failed `merge_group` run, with the re-arms already made and whether the board re-arms when it pushes nothing, or a conflict round. */
export type QueueRound =
  | Readonly<{ kind: "fix"; seen: FailedRead; rearms: number; willRearm: boolean }>
  | Readonly<{ kind: "conflict"; removal: QueueRemoval }>;

/** The card's words for a pull request removed `count` times, naming the jobs that failed, and what is wrong with the hold when something is. PURE. */
export const removedNote = (count: number, jobs: readonly string[], trouble?: string): string =>
  `removed from the merge queue ${count} times${jobs.length === 0 ? "" : `: ${jobs.join(", ")}`}${trouble === undefined ? "" : `, and ${trouble}`}`;

/** The re-arms and the rerun a record carries to the next answer at its head. PURE. */
export const carriedFrom = (prior: QueueHead | undefined): Pick<QueueHead, "rearms" | "retried"> => {
  const rearms = prior?.rearms ?? 0;
  return { ...(rearms === 0 ? {} : { rearms }), ...(prior?.retried === true ? { retried: true } : {}) };
};

/** The card's words for a removal the board does not answer: its reason, and who removed it when that was not the queue. PURE. */
export function namedNote({ reason, actor }: QueueRemoval): string {
  const by = actor === null || QUEUE_ACTOR.test(actor) ? "" : ` by ${actor}`;
  return `removed from the merge queue${by}: ${reason}`;
}

/** Why the board does not ask the arm bot to arm the pull request at this record, first or again, or null when it may. PURE. */
export function noArmBecause({ canRearm, read }: QueuePull, record: QueueHead): string | null {
  if (!canRearm) return "the code host cannot ask the arm bot";
  if (record.step === "held") return record.held === true ? "it is held from the arm bot" : "it is to be held from the arm bot, which the code host has not done yet";
  if ((record.rearms ?? 0) >= MAX_REARMS) return `the arm bot was asked ${MAX_REARMS} times at this head already`;
  if (!approvedAtHead(read)) return "it is not approved at this head";
  if (read.conflicting) return "it conflicts with its base";
  return null;
}

/** `record` without the line the card shows, and without an ask the arm bot refused: the pull request is in the queue. A rerun still to be judged is given up (A11-371): the pull request is queued, and the rerun was made for this head. PURE. */
export function withoutNote(record: QueueHead): QueueHead {
  const rest = withoutKeys(record, "note", "refused", "retry");
  return record.step === "retrying" ? { ...rest, step: "rearmed" } : rest;
}

/**
 * What the rerun of a merge group's jobs came to: `passed` when every run rerun has concluded green (a green read can only be the rerun's, since the runs were red); `failed` when one concluded otherwise, believed only once {@link RERUN_SETTLE_MS} have passed since the rerun,
 * because a read just after it can still show the failure that was rerun; else `waiting`, which is also what a run the host would not say anything of is. PURE.
 */
export function rerunVerdict(at: number, runs: readonly (CiRun | null)[] | null, now: number): "passed" | "failed" | "waiting" {
  if (runs === null || runs.some((run) => run === null || run.status !== "completed")) return "waiting";
  if (runs.every((run) => run?.conclusion === "success")) return "passed";
  return now - at >= RERUN_SETTLE_MS ? "failed" : "waiting";
}

/** The id of the run a job's page belongs to (`.../actions/runs/<id>/job/<id>`), or null for an address that names no job, which the code host leaves out of a rerun. PURE. */
export function runIdOf(detailsUrl: string): number | null {
  const id = /\/actions\/runs\/(\d+)\/job\/\d+/.exec(detailsUrl)?.[1];
  return id === undefined ? null : Number(id);
}

/**
 * What a review round's `done` does with its ticket, from {@link settleStep}: `complete` it now, since every pull request of the run merged or closed and one merged; `ask` a person, since every one closed unmerged and nothing was built;
 * or `wait` for the merge of the pull requests still open, or not yet read, and `reason` says which.
 */
export type SettleStep = Readonly<{ do: "complete" }> | Readonly<{ do: "wait" | "ask"; reason: string }>;

/**
 * THE SETTLE OF A RUN BY ITS PULL REQUESTS (A11-173). `entry` is the run, whose own pull requests are judged; `states` is what the tracker read of them, by address. Every one merged or closed, with one merged, completes the ticket; every one closed
 * unmerged asks a person; else the run waits for the ones still open or unread, which the reason names. PURE: it reads no file, network or clock.
 */
export function settleStep(entry: ViewEntry, states: Readonly<Record<string, PullState>>): SettleStep {
  const read = { ...entry, pullStates: states };
  const settled = settledByPulls(read);
  if (settled === "completed") return { do: "complete" };
  if (settled === "cancelled") return { do: "ask", reason: "its pull requests were closed without merging" };
  const open = openPulls(read).map(({ url }) => url);
  return { do: "wait", reason: open.length === 0 ? "it has no pull request to settle it" : `${open.join(", ")} not merged or closed yet: the ticket completes when they merge` };
}

/**
 * What a read says of a head's review for readiness (A11-179), or undefined when the code host did not say: `none` when no review sits at the head, whatever GitHub's decision says, `approved` when the newest verdict on the head approves it
 * and GitHub's review decision is approved or needs none, `changes-requested` when a verdict is there and either asks for changes, and `none` otherwise, which is also a branch whose decision still asks for a review. GitHub's decision
 * follows the pull request and not the commit (A11-340): it stays `changes-requested` after a push to a head nobody has reviewed, so it says nothing of a head without a verdict. PURE.
 */
export function reviewAtHead(read: Pick<PullFeedback, "verdictAtHead" | "reviewDecision">): PullHead["review"] {
  if (read.verdictAtHead === undefined || read.reviewDecision === undefined) return undefined;
  if (read.verdictAtHead === null) return "none";
  if (read.reviewDecision === "changes-requested" || read.verdictAtHead === "changes-requested") return "changes-requested";
  const approvedAtHead = read.verdictAtHead === "approved" && (read.reviewDecision === "approved" || read.reviewDecision === null);
  return approvedAtHead ? "approved" : "none";
}

/**
 * Whether the pull request is approved at its head as the host says: the newest verdict on the head approves and GitHub's decision does not ask for another. The verdict is anyone's but the workers' own, the board's reviewer
 * included (A11-397): `approvedAtHead` leaves the reviewer out, so that its approval is no person's answer to the worker's feedback, and a pull request only the reviewer approved would never be armed again. A newest verdict
 * that asks for changes refuses it, whoever wrote it, as the card and the wait on a pull request read it. PURE.
 */
const approvedAtHead = ({ approvedAtHead: approved, verdictAtHead, reviewDecision }: QueuePull["read"]): boolean =>
  (approved || verdictAtHead === "approved") && verdictAtHead !== "changes-requested" && (reviewDecision ?? "approved") === "approved";
