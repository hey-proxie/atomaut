/**
 * The claim command's `dispatch`, `claim`, `decline` and `conflict` steps: each reads its flags, refuses what cannot run, and prints the outcome with its exit code.
 */
import { NO_BOARD_DECLARED } from "./claim-project-status.ts";
import { claimFlags, trackerKeyOf, claimLineFor } from "./claim-cli-arguments.ts";
import { usage } from "./claim-cli-usage.ts";
import { runConflict, declineOutcome, releaseFlags } from "./claim-conflict-output.ts";
import { trackerClaimRefusal, refuseClaim, recordHeldRow } from "./claim-instance-state.ts";
import { reportFailure } from "./claim-refusal-and-check-logs.ts";
import { declineRow } from "./claim-release-and-decline.ts";
import { trackerFor } from "./claim-status-report.ts";
import { adoptFor, claimCloneFor, worktreeFlagsReason } from "./claim-worktree-creation.ts";
import type { ClaimOutcome, Tracker } from "./claim-runners-and-vocabulary.ts";

/** What a dispatch or claim asks for. */
export type ClaimAsk = { mode: "dispatch" | "claim"; issueNumber: number; mySession: string; };

type ClaimFlags = { branch?: string; worktree?: string; blockedBy?: string; adopt?: string; };

/** The flags of a dispatch or claim, with the tracker and the clone a keyed one names. */
export type ClaimOptions = ClaimFlags & { tracker?: Tracker; clone?: string; };

type ClaimWrite = (ask: ClaimAsk, options: ClaimOptions) => ClaimOutcome;

type AcceptedClaim = { ask: ClaimAsk; flags: ClaimFlags; key: string; };

/**
 * Claims, dispatches or declines a row for a session. A row of another tracker is refused before any write when its key is not declared.
 * @param command the command as given
 * @param command.mode whether the row is dispatched or claimed
 * @param command.issueNumber the row
 * @param command.rest the command's arguments after the issue number
 * @param claimOrDispatch makes the claim's or the dispatch's write
 */
export function runDispatchOrClaim({ mode, issueNumber, rest }: { mode: "dispatch" | "claim"; issueNumber: number; rest: string[]; }, claimOrDispatch: ClaimWrite) {
  const mySession = sessionOf(rest);
  if (!mySession) {
    refuseArguments(`row-claim ${mode}: --session=<name> is required\n${usage()}`);
    return;
  }
  const flags = readFlags({ mode, mySession }, rest);
  const flagsReason = mode === "claim" ? worktreeFlagsReason(flags) : null;
  if (flagsReason) refuseArguments(`row-claim claim: ${flagsReason}\n`);
  else claimInTracker({ mode, issueNumber, mySession }, { flags, rest }, claimOrDispatch);
}

function readFlags({ mode, mySession }: { mode: "dispatch" | "claim"; mySession: string; }, rest: string[]): ClaimFlags {
  const { branch, worktree, blockedBy, adoptFlag } = claimFlags(rest);
  const adopt = adoptFor(mode, mySession, { adoptFlag, branch, worktree });
  return { branch, worktree, blockedBy, adopt };
}

function claimInTracker(ask: ClaimAsk, { flags, rest }: { flags: ClaimFlags; rest: string[]; }, claimOrDispatch: ClaimWrite) {
  const { branch, worktree } = flags;
  if (refusedByTracker(ask, { rest, worktree })) return;
  const key = trackerKeyOf(rest);
  const cloned = claimCloneFor(key, { branch, worktree });
  if (cloned !== null && "refusal" in cloned) {
    refuseClaim(cloned.refusal);
    return;
  }
  const clone = cloned === null ? {} : { clone: cloned.clone };
  attemptClaim({ ask, flags, key }, clone, claimOrDispatch);
}

function refusedByTracker({ mode, issueNumber, mySession }: ClaimAsk, { rest, worktree }: { rest: string[]; worktree: string | undefined; }): boolean {
  const refusal = trackerClaimRefusal({ mode, key: trackerKeyOf(rest), number: issueNumber, session: mySession, worktree });
  if (refusal) refuseClaim(refusal);
  return Boolean(refusal);
}

function attemptClaim({ ask, flags, key }: AcceptedClaim, clone: { clone?: string; }, claimOrDispatch: ClaimWrite) {
  try {
    const result = claimOrDispatch(ask, { ...flags, tracker: trackerOfKey(key), ...clone });
    reportClaim({ ask, flags, key }, result);
  } catch (error) {
    process.exitCode = reportFailure(error);
  }
}

function reportClaim(claim: AcceptedClaim, result: ClaimOutcome) {
  if (result.claimed) claimedOutcome(claim, result);
  else refuseClaim(result.reason);
}

/**
 * Prints the claim's line and sets the exit code for it. A half-applied claim, where the label is written but the board Status write failed, must never look like plain success, so it exits 3.
 * A row with no Project item at all is a known gap, not a failure, and a tracker that declares no board says so in the claim's own line.
 * Only a claim is recorded as held: a dispatch is an offer the worker may decline, and recording it would leave an entry no release removes.
 * @param claim the mode, row and session, the flags given and the tracker key, empty for the first tracker
 * @param result the claim's result
 */
function claimedOutcome(claim: AcceptedClaim, result: Extract<ClaimOutcome, { claimed: true; }>): void {
  const { ask: { mode, issueNumber, mySession }, flags: { branch, worktree, adopt }, key } = claim;
  if (mode === "claim") recordHeldRow(mySession, issueNumber);
  const claimLine = claimLineFor(mode, { issueNumber, mySession }, { branch, worktree, adopt, replacedTip: (result as { replacedTip?: string }).replacedTip, install: (result as { install?: string }).install, ...(key === "" ? {} : { key }) });
  printClaimLine(claimLine, result);
}

function printClaimLine(claimLine: string, result: Extract<ClaimOutcome, { claimed: true; }>) {
  if (result.statusMoved) printOutcome(`${claimLine}\n`, 0);
  else if (result.notOnBoard) printOutcome(`${claimLine} (${offBoardNote(result.statusReason)})\n`, 0);
  else printOutcome(`${claimLine}, BUT the Project Status could not be moved to match: ${result.statusReason}\n`, 3);
}

function offBoardNote(statusReason: string): string {
  return statusReason.startsWith(NO_BOARD_DECLARED) ? statusReason : "not on the Project board -- Status view not applicable";
}

function printOutcome(line: string, exitCode: number) {
  process.stdout.write(line);
  process.exitCode = exitCode;
}

function refuseArguments(message: string) {
  process.stderr.write(message);
  process.exitCode = 2;
}

function sessionOf(rest: string[]): string | undefined {
  return rest.find((a) => a.startsWith("--session="))?.slice("--session=".length);
}

/**
 * The declared tracker a keyed claim or decline writes, or `undefined` for the first tracker, which is how a command written before keyed trackers keeps making the calls it always made.
 * Called only after `trackerClaimRefusal` has answered `null`, so a non-empty key is declared.
 * @param key the tracker key the command named
 */
function trackerOfKey(key: string): Tracker | undefined {
  if (key === "") return undefined;
  const found = trackerFor(key);
  return found.ok ? found.tracker : undefined;
}

/**
 * `decline` and `conflict`, before either reads anything: a second tracker's row of this number must never be acted on as the first's.
 * @param mode the command
 * @param issueNumber the row
 * @param rest the arguments after the command
 */
export function runDeclineOrConflict(mode: "decline" | "conflict", issueNumber: number, rest: string[]) {
  const refusal = trackerClaimRefusal({ mode, key: trackerKeyOf(rest), number: issueNumber });
  if (refusal) {
    refuseClaim(refusal);
    return;
  }
  if (mode === "decline") runDecline(issueNumber, rest);
  else runConflict(issueNumber, rest, trackerKeyOf(rest));
}

function runDecline(issueNumber: number, rest: string[]) {
  const request = declineRequest(rest);
  if ("usageError" in request) {
    refuseArguments(request.usageError);
    return;
  }
  const key = trackerKeyOf(rest);
  const tracker = trackerOfKey(key);
  attemptDecline({ ...request, issueNumber, tracker, name: `${key}#${issueNumber}` });
}

function attemptDecline({ issueNumber, mySession, blockedReason, release: { keepWorktree, predecessorGone, answer }, tracker, name }: DeclineRequest & { issueNumber: number; tracker?: Tracker; name: string; }) {
  try {
    const result = declineRow(issueNumber, mySession, { blockedReason, keepWorktree, predecessorGone, answer, ...(tracker ? { tracker } : {}) });
    reportDecline(result, { name, answer });
  } catch (error) {
    process.exitCode = reportFailure(error);
  }
}

type DeclineRequest = { mySession: string; blockedReason?: string; release: Exclude<ReturnType<typeof releaseFlags>, { refusal: string; }>; };

function declineRequest(rest: string[]): DeclineRequest | { usageError: string; } {
  const mySession = sessionOf(rest);
  if (!mySession) return { usageError: `row-claim decline: --session=<name> is required\n${usage()}` };
  const blockedFlag = rest.find((a) => a.startsWith("--blocked="));
  const blockedReason = blockedFlag?.slice("--blocked=".length);
  if (blockedFlag && !blockedReason) return { usageError: `row-claim decline: --blocked=<reason> needs a reason, not an empty string\n` };
  const release = releaseFlags(rest);
  if ("refusal" in release) return { usageError: `row-claim decline: ${release.refusal}\n` };
  return { mySession, blockedReason, release };
}

function reportDecline(result: ReturnType<typeof declineRow>, { name, answer }: { name: string; answer?: string; }) {
  if (result.declined) declineOutcome({ result, name, answer });
  else printOutcome(`NOT DECLINED: ${result.reason}\n`, 1);
}
