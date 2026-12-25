/**
 * The auto-merge steps of a hold's release and take: turning a PR's auto-merge on again when a release finds the re-arm marker, and
 * turning it off when a take holds the PR, each read back from the API rather than trusted to the write's exit code.
 */
import type { AutoMergeRead } from "../plugins/contracts/code-host-rows-pullwork.types.ts";
import { rows } from "../plugins/rows.ts";
import { armVerdict, disarmVerdict, REARM_LABEL } from "../pulls/pr-hold-state.ts";
import { EXIT } from "./command-line.ts";
import { aimedIfKeyed, hostRun, mention, readAutoMerge } from "./host-reads.ts";
import type { HeldPr } from "./host-reads.ts";

/**
 * PUT BACK WHAT THE HOLD TOOK AWAY, and prove it from the API.
 *
 * A release that leaves a PR unarmed is a hold that outlives its reason: the label is gone, so nothing
 * marks the PR as waiting, and it sits green and unmerged with no record of why. Measured on #816 at
 * 15:45Z 2026-09-09 -- `--release` removed the label and left `auto_merge` null, and it took a hand
 * re-arm to notice.
 *
 * `--merge` IS NAMED AT THE CALL SITE, never inherited from whatever the repository's default is today:
 * this repo allows merge commits only, `--squash` fails at the API, and a caller that redirects stderr
 * sees only a non-zero exit.
 *
 * @param pr the held pull request
 * @returns the exit code
 */
export function rearmAfterRelease(pr: HeldPr): number {
  requestAutoMerge(pr);
  const verdict = armVerdict(readAutoMerge(pr));
  if (!verdict.armed) {
    process.stderr.write(`${mention(pr)}: ${verdict.reason}\n`);
    return EXIT.CANNOT_ASK;
  }
  writeRawLabel(pr, REARM_LABEL, "remove");
  process.stdout.write(`${mention(pr)}: re-armed with a merge commit — ${verdict.reason}.\n`);
  return EXIT.DONE;
}

/**
 * @param pr the held pull request
 * @param label the label to add or remove
 * @param how `add` puts the label on, `remove` takes it off
 */
export function writeRawLabel(pr: HeldPr, label: string, how: "add" | "remove") {
  rows().editHeldPullLabel({ repo: pr.repo, number: pr.number, label, how, run: hostRun() });
}

function requestAutoMerge(pr: HeldPr): void {
  try {
    rows().armHeldPull({ number: pr.number, ...aimedIfKeyed(pr), run: hostRun() });
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // NOT the verdict, in either direction: the state read below is. gh pr merge can fail having armed, and can succeed having done nothing.
  }
}

/**
 * TURN AUTO-MERGE OFF, AND READ THE STATE BACK RATHER THAN THE EXIT CODE.
 *
 * #645: a hold that only labelled did not stop anything. Nothing in this repository disarmed a PR --
 * `git grep "disable-auto"` was EMPTY -- so once `gh pr merge --auto` had been enabled, GitHub completed
 * the merge when the checks went green and no label was consulted. A ruling at 09:05 could not stop a
 * merge at 09:16 on a PR armed at 09:00.
 *
 * The read-back is `autoMergeRequest` FROM THE API, never this command's exit status: a disarm on a PR
 * that is already merging returns success having changed nothing, which is a verification sharing a
 * failure mode with the action. And the write is attempted even when the PR is not armed, because
 * "already off" and "turned off" are the same end state and asking first would be one more round trip
 * that can race.
 *
 * @param pr the held pull request
 */
export function disarmAutoMerge(pr: HeldPr): { disarmed: boolean; reason: string; } {
  requestDisarm(pr);
  const read = autoMergeAfterDisarm(pr);
  if ("failure" in read) return { disarmed: false, reason: read.failure };
  return disarmVerdict(read.read);
}

function requestDisarm(pr: HeldPr): void {
  try {
    rows().disarmHeldPull({ number: pr.number, ...aimedIfKeyed(pr), run: hostRun() });
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // NOT a failure on its own: gh exits non-zero when auto-merge was never enabled, and the state read below decides.
  }
}

function autoMergeAfterDisarm(pr: HeldPr): { read: AutoMergeRead } | { failure: string } {
  try {
    return { read: rows().autoMergeRequestOfHeldPull({ number: pr.number, ...aimedIfKeyed(pr), run: hostRun() }) };
  } catch (cause) {
    return { failure: "COULD NOT READ `autoMergeRequest` back after disarming: "
      + `${(cause as Error).message}. Unverified is not disarmed -- check by hand.` };
  }
}
