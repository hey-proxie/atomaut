// @ts-check
/** Makes the step the board takes for red checks and turns it into the answer: a rerun, a name for a person, or a round with its lines. */
import { levelLine } from "../../../lib/text/level-line.ts";
import { decisionsWithoutAutomatic } from "../../auto-answers/entry.ts";
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import { overrunAt } from "../../overrun/overrun-step.ts";
import { NO_RERUN_ADVICE } from "../../overrun/overrun-words.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { isCallingUnrelated } from "../../pr-state-machine/failure-words.ts";
import { checkStep, takenRerun } from "../../pr-state-machine/red-check-transitions.ts";
import type { CheckStep, ReadCheck } from "../../pr-state-machine/red-check-transitions.types.ts";
import { checkNames, shortHead } from "../../pr-state-machine/red-check-transitions/head-records.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { QUOTED_LINES } from "../check-log-reading.ts";
import type { PullAnswer } from "../pool-checks.types.ts";
import type { FinishInput, LoggedStep, PerformInput } from "./step-answer.types.ts";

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

export const UNANSWERED: PullAnswer = { lines: [], answer: null };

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
export function finish({ entry, url, outside, step, previous }: FinishInput): PullAnswer {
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
export async function perform({ ctx: context, entry, known, step, failedAt }: PerformInput): Promise<CheckStep> {
  if (step.do !== "rerun") return step;
  const refused = await rerun(context, step.checks);
  if (refused === null) return takenRerun(step, context.now());
  const { head } = step.record;
  if (step.for === "code") log(`${entry.ticket.key}: ${checkNames(step.own)} failed on ${shortHead(head)} and could not be rerun (${refused}): a worker is asked`);
  return checkStep(known, { on: "refused", head, rerun: step, why: refused, failedAt, now: context.now() });
}

/**
 * Rerun what failed of the runs behind `checks` (`rerunFailedChecks`). Returns why the code host refused, or null once they are rerun.
 * @param context the pool's context: the code host
 * @param checks the checks whose runs are rerun
 */
export function rerun(context: PoolContext, checks: readonly ReadCheck[]): Promise<string | null> {
  return context.codeHost.rerunFailedChecks(checks.flatMap(({ detailsUrl }) => (detailsUrl === null ? [] : [detailsUrl])));
}

/** Logs the note of `step`, the board's answer for the run `entry`: a rerun is the board's own work and no error, a name for a person keeps its words' level. */
function logAnswer(entry: Entry, step: LoggedStep): void {
  const said = `${entry.ticket.key}: ${step.record.note}`;
  log(step.do === "rerun" ? levelLine(said, "info") : said);
}
