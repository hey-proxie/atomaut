// @ts-check
/**
 * The failed check on a pull request no ticket holds (HEY-635): the board reruns its failed jobs once for the head, and a head that is still red, or cannot be rerun, is a person's.
 *
 * a11ign/atomaut#3256 sat red for 3.5 hours: a ticket's pull request has its failed jobs rerun and its worker asked (HEY-583), and this one had neither. No worker round and no ticket: its author may be pushing to the branch.
 *
 * ONE RERUN FOR EACH HEAD, KEPT BEFORE IT IS ASKED FOR (`rerun-tries.ts`), so no restart and no sweep that fails makes a second. A SECOND FAILURE IS ONE THAT FINISHED AFTER THE ONE THE RERUN ANSWERED, by the code host's own times: until
 * then the check reads as it did, and the rerun is under way while the host says a run is going. The rerun is `rerunFailed`, which cancels no run that is still going. The dependency bot's pull requests are not rerun here: the dependency
 * sweep reruns a red group itself.
 */
import { DEPENDENCY_BOT_LOGIN } from "../../pulls/pr-state/dependency-bot-login.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { holdLabelsOf } from "../pool-reviewers/pool-approval-coverage/refusal-check.ts";
import { rerunFailed } from "../pull-routes/rerun-failed.ts";
import type { RedRerun } from "./index.types.ts";
import type { ReadRedCase, RecordRerun, RedCase, RedInput, RedVerdict } from "./red-gate.types.ts";
import { NO_TRIES } from "./rerun-tries.ts";

/** How old a failure with no rerun is when it is a person's: under the 10 minutes the board owes an answer in, with a sweep every 2. */
export const RED_LISTED_AFTER_MS = 8 * 60_000;

/** The address of a job of a workflow run, which is what can be rerun: a commit status and another service's page name none. */
const JOB_ADDRESS = /\/actions\/runs\/\d+\/job\/\d+/;

/** Nothing to list: the check is not red, or the board's rerun is under way. */
const QUIET: RedVerdict = { why: null };
/** Not known whether the rerun is under way: the sweep keeps what it last listed. */
const UNREAD: RedVerdict = { why: null, isUnread: true };

/**
 * What the board does about the failed checks of the pull request `input` on the board `context`, and what of them is listed: undefined when the pull request is not in scope (a `hold:` label), so it is listed as before. A draft, an
 * outside author's, a followed one and one a ticket holds never reach this.
 */
export async function answerRedGate(context: PoolContext, input: RedInput): Promise<RedVerdict | undefined> {
  if (holdLabelsOf(input.state).length > 0) return undefined;
  const { state, feedback } = input;
  if (feedback.state !== "open" || feedback.head !== state.head || feedback.failing.length === 0) return QUIET;
  return verdictOf(context, redCaseOf(input));
}

/** The failed checks of `input`: the jobs that can be rerun, and the names of those with none. PURE. */
function redCaseOf(input: RedInput): RedCase {
  const { failing, failures } = input.feedback;
  const jobsOf = (check: string): string[] => failures.flatMap(({ name, detailsUrl }) => (name === check && detailsUrl !== null && JOB_ADDRESS.test(detailsUrl) ? [detailsUrl] : []));
  return { ...input, addresses: [...new Set(failing.flatMap(jobsOf))], jobless: failing.filter((check) => jobsOf(check).length === 0) };
}

/** What the board `context` does about `red`, and why it is listed. */
async function verdictOf(context: PoolContext, red: RedCase): Promise<RedVerdict> {
  if (DEPENDENCY_BOT_LOGIN.test(red.state.view.author?.login ?? "")) return onceOld(context, red, "the dependency sweep owns its reruns");
  const { tries } = red;
  if (tries === "unread") return { why: "the board cannot read its record of reruns, so it reruns nothing" };
  const made = tries?.red === undefined ? await firstRerun(context, { ...red, tries }) : await afterRerun(context, red, tries.red);
  if (red.jobless.length === 0) return made;
  return { why: `${red.jobless.join(", ")} has no job the board can rerun` };
}

/** Listed with `why` once the failure of the case's `feedback` is {@link RED_LISTED_AFTER_MS} old by the clock of `context`, or has no time the host knows. */
function onceOld(context: PoolContext, { feedback }: RedCase, why: string): RedVerdict {
  const { failedAt } = feedback;
  return failedAt === null || context.now() - failedAt >= RED_LISTED_AFTER_MS ? { why } : QUIET;
}

/** The one rerun `context` makes of the head of `red`, unless none of its checks has a job or a run of theirs is still going, which is asked again at the next sweep. */
async function firstRerun(context: PoolContext, red: ReadRedCase): Promise<RedVerdict> {
  const { addresses, feedback, url, state } = red;
  if (addresses.length === 0) return QUIET;
  const record = recordOf(context, red);
  const made = await rerunFailed(context.codeHost, { head: state.head, addresses }, () => record());
  if (made.kind === "going") return onceOld(context, red, made.why(pullLabel(url)));
  if (made.kind === "refused") return refusal(red, record, made.why);
  say(red, `reran the failed jobs: ${feedback.failing.join(", ")}`);
  return QUIET;
}

/** How the rerun of `red` asked for at this time of `context` is written down, with why the host refused it when it did: it answers true, as `rerunFailed`'s claim does. */
function recordOf(context: PoolContext, red: ReadRedCase): RecordRerun {
  const { feedback, state, tries, keep } = red;
  const asked: RedRerun = { at: context.now(), failedAt: feedback.failedAt ?? 0 };
  return (refused) => {
    keep({ ...NO_TRIES, ...tries, head: state.head, red: { ...asked, ...(refused !== undefined && { refused }) } });
    return true;
  };
}

/** Writes down and says that the host refused the rerun of `red` with `why`, through `write`, and lists it. */
function refusal(red: RedCase, write: RecordRerun, why: string): RedVerdict {
  write(why);
  say(red, `the code host would not rerun ${red.feedback.failing.join(", ")}: ${why}`);
  return refusedVerdict(why);
}

const refusedVerdict = (why: string): RedVerdict => ({ why: `the code host would not rerun the failed jobs: ${why}` });

/** How `red` stands on `context` after the board's rerun `made` of its head. */
async function afterRerun(context: PoolContext, red: RedCase, made: RedRerun): Promise<RedVerdict> {
  if (made.refused !== undefined) return refusedVerdict(made.refused);
  const { failedAt } = red.feedback;
  if (failedAt !== null && failedAt > made.failedAt) return { why: "a check failed after the board reran the failed jobs" };
  if (context.now() - made.at < RED_LISTED_AFTER_MS) return QUIET;
  const going = await readGoing(context, red);
  if (going === "unread") return UNREAD;
  return going === "going" ? QUIET : { why: "the board asked for a rerun, and the check has not run again" };
}

/** Whether the code host of `context` says a run behind the jobs at `addresses` is still going at the head of `state`: `unread` when it cannot say or the read fails, and `none` when the host has no such read. */
async function readGoing(context: PoolContext, { addresses, state }: RedCase): Promise<"going" | "none" | "unread"> {
  const { codeHost } = context;
  try {
    const answer = codeHost.runsInProgress === undefined ? false : await codeHost.runsInProgress(addresses, state.head);
    return goingOf(answer);
  } catch {
    return "unread";
  }
}

/** What the host's `answer` about the runs says: null is a read that failed. PURE. */
function goingOf(answer: boolean | null): "going" | "none" | "unread" {
  if (answer === null) return "unread";
  return answer ? "going" : "none";
}

/** Says `what` the board did about the pull request at `url`, in its log, with the head of `state`. */
function say({ url, state }: RedCase, what: string): void {
  log(`ticketless: ${pullLabel(url)} at ${state.head.slice(0, 7)}: ${what}`);
}
