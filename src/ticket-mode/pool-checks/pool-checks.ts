// @ts-check
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { readBodyRed } from "../body-checks/read.ts";
import { answerOverrun } from "../overrun/answer-overrun.ts";
import type { WatchedPull } from "../overrun/answer-overrun.types.ts";
import { carryOverrun } from "../overrun/overrun-step.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { AnswerChecksGiven, CheckAnswer, PassAnswers, PullAnswer, PullAnswerInput, RedsWatch } from "./pool-checks.types.ts";
import { wroteFlakes } from "./pool-checks/flake-write.ts";
import { isKept, keptRecord, withCarried } from "./pool-checks/head-records.ts";
import { answerRedLogs } from "./pool-checks/red-logs.ts";
import { UNANSWERED } from "./pool-checks/step-answer.ts";
import { answerUnrelatedReply } from "./pool-checks/unrelated-reply.ts";
import { unreadAnswer, watchStep } from "./pool-checks/watch-look.ts";
import { NO_FOREIGN_REDS } from "./pool-foreign-checks.ts";
import type { ForeignReds } from "./pool-foreign-checks.types.ts";
export type { ReadCheck } from "../pr-state-machine/red-check-transitions.types.ts";
export { infrastructureCause, QUOTED_LINES, readCheck, registryCause } from "./check-log-reading.ts";
export { askUpdate } from "./held-pull-update.ts";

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
 * What the board does about the red checks of one open pull request at its head, once for each head (A11-154), as `checkStep` decides from the record it holds and what it reads: `heads` for the pull request with the answer added,
 * and the lines a round answers, if any. A pass on the rerun of the code's checks is recorded as a flake. A round that ended with the head where it was and the checks still red is answered by a rerun when the worker's reply says the
 * failure is not its change's ({@link answerUnrelatedReply}). Otherwise the logs are read: checks the code failed are rerun once (A11-300) and briefed only if red again; checks that failed for an infrastructure reason are rerun once and
 * named for a person if red again. A check that is red where the run's files are not (`foreign`, A11-179) starts no round and is not rerun, and it is looked at again on every watch, which is why it is the one record that does not end the
 * answer for its head. A pull request held as red on main whose checks main now passes is brought up to date with main instead (`updateHeld`), and so is one whose fix ticket, which the board filed, merged (`updateOnFix`, A11-428).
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
