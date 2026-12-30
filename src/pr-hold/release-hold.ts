/**
 * Gives back a hold the session owns, and re-arms the pull request it disarmed.
 */

import { REARM_LABEL } from "../pulls/pr-state/pr-hold-state.ts";
import { rearmAfterRelease } from "./auto-merge-steps.ts";
import { EXIT } from "./command-line.ts";
import { writeLabel } from "./hold-writes.ts";
import { mention, prLabels } from "./host-reads.ts";
import type { HeldPr } from "./host-reads.types.ts";

/**
 * Give back a hold you own. Releasing one you do NOT own writes nothing and says so — `--remove-label`
 * is idempotent in the same direction `--add-label` is, so quietly succeeding here would be the same
 * false success `--steal` exists to prevent, pointed the other way.
 * The hold label comes off first: a PR left armed and still labelled is the dangerous half, since merge-guard refuses it while auto-merge merges it.
 *
 * @param pr the held pull request
 * @param session the session that releases its hold
 * @param holders the sessions that hold the PR
 * @returns the exit code
 */
export function releaseHold(pr: HeldPr, session: string, holders: string[]): number {
  if (!holders.includes(session)) {
    return reportNotHeld(pr, session, holders);
  }
  writeLabel(pr, session, "remove");
  process.stdout.write(`${mention(pr)}: ${session} released it.\n`);
  return rearmIfMarked(pr);
}

function reportNotHeld(pr: HeldPr, session: string, holders: string[]): number {
  process.stdout.write(`${mention(pr)} was not held by ${session}`
    + `${holders.length > 0 ? ` (it is held by ${holders.join(", ")})` : ""} — nothing released.\n`);
  return EXIT.DONE;
}

function rearmIfMarked(pr: HeldPr): number {
  const labels = prLabels(pr.number, pr.repo);
  if (labels === null) {
    process.stderr.write(unreadAfterReleaseText(pr));
    return EXIT.CANNOT_ASK;
  }
  if (!labels.includes(REARM_LABEL)) {
    process.stdout.write(unmarkedAfterReleaseText(pr));
    return EXIT.DONE;
  }
  return rearmAfterRelease(pr);
}

function unreadAfterReleaseText(pr: HeldPr): string {
  return `${mention(pr)}: RELEASED, but its labels could not be read back, so whether the `
    + `hold disarmed it is unknown. Check for \`${REARM_LABEL}\` and re-arm by hand if it is there.\n`;
}

function unmarkedAfterReleaseText(pr: HeldPr): string {
  return `${mention(pr)}: not re-armed — it carried no \`${REARM_LABEL}\`, so it was `
    + "already unarmed when the hold was taken and putting auto-merge on it now would arm something "
    + "nobody armed.\n";
}
