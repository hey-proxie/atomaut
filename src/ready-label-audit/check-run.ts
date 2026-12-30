/** ONE check run for its outcome: a count of findings, a named credential gap, or a refusal. A check that throws is never a clean zero. */
import type { CredentialGapInput, FailedCheck, RefusalInput, RunCheckInput } from "../queue/ready-label-audit.types.ts";

/**
 * Runs one check. A check that throws could not ask its question, so it is a refusal and never a clean zero.
 * The one named credential gap (#546) goes to `notRun` instead, because a job red on a capability nobody can grant teaches everyone to ignore it. Every other throw stays a refusal.
 * @param given the check to run and the lists its failure joins
 * @param given.what the check's label, printed with its outcome
 * @param given.check the check to run
 * @param given.refused the list that unexplained failures join
 * @param given.notRun the list that the named credential gap joins
 */
export function runCheck({ what, check, refused, notRun = [] }: RunCheckInput): number {
  try {
    return check();
  } catch (error) {
    recordFailure({ what, message: (error as Error).message, refused, notRun });
    return 0;
  }
}

/**
 * Prints a failed check's error and files the check under `notRun` or `refused`.
 * @param given the failed check
 * @param given.what the check's label
 * @param given.message the error's message
 * @param given.refused the list that unexplained failures join
 * @param given.notRun the list that the named credential gap joins
 */
function recordFailure({ what, message, refused, notRun }: FailedCheck): void {
  if (isProjectsCredentialGap(message)) {
    noteCredentialGap({ what, message, notRun });
  } else {
    noteRefusal({ what, message, refused });
  }
}

/**
 * Prints the named credential gap, and files the check under `notRun`.
 * @param given the failed check
 * @param given.what the check's label
 * @param given.message the error's message
 * @param given.notRun the list that the named credential gap joins
 */
function noteCredentialGap({ what, message, notRun }: CredentialGapInput): void {
  process.stderr.write(`NOT RUN ${what}: ${message} -- a named credential is absent (#546); only a `
    + "human can widen it, so this is counted apart from a genuine refusal.\n");
  notRun.push(what);
}

/**
 * Prints an unexplained failure, and files the check under `refused`.
 * @param given the failed check
 * @param given.what the check's label
 * @param given.message the error's message
 * @param given.refused the list that unexplained failures join
 */
function noteRefusal({ what, message, refused }: RefusalInput): void {
  process.stderr.write(`COULD NOT AUDIT ${what}: ${message}\n`);
  refused.push(what);
}

/**
 * Whether a check's error is the one named credential gap: GitHub answers a missing project and a project this token cannot see with the same "could not resolve" wording, and the project exists, so a failure naming `ProjectV2` is that gap.
 * The match is case-insensitive, because GitHub spells the type name `ProjectV2` in one failure and the field path `user.projectV2` in another. It is not widened further, since a broader match would turn a real, unexplained refusal into a silent skip.
 * It is tested against a captured real message, never a written one.
 * @param message the error message to classify
 */
function isProjectsCredentialGap(message: string): boolean {
  return /projectv2/i.test(message);
}
