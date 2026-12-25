#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: arm-pr -- enable auto-merge on ONE pull request, unless it is held
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { armabilityOf } from "./pr-hold-state.ts";
import { authorshipVerdict } from "../ownership/lane-ownership.ts";
import { deliberateRefusalVerdict } from "../decisions/deliberate-refusal.ts";
import { trimmedRunOrOwn } from "../plugins/rows.ts";
import { EXIT } from "../arm-pr/exit-codes.ts";
import type { Run } from "../arm-pr/code-host-reads.types.ts";
import { outsideArmOn } from "../arm-pr/outside-arm.ts";
import { readPr, settledReason } from "../arm-pr/pr-reads.ts";
import { refusalScopeFor } from "../arm-pr/refusal-scope.ts";
import { labelArmedPr, labelsWanted } from "../arm-pr/session-labels.ts";
import { armOrJump, defaultSleep } from "../arm-pr/arm-merge.ts";
import { refusalGatesBeforeArm } from "../arm-pr/refusal-gates.ts";

export { EXIT } from "../arm-pr/exit-codes.ts";
export { OUTSIDE_ARM_FLAG, outsideArmOn } from "../arm-pr/outside-arm.ts";
export { closedRowNumbers } from "../arm-pr/closed-rows.ts";
export { openBlockersOf } from "../arm-pr/code-host-reads.ts";
export { deliberateMarker } from "../arm-pr/announce.ts";
export { LIVE_SESSIONS, SPARE_FAMILIES, familyNumber, familyMember, undeclaredFamilyKey, RETIRED_SESSIONS, isLiveSession } from "../arm-pr/session-roster.ts";
export type { SpareFamily } from "../arm-pr/session-roster.types.ts";
export { unknownSessionLabels, labelArmedPr, labelsWanted, sessionLabelsForArm, sessionLabelsOf } from "../arm-pr/session-labels.ts";
export { settledReason, prState, armedAlready } from "../arm-pr/pr-reads.ts";
export { TRUNK_FIX_POLICY, redStreak, redStreakReading, extractTrunkFixDeclaration, jumpDecision } from "../arm-pr/trunk-fix-policy.ts";
export type { JumpResult } from "../arm-pr/trunk-fix-policy.types.ts";
export { enqueueAtFront, isAtFrontOfQueue } from "../arm-pr/trunk-fix-jump.ts";
export { armMerge } from "../arm-pr/arm-merge.ts";
export { refusalScope, looksPoolRefused } from "../arm-pr/refusal-scope.ts";
export { disarmRedLeg } from "../arm-pr/disarm.ts";
export { announceBlocked } from "../arm-pr/announce.ts";
export { blockerVerdict } from "../arm-pr/blocker-verdict.ts";

/**
 * This is a Node script, not bash: a predicate written in a `run:` step can only be checked by asserting on the text of a shell script, and a guard whose expectations are scraped out of the source it tests is a recorded defect of this repository.
 */
function main() {
  refuseUnknownFlags(["--pr=", "--repo=", "--outside-arm-state="], { entry: import.meta.url, command: "node packages/agent-org/src/pulls/arm-pr.ts" });
  const switchesPath = flagValue(process.argv, "outside-arm-state");
  if (switchesPath !== undefined) {
    console.log(String(outsideArmOn(switchesPath)));
    return;
  }
  process.exitCode = runArmPr({ argv: process.argv, env: process.env });
}

/**
 * #1478: THE ENTRY POINT WITH ITS SEAMS INJECTED. `main` is this plus the unknown-flag refusal and `process.exitCode`,
 * so a test drives the path the workflow runs -- the order of the writes and the code the process exits with --
 * rather than the functions it happens to call.
 *
 * A settled pull request is seen before the merge is tried, so the common case costs no call and no wait. The authorship verdict comes after the held and settled exits, so it speaks only when the run is about to arm, and it cannot be bypassed here. What landed is logged before labelling runs, so a failure there cannot hide it.
 * @param seams the command's inputs and the seams a test replaces
 * @param seams.argv the command line's arguments
 * @param seams.env the environment, where GITHUB_REPOSITORY is read
 * @param seams.run the caller's `gh` runner, or absent when the code host runs it
 * @param seams.sleep the wait between attempts
 * @param seams.log the seam a line is said through
 * @param seams.error the seam a refused line is said through
 * @param seams.lanes the lane ownership a test supplies; absent, the real one
 * @param seams.deliberate the deliberate-refusal verdict a test of this command hands in; absent, the real one, which reads GitHub's JSON through helpers not yet moved into the code host
 * @returns the exit code, one of `EXIT`
 */
export function runArmPr(seams: ArmSeams): number {
  const { argv, env, run, sleep = defaultSleep, log = console.log, error = console.error, lanes, deliberate } = seams;
  const number = flagValue(argv, "pr");
  const repo = flagValue(argv, "repo") ?? env.GITHUB_REPOSITORY;
  if (!number || !repo) return refuseNoTarget(error);
  const read = readPr({ number, repo, run, error });
  return armAfterRead({ number, repo, read, run, sleep, log, error, lanes, deliberate });
}
function refuseNoTarget(error: (line: string) => void): number {
  error("arm-pr: --pr=<n> is required, and --repo or GITHUB_REPOSITORY must name the repo.\n"
    + "  REFUSING rather than guessing: arming the wrong PR is not recoverable by re-running.");
  return EXIT.CANNOT_ASK;
}

function armAfterRead(target: ArmTarget): number {
  const verdict = armDecision(target.read.labels);
  if (target.read.labels === null) return refuseUnreadable(target, verdict.reason);
  if (!verdict.arm) return holdExit(target, verdict.reason);
  const already = settledReason(target.read.state);
  return already ? settledExit(target, already) : authorizeAndArm(target, verdict.reason);
}

function refuseUnreadable(target: ArmTarget, reason: string): number {
  target.error(`arm-pr: ${reason}.`);
  target.error(refusalScopeFor({ number: target.number, failure: target.read.failure, run: target.run }));
  return EXIT.CANNOT_ASK;
}

function holdExit(target: ArmTarget, reason: string): number {
  target.log(`arm-pr: NOT arming #${target.number} -- ${reason}`);
  return EXIT.DONE;
}

function settledExit(target: ArmTarget, already: string): number {
  target.log(`arm-pr: NOT arming #${target.number} -- ${already}, so there is nothing left to arm`);
  return EXIT.DONE;
}

function authorizeAndArm(target: ArmTarget, reason: string): number {
  const { number, repo, run, log, error } = target;
  const { author, prBody } = target.read;
  const authorship = authorshipVerdict({ number, repo, author, run: trimmedRunOrOwn(run), lanes: target.lanes });
  if (authorship.kind !== "clear") return refuseAuthorship(target, authorship);
  const refused = refusalGatesBeforeArm({ number, repo, author, prBody, run, log, error, deliberate: target.deliberate });
  if (refused !== null) return refused;
  return armAndLabel(target, reason);
}

function refuseAuthorship(target: ArmTarget, authorship: { kind: string; why: string; }): number {
  target.error(`arm-pr: NOT arming #${target.number} -- ${authorship.why}`);
  return authorship.kind === "refused" ? EXIT.REFUSED : EXIT.CANNOT_ASK;
}

function armAndLabel(target: ArmTarget, reason: string): number {
  const { prBody } = target.read;
  const { outcome, jumpFailure } = armOrJump({ number: target.number, repo: target.repo, prBody }, { run: target.run, sleep: target.sleep, log: target.log, error: target.error });
  target.log(outcome.armed ? `arm-pr: armed #${target.number} -- ${reason}` : `arm-pr: did not need to arm #${target.number} -- ${outcome.reason}`);
  return finishArming({ number: target.number, repo: target.repo, prBody, outcome, jumpFailure, run: target.run, error: target.error });
}

/**
 * The labelling after the arm, and the exit code the run ends with: a granted jump that is not confirmed at the front turns a DONE into `JUMP_UNCONFIRMED`.
 * A labelling failure keeps its own exit code, because it names a command to run by hand and a jump failure does not.
 * @param args the PR, the arm's outcome, and the seams the labelling and the jump's own failure are said through
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.prBody the PR's body, or null
 * @param args.outcome the arm's outcome
 * @param args.outcome.armed whether the arm was granted
 * @param args.outcome.reason why the arm was granted or was not needed
 * @param args.jumpFailure the granted jump's own failure, or null
 * @param args.run the run seam, or undefined
 * @param args.error the seam a line is said through
 * @returns the exit code, one of `EXIT`
 */
function finishArming({ number, repo, prBody, outcome, jumpFailure, run, error }: {
  number: string; repo: string; prBody: string | null;
  outcome: { armed: boolean; reason: string; }; jumpFailure: string | null;
  run?: Run; error: (line: string) => void;
}): number {
  const code = labelAfterArm({ number, repo, prBody, run, error }, outcome);
  if (jumpFailure === null) return code;
  error(`arm-pr: ${jumpFailure}`);
  return code === EXIT.DONE ? EXIT.JUMP_UNCONFIRMED : code;
}

/**
 * MAY THIS PR BE ARMED? -- pure, so it can be driven with real shapes rather than asserted against the
 * text of this file. The first version of #645's tests checked that the workflow CALLS this script and
 * that this script MENTIONS the predicate, and `pnpm run mutate` reported THE GUARD DID NOT BITE when the
 * hold check was disabled: asserting on wiring is not asserting on behaviour, which is the same defect
 * as a pin that watches the wrong half.
 *
 * `null` labels means the read FAILED. It is refused, never treated as unheld: the whole failure #645
 * records is a merge that happened because nothing looked, and "could not ask" answering "clear" is this
 * repository's most expensive recurring shape.
 *
 * The hold predicate lives once, in `pr-hold-state.ts`, and is read here rather than copied: a second copy, even a correct one, is the same defect with a longer fuse.
 * @param labels the PR's label names, or null when the read failed
 */
export function armDecision(labels: string[] | null): { arm: boolean; reason: string; } {
  if (labels === null) {
    return { arm: false, reason: "could not read this PR's labels -- REFUSING to arm. Unreadable is not unheld" };
  }
  return armabilityOf({ labels });
}

/**
 * The step AFTER the arm: label the PR from its rows, and turn the outcome into the exit code.
 * A retired or unknown session label refuses the labelling, and the step must go red rather than report a PR labelled with a session that does not exist.
 * A failure after a write that landed is not a refusal, since Node exits 1 on an uncaught throw: so it is caught, the landed write is named, and the exit is `ARMED_THEN_LABEL_FAILED`.
 * Re-running arm-pr would re-arm a PR that is already armed, so the failed step is named as a command to run by hand.
 * @param args the pull request, its repo, body, runner and error line
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.prBody the PR's body, or null
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @param args.error the seam a line is said through
 * @param outcome what the arm step did
 * @param outcome.armed whether the arm was granted
 * @param outcome.reason why the arm was granted or was not needed
 */
function labelAfterArm({ number, repo, prBody, run, error }: {
        number: string; repo: string; prBody: string | null; run?: Run;
        error: (line: string) => void;
    }, outcome: { armed: boolean; reason: string; }): number {
  try {
    return labelArmedPr({ number, repo, prBody, run }).refused ? EXIT.REFUSED : EXIT.DONE;
  } catch (cause) {
    error(labelFailureText({ number, repo, prBody, run, outcome }, cause));
    return EXIT.ARMED_THEN_LABEL_FAILED;
  }
}

function labelFailureText({ number, repo, prBody, run, outcome }: { number: string; repo: string; prBody: string | null; run?: Run; outcome: { armed: boolean; reason: string; }; }, cause: unknown): string {
  const landed = outcome.armed
    ? `#${number} IS ARMED: auto-merge was enabled before this step`
    : `#${number} needed no arm (${outcome.reason})`;
  const wanted = labelsWanted({ repo, prBody, run });
  const finish = wanted.labels.length > 0
    ? ` Apply them by hand: gh pr edit ${number} --repo ${repo} ${wanted.labels.map((label) => `--add-label ${label}`).join(" ")}`
    : "";
  return `arm-pr: labelling failed AFTER the arm step. ${landed}. NOT applied: ${wanted.text}. `
    + `The failure: ${(cause as Error).message}.${finish}`;
}

export type ArmSeams = {
  argv: string[]; env: Record<string, string | undefined>; run?: Run;
  sleep?: typeof defaultSleep; log?: (line: string) => void; error?: (line: string) => void;
  lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null;
  deliberate?: typeof deliberateRefusalVerdict;
};

type ArmTarget = {
  number: string; repo: string; read: ReturnType<typeof readPr>; run?: Run;
  sleep: typeof defaultSleep; log: (line: string) => void; error: (line: string) => void;
  lanes?: ArmSeams["lanes"]; deliberate?: ArmSeams["deliberate"];
};

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
