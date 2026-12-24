/**
 * The verdicts an arm and a disarm are judged by, read back from the pull request's state, and the predicate that says whether a pull request may be armed at all.
 */
import { holdersOf, HOLD_PREFIX } from "../holds/hold-label.ts";

/**
 * May anything ARM this PR? One answer for the sweep and for the per-PR job: a second copy of this check would be the same shape with a longer fuse.
 *
 * `reason` NAMES THE RULING, NOT THE STATE, when one was recorded. "Held" sends a reader to the label;
 * "held by ceo's ruling of 09:05Z — the guard keys on the field name, not the path" sends them to the
 * thing they must do. Two different faults must not print the same word, and two different REASONS for
 * one state must not either.
 * @param given what the check reads
 * @param given.labels the pull request's labels
 * @param given.holdReason the reason the hold recorded, `null` when none
 */
export function armabilityOf({ labels, holdReason = null }: { labels: string[]; holdReason?: string | null; }): { arm: boolean; reason: string; } {
  const holders = holdersOf(labels);
  if (holders.length === 0) return { arm: true, reason: "not held" };
  return {
    arm: false,
    reason: holdReason
      ? `held by ${holders.join(", ")}: ${holdReason}`
      : `held by ${holders.join(", ")} -- on a PR the \`${HOLD_PREFIX}\` label IS the hold (#266), and no `
        + "reason was recorded with it. A hold whose reason nobody wrote down is one the next person "
        + "carrying this PR current will drop in good faith",
  };
}

/**
 * THE LABEL THAT SAYS THE HOLD IS WHAT DISARMED THIS PR.
 *
 * `takeHold` disarms unconditionally, so on release the two states it must tell apart -- "this PR was
 * armed and I turned it off" and "this PR was never armed" -- have the same end state and are gone by
 * the time anyone releases. The take records which one it found, because the release cannot recover it,
 * and re-arming a PR nobody armed would be arming in the dangerous direction.
 *
 * A LABEL rather than anything in this process, because the take and the release are different
 * processes, often different sessions, often hours apart. The PR is the only thing both can read.
 */
export const REARM_LABEL = "rearm-on-release";

/**
 * ARM IS VERIFIED FROM THE STATE, NEVER THE EXIT CODE: an arm can fail with nothing in the log, and an unarmed PR is indistinguishable
 * from an armed one until the queue fails to take it. Reading `autoMergeRequest` back is what checks it.
 * A PR that merged between the arm and the read-back also reads null, and is not unarmed: reporting it so would send the operator to re-arm what already landed.
 *
 * @param prAfterArm the pull request as read back from the API after the arm
 */
export function armVerdict(prAfterArm: { autoMergeRequest?: unknown; state?: unknown; merged?: unknown; } | null): { armed: boolean; reason: string; } {
  if (isMerged(prAfterArm)) {
    return { armed: true, reason: "it MERGED -- auto-merge did its job between the arm and this read, "
      + "which is why `autoMergeRequest` reads null" };
  }
  if ((prAfterArm?.autoMergeRequest ?? null) !== null) {
    return { armed: true, reason: "auto-merge is back on: `autoMergeRequest` reads non-null" };
  }
  return { armed: false, reason: holdOffUnarmedReason() };
}

function holdOffUnarmedReason(): string {
  return "THE HOLD IS OFF AND THE PR IS STILL UNARMED. The hold disarmed it and the release did not "
    + "put it back, so it will sit green and unmerged with nothing marking it as waiting -- a hold "
    + "that outlived its reason, and invisible, which is the pair this file exists to prevent. Re-arm "
    + "by hand with `gh pr merge --auto --merge <n>` and read `autoMergeRequest` back.";
}

/**
 * HAS THIS PR ALREADY MERGED? Both verdicts need it.
 *
 * `state` comes back `MERGED` from `gh pr view --json state` and `closed` from REST's `pulls/N`, which is
 * why both spellings are checked and why REST's `merged` boolean is preferred when present: `closed`
 * alone does not distinguish a merged PR from one somebody shut.
 * @param pr the pull request as read from the API
 */
function isMerged(pr: { state?: unknown; merged?: unknown; } | null | undefined): boolean {
  if (pr?.merged === true) return true;
  return String(pr?.state ?? "").toUpperCase() === "MERGED";
}

/**
 * Did the disarm actually take? **READ THE STATE, NEVER THE EXIT CODE.**
 *
 * A hold must disarm as well as stop arming: an armed PR merges once its checks go green, whatever its label says.
 * `gh pr merge --disable-auto` can succeed on a PR that is already merging, having changed nothing, so the state is read back.
 * A merged PR also reads null, so it is not disarmed: reading it as disarmed would report a hold over a PR that has already merged.
 * A hold that labelled and failed to disarm is the most dangerous of the three states, because it LOOKS
 * held.
 *
 * @param prAfterDisarm the pull request as read back from the API
 */
export function disarmVerdict(prAfterDisarm: { autoMergeRequest?: unknown; state?: unknown; merged?: unknown; } | null): { disarmed: boolean; reason: string; } {
  if (isMerged(prAfterDisarm)) {
    return { disarmed: false, reason: alreadyMergedDisarmReason() };
  }
  if ((prAfterDisarm?.autoMergeRequest ?? null) === null) {
    return { disarmed: true, reason: "auto-merge is off: `autoMergeRequest` is null" };
  }
  return { disarmed: false, reason: stillArmedDisarmReason() };
}

function alreadyMergedDisarmReason(): string {
  return "THIS PR HAS ALREADY MERGED, so there is nothing to hold. "
    + "`autoMergeRequest` reads null on a merged PR exactly as it does on a disarmed one, and treating "
    + "that as a successful disarm would report a hold over something that no longer exists.";
}

function stillArmedDisarmReason(): string {
  return "THE LABEL IS ON AND AUTO-MERGE IS STILL ARMED. This PR will merge the moment its checks go "
    + "green, and it now LOOKS held to anyone reading the label. Disarm it by hand with "
    + "`gh pr merge --disable-auto <n>` and read `autoMergeRequest` back, or remove the label so the "
    + "state is at least honest.";
}
