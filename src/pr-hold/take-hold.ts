/**
 * Takes a hold: the labels first, then the disarm under it, and the mark that lets a release re-arm.
 */

import { REARM_LABEL } from "../pulls/pr-state/pr-hold-state.ts";
import { disarmAutoMerge, writeRawLabel } from "./auto-merge-steps.ts";
import { EXIT } from "./command-line.ts";
import { holdDecision } from "./hold-decision.ts";
import { displaceThenTake, holdLanded, isUntilMarkerPosted } from "./hold-writes.ts";
import { aimedFlags, mention, prLabels, readAutoMerge } from "./host-reads.ts";
import type { HeldPr } from "./host-reads.types.ts";
import type { AnnounceHeld, Take } from "./take-hold.types.ts";

/**
 * Take the hold, displacing anyone else who has it — and then PROVE the PR says so.
 *
 * DISPLACE FIRST, THEN TAKE, so a half-failed write leaves the PR UNHELD rather than doubly held. Unheld
 * is visible and recoverable; two holders is the state that had `merge-guard` refusing the very session
 * that had just been told it succeeded.
 * Read before the disarm, since afterwards armed and unarmed look the same; that read decides what the release puts back, not whether to disarm.
 *
 * @param take the hold's inputs
 * @param take.pr the pull request to hold
 * @param take.session the session taking the hold
 * @param take.holders the sessions that already hold it
 * @param take.steal whether `--steal` was passed
 * @param take.until what the hold waits for (#2996), `null` for no stated reason
 * @returns the exit code
 */
export function takeHold(take: Take): number {
  const { pr, session, holders, steal } = take;
  const decision = holdDecision({ holders, session, steal });
  process.stdout.write(`${mention(pr)}: ${decision.message}\n`);
  if (!decision.act) return decision.code;
  return writeHold(take, decision.displaces) ?? disarmUnderHold(take, decision.displaces);
}

/**
 * The labels and the reason's marker, each proved to have landed.
 *
 * @param take the hold's inputs
 * @param take.pr the pull request to hold
 * @param take.session the session taking the hold
 * @param take.until what the hold waits for, or `null`
 * @param displaces the sessions whose holds are removed first
 * @returns the exit code of the write that failed, or `null` when the hold is on the PR
 */
function writeHold({ pr, session, until }: Take, displaces: string[]): number | null {
  const partial = displaceThenTake(pr, session, displaces);
  if (partial !== null) return refuseHold(partial, EXIT.DISPLACED_NOT_HELD);
  const landed = holdLanded(pr, session);
  if (landed !== null) return refuseHold(landed, EXIT.CANNOT_ASK);
  if (isUntilMarkerPosted(pr, session, until)) return null;
  return refuseHold(`${mention(pr)}: HELD, but the hold's reason did not land as a comment, so the gate reads it as a hold with NO reason. `
    + "Post a `Waiting-for:` line on the PR by hand, or release and take it again.\n", EXIT.CANNOT_ASK);
}

function refuseHold(message: string, code: number): number {
  process.stderr.write(message);
  return code;
}

/**
 * Disarms the PR under a hold that is already written, and marks it so the release re-arms it.
 *
 * @param take the hold's inputs
 * @param take.pr the held pull request
 * @param take.session the session that holds it
 * @param displaces the sessions whose holds were removed
 * @returns the exit code
 */
function disarmUnderHold({ pr, session }: Take, displaces: string[]): number {
  const wasArmed = (readAutoMerge(pr)?.autoMergeRequest ?? null) !== null;
  const disarm = disarmAutoMerge(pr);
  if (wasArmed && disarm.disarmed && !markForRearm(pr)) {
    return refuseHold(`${mention(pr)}: HELD AND DISARMED, but could not mark it \`${REARM_LABEL}\`.\n`
      + "  `pnpm run pr:release` will therefore leave this PR UNARMED, and nothing on the PR will say so.\n"
      + `  Add the label by hand (\`gh pr edit ${pr.number} ${aimedFlags(pr)}--add-label ${REARM_LABEL}\`, creating it first `
      + "if it does not exist), or re-arm by hand after releasing.\n", EXIT.CANNOT_ASK);
  }
  if (!disarm.disarmed) return refuseHold(`${mention(pr)}: ${disarm.reason}\n`, EXIT.CANNOT_ASK);
  return announceHeld({ pr, session, displaces, wasArmed, reason: disarm.reason });
}

function announceHeld({ pr, session, displaces, wasArmed, reason }: AnnounceHeld): number {
  process.stdout.write(`${mention(pr)} is now held by ${session}${displaces.length > 0
    ? `, and ${displaces.join(", ")} no longer holds it` : ""}. ${reason}`
    + `${wasArmed ? `, and it WAS armed — labelled \`${REARM_LABEL}\` so the release puts it back`
      : ", and it was not armed, so a release will leave it that way"}.\n`);
  return EXIT.DONE;
}

/**
 * MARK THIS PR FOR RE-ARMING, AND PROVE THE MARK LANDED.
 *
 * `gh pr edit --add-label` exits non-zero for a label the repository does not have, so the write can fail
 * for a reason that has nothing to do with this PR -- and the label is the ONLY thing that carries the
 * decision from the hold to the release, which may be another session hours later. An unverified marker
 * is a re-arm that silently will not happen.
 *
 * Reads the labels back rather than trusting the edit's exit code, for the reason this file already
 * states about the hold label: `gh pr edit` exiting 0 says the request was accepted, not that the PR now
 * says what you think.
 *
 * A failed write is not the verdict either, so a throw is read back like any other result.
 *
 * @param pr the held pull request
 * @returns whether the PR now carries the marker
 */
function markForRearm(pr: HeldPr): boolean {
  if (!isRearmLabelWritten(pr)) return false;
  const after = prLabels(pr.number, pr.repo);
  return after !== null && after.includes(REARM_LABEL);
}

function isRearmLabelWritten(pr: HeldPr): boolean {
  try {
    writeRawLabel(pr, REARM_LABEL, "add");
    return true;
  } catch {
    return false;
  }
}
