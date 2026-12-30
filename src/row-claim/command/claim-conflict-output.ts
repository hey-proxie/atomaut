/**
 * The conflict command's decline output and the release flags a decline reads, beside the conflict run that prints them.
 */
import { ANSWER_PREFIX, BLOCKED_LABEL } from "../../project/project-vocabulary.ts";
import { READY_LABEL } from "../../queue/ready-label-audit.ts";
import { checkLogPath, latestCheckFor, recordConflict } from "../claim-refusal-and-check-logs.ts";
import { usage } from "./claim-cli-usage.ts";
import type { DeclinedRow, DeclineOutcomeInput, Finding, ReleaseFlags, ReleaseFlagsRefusal } from "./claim-conflict-output.types.ts";

/**
 * A worker recording that reality differed from `check`'s last-recorded verdict for this issue, CLOSED when it read startable, already built, a held region that turned out to matter, or the inverse. Nothing can look the real outcome up automatically, so the worker who found it is the reconciliation.
 * @param issueNumber the row
 * @param rest the arguments after the command
 * @param key the tracker the row is in, the first one when empty
 */
export function runConflict(issueNumber: number, rest: string[], key: string = "") {
  const foundFlag = rest.find((a) => a.startsWith("--found="));
  const found = foundFlag?.slice("--found=".length);
  if (!found) {
    refuseWithoutFinding();
    return;
  }
  recordFinding({ issueNumber, key, found });
}

function refuseWithoutFinding() {
  process.stderr.write(`row-claim conflict: --found=<what you found instead> is required\n${usage()}`);
  process.exitCode = 2;
}

function recordFinding(finding: Finding) {
  try {
    logConflict(finding);
    process.exitCode = 0;
  } catch (error) {
    process.stderr.write(`COULD NOT RECORD: ${(error as Error).message}\n`);
    process.exitCode = 2;
  }
}

function logConflict({ issueNumber, key, found }: Finding) {
  const recordedVerdict = latestCheckFor(checkLogPath(), issueNumber, key);
  recordConflict(checkLogPath(), { issueNumber, ...(key !== "" && { tracker: key }), recordedVerdict, found });
  const against = recordedVerdict
    ? `against the check recorded at ${recordedVerdict.at}`
    : "-- no prior `check` was ever recorded for this issue, so there is nothing to pair it against, "
      + "and that absence is itself recorded";
  process.stdout.write(`RECORDED -- ${key}#${issueNumber} conflict logged ${against}\n`);
}

/**
 * What came back from a decline, not just that something did: restored (pickable again), blocked (a finding, not to be picked again yet), closed (done, so "restored to ready" would be false), or neither (it was never `ready`, so unclaimed is all it implies).
 * @param given the decline's result and its inputs
 * @param given.result the decline's result
 * @param given.name the row's name in the report
 * @param given.answer the session that owes an answer, when there is one
 */
export function declineOutcome({ result, name, answer }: DeclineOutcomeInput): void {
  const outcome = outcomeOf(result, answer);
  if (result.statusMoved) { process.stdout.write(`DECLINED -- ${name} is unclaimed again ${outcome}\n`); process.exitCode = 0; }
  else if (result.notOnBoard) { process.stdout.write(`DECLINED -- ${name} is unclaimed again ${outcome} (not on the Project board -- Status view not applicable)\n`); process.exitCode = 0; }
  else { process.stdout.write(`DECLINED -- ${name} is unclaimed again ${outcome}, BUT the Project Status could not be moved to match: ${result.statusReason}\n`); process.exitCode = 3; }
}

function outcomeOf(result: DeclinedRow, answer: string | undefined): string {
  if (result.closed) return `; the row is CLOSED, so it is NOT returned to \`${READY_LABEL}\``;
  if (answer) return `and labelled \`${ANSWER_PREFIX}${answer}\` (NOT returned to \`${READY_LABEL}\`)`;
  if (result.blocked) return `and marked \`${BLOCKED_LABEL}\``;
  if (result.restoredReady) return `and restored to \`${READY_LABEL}\``;
  return `(was not \`${READY_LABEL}\` before the claim -- not restored)`;
}

/**
 * `--keep-worktree` leaves the recorded tree in place. `--answer=<session>` releases to that session's `answer:` label. `--predecessor-gone` is a separate, explicit assertion, never implied by `--keep-worktree` alone, that the session named by `--session=` is independently confirmed gone.
 * @param rest the arguments after the command
 * @returns the flags, or a refusal when they are malformed
 */
export function releaseFlags(rest: string[]): ReleaseFlags | ReleaseFlagsRefusal {
  const answer = rest.find((a) => a.startsWith("--answer="))?.slice("--answer=".length);
  if (!answer && rest.some((a) => a.startsWith("--answer="))) return { refusal: "--answer=<session> needs a session, not an empty string" };
  return { keepWorktree: rest.includes("--keep-worktree"), predecessorGone: rest.includes("--predecessor-gone"), answer };
}
