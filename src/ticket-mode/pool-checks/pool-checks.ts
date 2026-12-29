// @ts-check
import { workflowRunIdOf } from "../../ci/newest-check-run.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import { decisionsWithoutAutomatic } from "../auto-answers/entry.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { readBodyRed } from "../body-checks/read.ts";
import { answerOverrun } from "../overrun/answer-overrun.ts";
import type { WatchedPull } from "../overrun/answer-overrun.types.ts";
import { carryOverrun, overrunAt, withoutAnotherRerun, withoutHold } from "../overrun/overrun-step.ts";
import { NO_RERUN_ADVICE } from "../overrun/overrun-words.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { hasSaidUnrelated, isCallingUnrelated } from "../pr-state-machine/failure-words.ts";
import { checkStep, takenRerun } from "../pr-state-machine/red-check-transitions.ts";
import type { CheckStep, ReadCheck } from "../pr-state-machine/red-check-transitions.types.ts";
import { checkNames, shortHead } from "../pr-state-machine/red-check-transitions/head-records.ts";
import type { Flake } from "../pull-reading/flakes.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { QUOTED_LINES, readCheckWhenAnswered } from "./check-log-reading.ts";
import { notOursAnswer } from "./held-check-owners.ts";
import { checksToAnswer, updateHeld, updateOnFix } from "./held-pull-update.ts";
import { isHeadBusy } from "./pool-cancelled-gate.ts";
import type { AnswerChecksGiven, CheckAnswer, FinishInput, FlakeWrite, HeadedWatch, LoggedStep, LogsRead, OpenPull, PassAnswers, PerformInput, PullAnswer, PullAnswerInput, RedsWatch, RepliesRound } from "./pool-checks.types.ts";
import type { RedChecks } from "./pool-checks-red.types.ts";
import { NO_FOREIGN_REDS } from "./pool-foreign-checks.ts";
import type { ForeignReds, ForeignRedsRead } from "./pool-foreign-checks.types.ts";
export type { ReadCheck } from "../pr-state-machine/red-check-transitions.types.ts";
export { infrastructureCause, QUOTED_LINES, readCheck, registryCause } from "./check-log-reading.ts";
export { askUpdate } from "./held-pull-update.ts";


/** A failing check with what its job's log says of it, as `pr-state-machine/` defines it: exported here too, where the log is read. */

/**
 * The line that names the checks a round is not about because they fail where the run's files are not (A11-179). PURE.
 * @param url the pull request's address
 * @param names the checks that fail where the run's files are not
 */
const foreignLine = (url: string, names: readonly string[]): string =>
  `${names.join(", ")} also failed on the head commit of ${url}, but ${names.length === 1 ? "fails" : "fail"} on the default branch or on pull requests that touch none of your files: that is not a fault in your change, so leave ${names.length === 1 ? "it" : "them"}.`;

/**
 * The line that names a check that failed for an infrastructure reason in a round that is not about it. PURE.
 * @param url the pull request's address
 * @param check the check that failed, with its infrastructure cause
 */
const infrastructureLine = (url: string, check: ReadCheck): string =>
  `${check.name} also failed on the head commit of ${url} for an infrastructure reason (${check.infrastructure}): that is not a fault in your change, so leave it; the next push runs it again.`;

/**
 * The line that tells a worker what to do with a failure that is not its change's, so the board can rerun it (A11-300). PURE.
 * @param url the pull request's address
 */
const unrelatedAdvice = (url: string): string =>
  `If a check above failed for a reason that is not your change (it fails without your change too), push nothing for it, and reply on ${url} saying the failure is unrelated to your change and why: the board then reruns the failed jobs once.`;

const UNANSWERED: PullAnswer = { lines: [], answer: null };

/**
 * A hold with why the board cannot update it from main after its fix merged (A11-428) added to its card's note, when there is a why. PURE.
 * @param answer the record the card's note is added to
 * @param why why the board cannot update the pull request, or undefined when it can
 */
const withWhy = (answer: CheckHead, why: string | undefined): CheckHead => (why === undefined ? answer : { ...answer, note: `${answer.note}; ${why}` });

/**
 * The checks a rerun found red again, carried onto the record of the next answer for the pull request (A11-343), so a later head's round still knows them; and the reruns made at the head, onto a later record of the same head (HEY-583).
 * @param answer the record of the answer for the pull request, or null when there is none
 * @param known the record the board held for the pull request before this pass
 */
const withCarried = (answer: CheckHead | null, known: CheckHead | undefined): CheckHead | null => {
  if (answer === null || known === undefined) return answer;
  const redAgain = answer.redAgain ?? known.redAgain;
  const reruns = answer.reruns ?? (known.head === answer.head ? known.reruns : undefined);
  return { ...answer, ...(redAgain !== undefined && { redAgain }), ...(reruns !== undefined && { reruns }) };
};

/**
 * Whether the record of a pull request's checks is kept as it is: there is one, it is not one of checks red elsewhere (made again from each watch's reads, A11-179) unless it says that the head has had its one rerun (HEY-278), and the head has not moved. The record of an update
 * from main (A11-215) is also kept once the head has moved, while the new head's checks have not all concluded, so the card goes on saying why they run. PURE.
 * @param known the record the board holds for the pull request, if any
 * @param read what the board read of the pull request
 */
const isKept = (known: CheckHead | undefined, read: PullFeedback): known is CheckHead =>
  known !== undefined && (known.step !== "not-ours" || (read.head !== null && known.rerun !== undefined)) && (read.head === null || known.head === read.head || (known.step === "updated" && (read.pendingRequired ?? []).length > 0));

/**
 * Answer the red checks of a finished run's open pull requests (A11-154): each pull request whose head has checks failing that the board has not answered at that head. The pull
 * requests that are no longer open, and the heads a pull request has moved off, are dropped from the record. The effects are the rerun of a check that is red at a head, the flakes written when a rerun passes, the reads of the replies of a round that ended with its checks red, and the reads of the
 * logs of the checks that failed; the record is returned, for the caller to write with the round it queues. `foreign` says which checks fail where the run's files are not (A11-179).
 * @param context the pool's context: the code host, the clock and the log
 * @param entry the run whose pull requests are answered
 * @param given the open pull requests and the checks that fail where the run's files are not
 * @param given.open the open pull requests, with what the board read of each
 * @param given.foreign the checks that fail where the run's files are not
 */
export async function answerChecks(context: PoolContext, entry: Entry, given: AnswerChecksGiven): Promise<CheckAnswer> {
  const { open, foreign = NO_FOREIGN_REDS } = given;
  let answers: PassAnswers = { lines: [], heads: {}, withoutRound: {}, rounds: [] };
  for (const pull of open) answers = await addPullAnswer(answers, { ctx: context, entry, pull, foreign });
  return { feedback: answers.lines.length === 0 ? null : answers.lines.join("\n"), heads: answers.heads, withoutRound: answers.withoutRound, uncounted: answers.rounds.length > 0 && answers.rounds.every(({ uncounted }) => uncounted === true) };
}

/**
 * Adds the answer of one open pull request to the pass: its lines, its rounds, and its record in both the whole record and the one without rounds. The
 * effects are those of {@link answerPull}.
 * @param answers what the pass has answered so far, which this adds to
 * @param given the pool's context, the run, the open pull request and the checks that fail where the run's files are not
 * @param given.ctx the pool's context
 * @param given.entry the run whose pull request is answered
 * @param given.pull the open pull request, with what the board read of it
 * @param given.foreign the checks that fail where the run's files are not
 */
async function addPullAnswer(answers: PassAnswers, given: PullAnswerInput): Promise<PassAnswers> {
  const { ctx: context, entry, pull, foreign } = given;
  const known = entry.checkHeads?.[pull.url];
  const stays = isKept(known, pull.read) ? { [pull.url]: keptRecord(known, pull.read) } : {};
  const { lines: found, answer: answered } = await answerPull({ ctx: context, entry, ...pull }, known, foreign);
  const answer = withCarried(answered, known);
  answers.lines.push(...found);
  if (answer?.step === "round") answers.rounds.push(answer);
  return { lines: answers.lines, rounds: answers.rounds, heads: { ...answers.heads, ...stays, ...(answer !== null && { [pull.url]: answer }) }, withoutRound: { ...answers.withoutRound, ...stays, ...(!(answer === null || answer.step === "round") && { [pull.url]: answer }) } };
}

/**
 * A record the board keeps for a head it has answered. A name for a person, and a hold ({@link withoutHold}), is dropped once nothing fails on that head any more: it was fixed, and the head stays answered. What says that the head has had its one rerun is kept (HEY-278). PURE.
 * @param known the record the board holds for the pull request
 * @param read what the board read of the pull request
 */
function keptRecord(known: CheckHead, read: PullFeedback): CheckHead {
  if (read.failing.length > 0) return known;
  if (known.step === "not-ours") return withoutHold(known);
  if (known.step !== "named") return known;
  const { head, step, rerun, redAgain, answeredTo, reruns } = known;
  return { head, step, ...(rerun?.overrun !== undefined && { rerun }), ...(redAgain !== undefined && { redAgain }), ...(answeredTo !== undefined && { answeredTo }), ...(reruns !== undefined && { reruns }) };
}

/**
 * What the board does about the checks of the open pull request `watched` at its head, whose record is `known`: first the ones that run too long, which are stopped and rerun once (HEY-278, {@link answerOverrun}), else the red ones ({@link answerReds}), `foreign` saying which of them fail where the run's files are not.
 * @param watched the open pull request, with the run it belongs to
 * @param known the record the board holds for the pull request at its head, if any
 * @param foreign the checks that fail where the run's files are not
 */
async function answerPull(watched: WatchedPull, known: CheckHead | undefined, foreign: ForeignReds): Promise<PullAnswer> {
  const overrun = await answerOverrun(watched, known);
  if ("answer" in overrun) return overrun;
  const { ctx: context, entry, url, read } = watched;
  const { lines, answer } = await answerReds({ ctx: context, entry, pull: { url, read }, known: overrun.known, foreign });
  return { lines, answer: carryOverrun(answer, known, context.now()) };
}

/**
 * What the board does about the red checks of one open pull request at its head, once for each head (A11-154), as {@link checkStep} decides from the record it holds and what it reads: `heads` for the pull request with the answer added,
 * and the lines a round answers, if any. A pass on the rerun of the code's checks is recorded as a flake. A round that ended with the head where it was and the checks still red is answered by a rerun when the worker's reply says the
 * failure is not its change's ({@link answerUnrelatedReply}). Otherwise the logs are read: checks the code failed are rerun once (A11-300) and briefed only if red again; checks that failed for an infrastructure reason are rerun once and
 * named for a person if red again. A check that is red where the run's files are not (`foreign`, A11-179) starts no round and is not rerun, and it is looked at again on every watch, which is why it is the one record that does not end the
 * answer for its head. A pull request held as red on main whose checks main now passes is brought up to date with main instead ({@link updateHeld}), and so is one whose fix ticket, which the board filed, merged ({@link updateOnFix}, A11-428).
 * A head red on its description alone whose description was edited since waits for the rerun that reads it (HEY-369): nothing is read, rerun or briefed for it. The fixes an update found the branch already has are taken, so the hold made next does not name them and its red is read afresh.
 * @param watch the pool's context, the run, the open pull request with what the board read of it, the record the board holds for it at its head, and the checks that fail where the run's files are not
 */
async function answerReds(watch: RedsWatch): Promise<PullAnswer> {
  const { ctx: context, entry, pull, known } = watch;
  const { head } = pull.read;
  if (head === null) return UNANSWERED;
  const step = await watchStep(watch, head);
  if (step.do === "record-pass" && wroteFlakes({ ctx: context, entry, url: pull.url, step })) return { lines: [], answer: step.record };
  const next = step.do === "record-pass" ? step.otherwise : step;
  if (next.do !== "read-logs" && next.do !== "read-replies") return unreadAnswer(next, known, head);
  const body = await readBodyRed(context, pull.url, pull.read);
  if (body.state === "waiting") return UNANSWERED;
  return next.do === "read-replies" ? answerUnrelatedReply({ ...watch, head }) : answerRedLogs({ ...watch, head });
}

/** The answer of a watch that reads nothing: a hold that waits for a newer run (`step`) is kept as `known` says it at `head`, so the card keeps its line. PURE. */
const unreadAnswer = (step: CheckStep, known: CheckHead | undefined, head: string): PullAnswer =>
  (step.do === "wait" && known?.head === head && known.step === "not-ours" ? { lines: [], answer: known } : UNANSWERED);

/**
 * The step a watch of the pull request comes to. Before a log or a reply is read, and only where a newer run would hold it, the code host is asked whether one of the failing checks' workflows has a run going at the head (HEY-583).
 * @param watch the pool's context, the open pull request with what the board read of it, and the record the board holds for it at its head
 * @param watch.ctx the pool's context: the code host and the clock
 * @param watch.pull the open pull request, with what the board read of it
 * @param watch.known the record the board holds for the pull request at its head, if any
 * @param head the pull request's head commit
 */
async function watchStep({ ctx: context, pull, known }: RedsWatch, head: string): Promise<CheckStep> {
  const { read } = pull;
  const watched = { on: "watch", read, now: context.now() } as const;
  const step = checkStep(known, watched);
  if (step.do === "read-replies" && context.repliesRead.has(repliesMark(pull, known))) return step;
  const held = checkStep(known, { ...watched, busy: true });
  if (actionOf(held) === actionOf(step)) return step;
  const jobs = failingJobsOf(read);
  const isHeld = jobs.length > 0 && await isHeadBusy(context, jobs, head);
  return isHeld ? held : step;
}

/** What `step` does once a rerun's pass, if it records one, is written. PURE. */
const actionOf = (step: CheckStep): CheckStep["do"] => (step.do === "record-pass" ? step.otherwise.do : step.do);

/** The job addresses of the failing checks of `read` that name a workflow run: a commit status names none, and is never held by a newer run. PURE. */
const failingJobsOf = (read: PullFeedback): string[] =>
  read.failures.flatMap(({ name, detailsUrl }) => (detailsUrl !== null && read.failing.includes(name) && workflowRunIdOf({ detailsUrl }) !== null ? [detailsUrl] : []));

async function answerRedLogs(watch: HeadedWatch): Promise<PullAnswer> {
  const { ctx: context, entry, pull, known, foreign } = watch;
  const reds = await foreign(entry, pull.url);
  const fixed = await updateOnFix({ ctx: context, entry, pull, known, reds });
  if (fixed !== null && "answer" in fixed) return fixed;
  const mended = await updateHeld({ ctx: context, entry, pull, known, reds });
  if (mended !== null) return mended;
  return answerFromLogs({ ...watch, reds, heldRecord: fixed?.held ?? known, why: fixed?.why });
}

async function answerFromLogs(given: LogsRead): Promise<PullAnswer> {
  const { ctx: context, pull: { read }, reds } = given;
  const answered = checksToAnswer(read);
  const outside = answered.filter(({ name }) => reds.names.has(name));
  const checks = await readChecksNotOutside(context, answered, reds);
  if (checks === null) return UNANSWERED;
  return answerFromRead(given, { outside, checks });
}

async function answerFromRead({ ctx: context, entry, pull, head, known, reds, heldRecord, why }: LogsRead, { outside, checks }: RedChecks): Promise<PullAnswer> {
  const own = checks.filter((check) => check.infrastructure === null);
  const infrastructure = checks.filter((check) => check.infrastructure !== null);
  const now = context.now();
  const { failedAt } = pull.read;
  const logged = checkStep(known, { on: "logs", head, reds: { own, infrastructure, outside: outside.length }, failedAt, now });
  const next = withoutAnotherRerun(logged, { known, head, answeredTo: failedAt ?? now });
  if (next.do === "hold") return { lines: [], answer: withWhy(await notOursAnswer({ ctx: context, entry, pull, head, outside, known: heldRecord, reds }), why) };
  return finish({ entry, url: pull.url, outside, step: await perform({ ctx: context, entry, known, step: next, failedAt }), previous: known });
}

async function readChecksNotOutside(context: PoolContext, answered: readonly FailingCheck[], reds: ForeignRedsRead): Promise<ReadCheck[] | null> {
  const checks: (ReadCheck | null)[] = [];
  for (const check of answered) if (!reds.names.has(check.name)) checks.push(await readCheckWhenAnswered(context, check));
  return checks.includes(null) ? null : (checks as ReadCheck[]);
}

/**
 * The answer a step comes to: a rerun or a name for a person is logged and recorded; a round briefs the code's own red checks with their log lines, names the infrastructure failures and the checks red elsewhere (`outside`) it is not about,
 * and is uncounted when every check it answers is (A11-343); any other step leaves the head unanswered.
 * @param given the run of the pull request, the pull request's address and the checks that fail where the run's files are not, the step the board takes for it, and the record it held at its head
 * @param given.entry the run of the pull request
 * @param given.url the pull request's address
 * @param given.outside the checks that fail where the run's files are not
 * @param given.step the step the board takes for the pull request
 * @param given.previous the record the board held for the pull request at its head, if any
 */
function finish({ entry, url, outside, step, previous }: FinishInput): PullAnswer {
  if (step.do === "rerun" || step.do === "name") {
    logAnswer(entry, step);
    return { lines: [], answer: step.record };
  }
  if (step.do !== "round") return UNANSWERED;
  const { own, infrastructure, record } = step;
  const others = outside.length > 0 ? [foreignLine(url, outside.map(({ name }) => name))] : [];
  const uncounted = own.every(({ name }) => isUncounted(entry, name, previous));
  return { lines: [...ownLines(url, own), ...infrastructure.map((check) => infrastructureLine(url, check)), overrunAt(previous, record.head) === undefined ? unrelatedAdvice(url) : NO_RERUN_ADVICE, ...others], answer: { ...record, ...(uncounted && { uncounted: true as const }) } };
}

/**
 * Whether a round that answers the red check `name` counts toward no cap (A11-343): the ticket's Decisions call it unrelated to the change (a line of them names it and says so), or the board reran it for a worker's "not mine" and it was red again, which the
 * record of this pull request keeps (`redAgain`) from head to head. The round is still asked: a worker may meet the check after all. It is the cap that does not count it, so the board's rounds are not used up on a failure that is no one's to fix here. PURE.
 * @param entry the run whose ticket's Decisions are read
 * @param name the red check the round answers
 * @param record the record the board holds for the pull request, if any
 */
function isUncounted(entry: Entry, name: string, record: CheckHead | undefined): boolean {
  if (record?.redAgain?.includes(name) === true) return true;
  const decisions = decisionsWithoutAutomatic(entry.ticket.description);
  return decisions !== null && decisions.split("\n").some((line) => isCallingUnrelated(line, name));
}

/**
 * The lines of the feedback that name one check the code failed, with the error lines of its log: at most {@link QUOTED_LINES} for all of them. PURE.
 * @param url the pull request's address
 * @param checks the checks the code failed, with their logs read
 */
function ownLines(url: string, checks: readonly ReadCheck[]): string[] {
  const share = Math.max(1, Math.floor(QUOTED_LINES / checks.length));
  return checks.flatMap((check) => {
    const quoted = check.lines.slice(-share);
    if (!check.readable) return `${check.name} failed on the head commit of ${url}; its log could not be read.`;
    if (quoted.length === 0) return `${check.name} failed on the head commit of ${url}; its log names no error.`;
    return [`${check.name} failed on the head commit of ${url}:`, ...quoted.map((line) => `  ${line}`)];
  });
}

/**
 * Makes the rerun a step names, and returns the step as the host took it ({@link takenRerun}), or what {@link checkStep} makes of the host's refusal. Any other step is returned as it is.
 * @param given the pool's context, the run of the pull request, the record the board holds for it at its head, if any, and the step the board takes for it
 * @param given.ctx the pool's context: the code host, the clock and the log
 * @param given.entry the run of the pull request
 * @param given.known the record the board holds for the pull request at its head, if any
 * @param given.step the step the board takes for the pull request
 * @param given.failedAt when the newest red check of the pull request finished, or null when the host does not say
 */
async function perform({ ctx: context, entry, known, step, failedAt }: PerformInput): Promise<CheckStep> {
  if (step.do !== "rerun") return step;
  const refused = await rerun(context, step.checks);
  if (refused === null) return takenRerun(step, context.now());
  const { head } = step.record;
  if (step.for === "code") log(`${entry.ticket.key}: ${checkNames(step.own)} failed on ${shortHead(head)} and could not be rerun (${refused}): a worker is asked`);
  return checkStep(known, { on: "refused", head, rerun: step, why: refused, failedAt, now: context.now() });
}

/**
 * Rerun the failed jobs of the runs behind `checks`. Returns why the code host refused, or null once they are rerun.
 * @param context the pool's context: the code host
 * @param checks the checks whose runs are rerun
 */
function rerun(context: PoolContext, checks: readonly ReadCheck[]): Promise<string | null> {
  return context.codeHost.rerunFailedChecks(checks.flatMap(({ detailsUrl }) => (detailsUrl === null ? [] : [detailsUrl])));
}

/**
 * THE RERUN AFTER A "NOT MINE" (A11-300). A round for the code's red checks ended with the head where it was, and the worker's reply on the pull request says the failure is not its change's: the red checks that are not red elsewhere
 * are read, and {@link checkStep} reruns them once, rather than leaving the pull request red and unreviewed. A head on which a check ran too long has had its one rerun, whatever the reply says (HEY-278).
 * @param watch the pool's context, the run, the open pull request with what the board read of it, the record the board holds for it at its head, and the checks that fail where the run's files are not
 */
async function answerUnrelatedReply(watch: HeadedWatch): Promise<PullAnswer> {
  const { ctx: context, entry, pull, head, known, foreign } = watch;
  const { url, read } = pull;
  if (overrunAt(known, head) !== undefined) return UNANSWERED;
  const mark = repliesMark(pull, known);
  if (!(await areRepliesSayingUnrelated(context, entry, { url, mark }))) return UNANSWERED;
  const reds = await foreign(entry, url);
  const checks = await readChecksNotOutside(context, checksToAnswer(read), reds);
  if (checks === null) return unreadReply(context, mark);
  const step = checkStep(known, { on: "unrelated-reply", head, checks, failedAt: read.failedAt, now: context.now() });
  return finish({ entry, url, outside: [], step: await perform({ ctx: context, entry, known, step, failedAt: read.failedAt }) });
}

/** What marks a round's replies as read: the pull request (`url`), its head (of `read`) and the failure the round answered, by its record `known`, so each round at a head has its own read (HEY-583). PURE. */
const repliesMark = ({ url, read }: OpenPull, known: CheckHead | undefined): string => `${url}@${read.head}${known?.answeredTo === undefined ? "" : `@${known.answeredTo}`}`;

/** Leaves the head unanswered with the reply at it not yet read, so the next watch reads both again. It takes the round's `mark` off `context`. */
function unreadReply(context: PoolContext, mark: string): PullAnswer {
  context.repliesRead.delete(mark);
  return UNANSWERED;
}

/**
 * Whether the worker's replies at the end of a round say the failure is not its change's (A11-300). A round's replies are read once: afresh, since a reply the worker posted just before it ended must not be missed for good (A11-365).
 * The replies that count are the board's own login's and, on a host that declares one, the workers' App's ({@link replyingAccounts}).
 * False when no reply says so, they could not be read, they were read already, or the round's start is unknown, without which there is no telling which replies are the round's.
 * @param context the pool's context: the code host, the board's own login and the replies read
 * @param entry the run of the pull request
 * @param round the round whose replies are read
 * @param round.url the pull request's address
 * @param round.mark what marks this round's replies as read
 */
async function areRepliesSayingUnrelated(context: PoolContext, entry: Entry, { url, mark }: RepliesRound): Promise<boolean> {
  if (typeof context.codeHost.readReplies !== "function") return false;
  const self = context.ownLogin.value;
  if (self === null || entry.startedAt === undefined || context.repliesRead.has(mark)) return false;
  context.codeHost.refreshPull?.(url);
  const replies = await context.codeHost.readReplies(url, { since: entry.startedAt, authors: await replyingAccounts(self) });
  if (replies === null) return false;
  context.repliesRead.add(mark);
  return replies.some(({ text }) => hasSaidUnrelated(text));
}

/**
 * The accounts a worker may reply as: the board's own (`self`), and the workers' App where the host's roles are separate Apps (HEY-256). A host with no role Apps declares none, so the board's own login is the whole answer.
 * @param self the board's own login
 */
export async function replyingAccounts(self: string): Promise<string[]> {
  const trust = await reviewTrustOrNull();
  const workers = trust?.workersAppLogin() ?? null;
  return workers === null ? [self] : [self, workers];
}

/**
 * The review-trust module, or null when it cannot be loaded. `review-trust.ts` is imported only here, not at the top: on a host with no readable
 * declaration, or one with no `primary`, it throws as it loads, which would stop such a board from starting.
 */
async function reviewTrustOrNull() {
  try {
    return await import("../../review/review-trust.ts");
  } catch {
    return null;
  }
}

/** Logs the note of `step`, the board's answer for the run `entry`: a rerun is the board's own work and no error, a name for a person keeps its words' level. */
function logAnswer(entry: Entry, step: LoggedStep): void {
  const said = `${entry.ticket.key}: ${step.record.note}`;
  log(step.do === "rerun" ? levelLine(said, "info") : said);
}

/**
 * Writes the flakes of a rerun that came out green (A11-300). False when the flake log cannot be written: the record is not marked passed, and the next watch writes it again (an unreadable log is mended by hand, never written over).
 * @param given the pool, the run, the pull request and the record-pass step whose flakes are written
 * @param given.ctx the pool's context, which holds the flake log and the clock
 * @param given.entry the run of the pull request
 * @param given.url the pull request's address
 * @param given.step the record-pass step whose flakes are written
 */
function wroteFlakes(given: FlakeWrite): boolean {
  const isRecorded = recordFlakes(given);
  if (isRecorded) log(levelLine(`${given.entry.ticket.key}: ${given.step.record.note}`, "info"));
  return isRecorded;
}

function recordFlakes({ ctx: context, entry, url, step }: FlakeWrite): boolean {
  const at = context.now();
  try {
    context.flakes.record(step.flakes.map((candidate): Flake => ({ ...candidate, head: step.record.head, pull: url, at })));
    return true;
  } catch (error) {
    log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(error)}`);
    return false;
  }
}
