// @ts-check
/**
 * What a failing check's job log says: the cause of a failure that is the infrastructure's or the package registry's, and the reading of one failing
 * check, with its error lines and refusals.
 */
import { CI_CLASS, errorLinesOfLog, isRateLimitOrLostRunner, LOG_TIMESTAMP, READS_OUTSIDE, withoutColour } from "../../ci/ci-log-lines.ts";
import { rerunOn5xx } from "../../ci/ci-rerun-on-5xx.ts";
import type { FailingCheck } from "../../plugins/contracts/code-host.ts";
import { isPassedLine, jobFailureOf } from "../check-failures/job-failure.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { ReadCheck } from "../pr-state-machine/red-check-transitions.types.ts";
import { readAnswered, readMissed, readsOf } from "../repeated-reads/board-reads.ts";
import type { CheckFromLogInput, CheckLogRead, LogReader } from "./check-log-reading.types.ts";

/** The most error lines a round's brief quotes from the logs of all the checks that failed at a head, and the most characters of each: a brief names the failure, it is not the log. */
export const QUOTED_LINES = 40;
const LINE_CHARS = 160;

/** How many of a log's last error lines are read for the cause of a failure: it is at the log's end, and an early line that mentions a rate limit or a refused connection is the code's own output. */
const CAUSE_WINDOW = 5;

/**
 * A job log without the colour codes and the runner's timestamps. PURE.
 * @param log the job's log, as the runner printed it
 */
const plainLog = (log: string): string => withoutColour(log).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "")).join("\n");

/** How many of a log's last lines are read for a registry error: npm prints its `code`, a few explanatory lines and the path of its debug log, in that order, at the end. */
const REGISTRY_WINDOW = 10;

/** An install that fails on the registry's side, by the lines npm and pnpm print: a version the registry does not list (yet), or a server error. */
const REGISTRY_ERROR = /^(?:npm error\s+(?:code\s+)?(?:ETARGET|notarget|E5\d\d|5\d\d\s)|\s*ERR_PNPM_(?:NO_MATCHING_VERSION|FETCH_5\d\d))/i;

/**
 * Why a failing job's log shows the package registry and not the code failing, or null: the install asked for a version the registry does not list (`ETARGET`, a version published minutes ago that
 * the runner's mirror has not seen yet) or the registry answered with a server error. Read from the log's last lines ({@link REGISTRY_WINDOW}), as {@link infrastructureCause} reads the end of a log, and not
 * from its error lines, which leave out pnpm's. PURE.
 * @param log the job's log, as the runner printed it
 */
export function registryCause(log: string): string | null {
  const tail = plainLog(log).split("\n").map((line) => line.trim()).filter((line) => line !== "").slice(-REGISTRY_WINDOW);
  return tail.some((line) => REGISTRY_ERROR.test(line)) ? "the package registry did not serve a version the install asked for" : null;
}

/**
 * {@link readCheck} for a caller that can ask again: null while GitHub gives no answer for the log and has not for long enough to be an error (HEY-448), so the caller leaves the head unanswered and the next watch reads it. Once it has
 * failed that long, the check is answered without its log.
 * @param context the pool's context
 * @param check the failing check
 */
export async function readCheckWhenAnswered(context: PoolContext, check: FailingCheck): Promise<ReadCheck | null> {
  const key = `job-log ${check.detailsUrl}`;
  let isUnanswered = false;
  const onNoAnswer = (why: string): void => {
    isUnanswered = true;
    readMissed(context, { key, service: "github", words: `the log of ${check.name} on ${check.detailsUrl} could not be read (${why}), so its red check is not answered yet`, undone: "red checks are not answered, since their logs are not read" });
  };
  const read = await readLogOf({ ctx: context, check, causeOf: infrastructureCause, onNoAnswer });
  if (isUnanswered) return readsOf(context).hasFailedLong(key) ? read : null;
  readAnswered(context, key);
  return read;
}

/**
 * One failing check, with its job's log read. A check with no Actions job, or whose log cannot be read, is `readable: false` and is the code's to answer. `causeOf` says why a log shows the infrastructure
 * and not the code ({@link infrastructureCause} unless the caller knows more).
 * @param context the pool's context: the code host, the clock and the log
 * @param check the failing check, as the pull request's checks read it
 * @param causeOf says why a log shows the infrastructure, or null
 */
export async function readCheck(context: PoolContext, check: FailingCheck, causeOf: LogReader = infrastructureCause): Promise<ReadCheck> {
  return readLogOf({ ctx: context, check, causeOf });
}

async function readLogOf({ ctx: context, check, causeOf, onNoAnswer }: CheckLogRead): Promise<ReadCheck> {
  const unread = { name: check.name, lines: [], refusals: [], infrastructure: null, readable: false, detailsUrl: check.detailsUrl } as const;
  if (check.detailsUrl === null) return unread;
  return checkFromLog({ ctx: context, check, detailsUrl: check.detailsUrl, causeOf, unread, onNoAnswer });
}

async function checkFromLog({ ctx: context, check, detailsUrl, causeOf, unread, onNoAnswer }: CheckFromLogInput): Promise<ReadCheck> {
  try {
    const text = await context.codeHost.readCheckLog(detailsUrl, onNoAnswer === undefined ? undefined : { onNoAnswer });
    return text === null ? unread : readableCheck(text, causeOf, unread);
  } catch (error) {
    log(`the log of ${check.name} on ${detailsUrl} could not be read: ${messageOf(error)}`);
    return unread;
  }
}

function readableCheck(text: string, causeOf: LogReader, unread: ReadCheck): ReadCheck {
  const failure = jobFailureOf(text);
  return { ...unread, lines: errorLinesOfLog(text).filter((line) => !isPassedLine(line)).slice(-QUOTED_LINES).map((line) => line.slice(0, LINE_CHARS)), refusals: refusalLinesOfLog(text), infrastructure: causeOf(text), readable: true, ...(failure !== null && { failure }) };
}

/**
 * The lines of a job log that say the check refused (A11-179), without the colour codes and the runner's timestamps, the last {@link QUOTED_LINES}. PURE.
 * @param log the job's log, as the runner printed it
 */
function refusalLinesOfLog(log: string): string[] {
  return withoutColour(log).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trim()).filter((line) => /refus/i.test(line)).slice(-QUOTED_LINES);
}

/**
 * Why a failing check's log shows the infrastructure and not the code failing, or null: a lost runner or a rate limit, a GitHub server error, or a network error. The log is read
 * without the colour codes and the runner's timestamps, which the failing-assertion rule of the rate-limit read anchors its lines without. PURE.
 * The cause is read from the log's end, since a build whose log mentions a rate limit or a refused connection earlier is failing on the code.
 * @param log the job's log, as the runner printed it
 */
export function infrastructureCause(log: string): string | null {
  const plain = plainLog(log);
  const tail = errorLinesOfLog(plain).slice(-CAUSE_WINDOW);
  if (isRateLimitOrLostRunner(tail.join("\n"), CI_CLASS)) return "a runner was lost or a rate limit was hit";
  if (rerunOn5xx({ log: plain, conclusion: "failure", rerunsOnThisHead: false }).action === "rerun") return "GitHub answered with a server error";
  if (tail.some((line) => READS_OUTSIDE.test(line))) return "a network error";
  return null;
}
