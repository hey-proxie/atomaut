/** The `--dry-run`/`--close` sweep over the open pull requests: read them all, decide, report, and close only when asked. */
import { rows } from "../../plugins/rows.ts";
import type { CloseCall, CloseCheckoutCall, ClosingRun, DecidedPR, DecisionReport, DecisionSet, ExitCodedError, GhDependencies, OpenPRDecisionInput, PullRequestsSweepOptions, SweepFailure } from "../stranded-branches.types.ts";
import { codeHostRun } from "./code-host-run.ts";
import { EXIT } from "./exit-codes.ts";
import { decideForPR, prForDecision, staleClosureComment } from "./sweep-decision.ts";

/**
 * The OPEN-PR listing's cap, and a refusal boundary rather than a page size. `gh pr list` returns newest-first and exits 0 whether it is every PR or only the first of more, so arriving at the cap is CANNOT-ASK, never a setting to raise.
 */
export const PR_LIST_LIMIT = 400;

/**
 * Closing a PR is the most destructive action here, so `--close` is typed, never a default a scheduled job runs. Without it this names what it would close and changes nothing. The count is printed even at zero, so a quiet exit cannot be mistaken for a sweep that examined nothing. Closing never deletes the PR's branch: keeping it is the safety property.
 * @param options the sweep's settings, all optional
 * @param options.now the moment the PR ages are measured from
 * @param options.maxAgeHours the age in hours past which an open PR is closed
 * @param options.close true to close the PRs decided on, false to only report them
 * @param options.gh the code host's runner; the real one when absent
 */
export function sweepPullRequests({ now = new Date(), maxAgeHours = 4, close = false, gh }: PullRequestsSweepOptions = {}) {
  const run = gh ?? codeHostRun();
  const { decided, closing } = decideOpenPRs({ run, now, maxAgeHours });
  reportDecisions({ decided, closing, maxAgeHours, close });
  if (!close || closing.length === 0) return closing;
  closeDecided({ closing, run });
  return closing;
}

function decideOpenPRs({ run, now, maxAgeHours }: OpenPRDecisionInput): DecisionSet {
  const prs = fetchOpenPRs({ gh: run }).map((pr) => prForDecision(pr, now));
  const decided = prs.map((pr) => ({ pr, decision: decideForPR(pr, { maxAgeHours }) }));
  return { decided, closing: decided.filter((d) => d.decision.action === "close") };
}

function reportDecisions({ decided, closing, maxAgeHours, close }: DecisionReport): void {
  process.stdout.write(`lifetime sweep: ${decided.length} open PR(s) examined against a ${maxAgeHours}h line; `
    + `${closing.length} past it.\n`);
  for (const { pr, decision } of decided) {
    const verb = decision.action === "close" ? (close ? "CLOSING" : "WOULD CLOSE") : "keeping";
    process.stdout.write(`  ${verb.padEnd(11)} #${pr.number}  ${decision.why}\n`);
  }
}

function closeDecided({ closing, run }: ClosingRun): void {
  const closed: number[] = [];
  for (const { pr, decision } of closing) closeOne({ pr, decision, run, closed });
}

function closeOne({ pr, decision, run, closed }: DecidedPR & CloseCall): void {
  commentOnPR({ pr, decision, run, closed });
  closeCheckoutPR({ number: pr.number, run, closed });
  closed.push(pr.number);
  process.stdout.write(`  closed #${pr.number}, branch ${pr.headRefName} KEPT\n`);
}

function commentOnPR({ pr, decision, run, closed }: DecidedPR & CloseCall): void {
  try {
    rows().commentOnCheckoutPull({ number: pr.number, body: staleClosureComment(pr, decision.why), run });
  } catch (error) {
    throw sweepFailure({ closed, number: pr.number, commented: false, error });
  }
}

function closeCheckoutPR({ number, run, closed }: CloseCheckoutCall): void {
  try {
    rows().closeCheckoutPull({ number, run });
  } catch (error) {
    throw sweepFailure({ closed, number, commented: true, error });
  }
}

/**
 * A failure names what had already landed, since a PR commented on or closed before it must not read as nothing done. A PR left commented but open needs only its close, because re-running `--close` would comment on it a second time.
 * @param options the write that failed
 * @param options.closed the numbers of the PRs already closed
 * @param options.number the PR whose write failed
 * @param options.commented true when its closure comment had already landed
 * @param options.error the thrown value
 */
function sweepFailure({ closed, number, commented, error }: SweepFailure): ExitCodedError {
  const cause = Error.isError(error) ? error.message.split("\n", 1)[0] : String(error);
  if (!commented && closed.length === 0) return failedBeforeAnyWrite(number, cause, error);
  const done = closed.length > 0 ? closed.map((n) => `#${n}`).join(", ") : "none";
  const remedy = commented ? commentedRemedy(number) : uncommentedRemedy(number);
  return Object.assign(new Error(`LANDED, THEN FAILED: \`gh pr ${commented ? "close" : "comment"} ${number}\` failed `
    + `during --close. Closed with a comment, branch kept: ${done}. ${remedy}\n  ${cause}`, { cause: error }),
  { exitCode: EXIT.LANDED_THEN_FAILED });
}

function failedBeforeAnyWrite(number: number, cause: string, error: unknown): ExitCodedError {
  return Object.assign(new Error(`COULD NOT SWEEP: \`gh pr comment ${number}\` failed before any PR was `
    + `commented on or closed -- nothing was changed.\n  ${cause}`, { cause: error }), { exitCode: EXIT.CANNOT_ASK });
}

function commentedRemedy(number: number): string {
  return `#${number} has its closure comment but is still OPEN. Run only \`gh pr close ${number}\` once the cause `
    + `below is gone -- re-running --close would post a second comment on #${number}.`;
}

function uncommentedRemedy(number: number): string {
  return `Nothing was written to #${number}. Re-running --close once the cause below is gone is safe: the PRs `
    + "already closed are no longer open.";
}

/**
 * Open PRs with the four fields the decision needs, in one call. `statusCheckRollup` is not used for `checksGreen`: it unions superseded check runs, so a PR whose latest run passed reads as failing. The mergeable state is asked for instead, which is what the merge train acts on. Reaching the cap refuses, since the sweep would otherwise act on a truncated, newest-first slice.
 * @param options the sweep's options
 * @param options.gh the code host's runner; the real one when absent
 */
export function fetchOpenPRs({ gh }: GhDependencies = {}) {
  const parsed = rows().openPullsForSweep({ limit: PR_LIST_LIMIT, run: gh ?? codeHostRun() });
  if (parsed.length === PR_LIST_LIMIT) {
    throw new Error(`stranded-branches: gh returned exactly ${PR_LIST_LIMIT} OPEN PRs, the configured `
      + "--limit -- cannot tell whether that is every open PR or a truncated, newest-first slice. "
      + "Refusing to sweep a population that may be missing its oldest members, which are exactly the "
      + "ones a lifetime sweep acts on.");
  }
  return parsed;
}
