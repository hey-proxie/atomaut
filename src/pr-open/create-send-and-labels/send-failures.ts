/**
 * What a step of the send that throws says and exits with: nothing was sent, or the pull request landed and the step after it failed.
 */
import type { GitFactRead } from "../create-send-and-labels.types.ts";
import { EXIT_LANDED_THEN_FAILED, EXIT_NOTHING_SENT } from "../exit-codes.ts";
import { messageOf } from "../invocation-arguments.ts";
import type { Attempt, LandedFailureInput, LandedThenFailedInput, OnThrow, SendFailureDependencies, SendFailureLineInput } from "./send-failures.types.ts";

/** Runs `attempt`; when it throws, returns what `onThrow` makes of the error, and null when it did not throw. */
export function attemptOr(attempt: Attempt, onThrow: OnThrow): number | null {
  try {
    attempt();
    return null;
  } catch (error) {
    return onThrow(error);
  }
}

export function landedFailure({ mode, branch, head, step, message, err }: LandedFailureInput): number {
  err(`${landedThenFailedLine({ mode, branch, head, step, message })}\n`);
  return EXIT_LANDED_THEN_FAILED;
}

/**
 * Says why `gh` refused the send, a rate limit included, and that nothing was sent: the caller runs the same command again.
 * @param dependencies the refused send
 * @param dependencies.mode `create` or `edit`
 * @param dependencies.error what `gh` threw
 * @param dependencies.fact reads one git fact
 * @param dependencies.head reads the short commit the tree is at
 * @param dependencies.err prints the line
 */
export function sendFailure({ mode, error, fact, head, err }: SendFailureDependencies): number {
  err(`${sendFailureLine({ mode, branch: branchName(fact), head: head(), message: messageOf(error) })}\n`);
  return EXIT_NOTHING_SENT;
}

/**
 * The branch, or `detached at <sha>` when there is none. `git rev-parse --abbrev-ref HEAD` returns the
 * literal string `HEAD` on a detached checkout, so the line named a branch that does not exist and told
 * the reader to retry from it. **`gh pr create` fails on a detached HEAD by construction**, so the one
 * shape where this message is guaranteed to be read is the shape where that field was wrong.
 * @param fact reads one git fact, with its fallback when git fails
 */
export function branchName(fact: GitFactRead) {
  const name = fact(["rev-parse", "--abbrev-ref", "HEAD"], "(unknown)");
  return name === "HEAD" ? `detached at ${fact(["rev-parse", "--short", "HEAD"], "(unknown)")}` : name;
}

/**
 * #1479: THE WRITE LANDED AND THE STEP AFTER IT FAILED, said as a partial success. `gh pr create` had already
 * made the PR when the arm threw, and the throw escaped `main`, so Node exited 1: the code this script sets
 * when NOTHING was sent. A caller reading 1 retries the create against a PR that exists. So the line names
 * the branch whose PR exists and the one step to re-run, never the whole command.
 * @param dependencies the create's mode, the branch and head, the step that failed, and its message
 * @param dependencies.mode `create` or `edit`
 * @param dependencies.branch the branch the PR is for
 * @param dependencies.head the commit it was opened at
 * @param dependencies.step the `gh` arguments of the step that failed
 * @param dependencies.message the error's message
 */
function landedThenFailedLine({ mode, branch, head, step, message }: LandedThenFailedInput) {
  const command = `gh ${step.join(" ")}`;
  return `pr-open: \`gh pr ${mode}\` LANDED -- the PR for \`${branch}\` at \`${head}\` exists -- but the step after `
    + `it, \`${command}\`, FAILED. Do not re-run pr-open, which would send the ${mode} again; run only `
    + `\`${command}\` once the cause below is gone.\n  ${message.split("\n", 1)[0]}`;
}

/**
 * #1277: A FAILED `gh pr create` SAYS WHERE IT STOPPED, IN ONE LINE, LIKE EVERY OTHER REFUSAL HERE.
 *
 * Measured 2026-09-13 11:32Z, filing #1254 while the account's GraphQL budget was exhausted: the
 * acceptance ran and passed, `gh pr create` failed, and the failure arrived as a raw `execFileSync`
 * throw -- 29 lines, 9 of them stack frames, ending in a dump whose `stdout: null, stderr: null` reads
 * as "the command produced no output" when the output is four lines above it. The two useful lines were
 * there; they were buried in twenty-seven that were not, in a file whose three deliberate refusals are
 * each a single sentence naming the remedy.
 *
 * THE SPAWN'S OWN MESSAGE IS NOT SWALLOWED, and it is worth being exact about which message that is:
 * `execFileSync` throws with "Command failed: <argv>", naming WHICH command died. The CAUSE -- the
 * `GraphQL: API rate limit already exceeded` that tells an operator to wait rather than to edit -- is
 * `gh`'s own, written to stderr, which `stdio: "inherit"` has already put on screen one line above. So
 * the two together are the answer and neither alone is; dropping the argv would leave a run that spawns
 * more than one `gh` unable to say which failed.
 *
 * The branch and head are here because the retry needs them, and reconstructing which head the
 * acceptance passed against is the thing the stack does not say at all.
 * The where-clause is chosen whole, since filling a template would print a detached HEAD's sha twice.
 * @param dependencies the create's mode, branch, head, and the message of the error
 * @param dependencies.mode `create` or `edit`
 * @param dependencies.branch the branch the create was made from, or `detached at` a commit
 * @param dependencies.head the commit it was opened at
 * @param dependencies.message the error's message
 */
export function sendFailureLine({ mode, branch, head, message }: SendFailureLineInput) {
  const where = branch.startsWith("detached at ") ? `Detached at \`${head}\``
    : `Branch \`${branch}\` at \`${head}\``;
  return `pr-open: the body passed and the acceptance ran, but \`gh pr ${mode}\` FAILED -- nothing was `
    + `created. ${where}; retry the same command unchanged once the cause below is gone.`
    + `\n  ${message.split("\n", 1)[0]}`;
}
