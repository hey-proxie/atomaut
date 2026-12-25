#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: arm auto-merge on open PRs that predate auto-arm.yml and were never armed
/**
 * It must ride the `pull_request` trigger and never a cron: GitHub disables scheduled workflows after 60 days of inactivity, and a cron sweep would stop silently while PRs quietly stopped merging.
 * The imports are relative and never a workspace package, because this job runs with only `actions/checkout` and a package would need an install and a build first.
 * `review-attribution.ts` must stay a leaf with no imports, so that bootstrap still resolves it.
 * The armed rule is decided only in `pr-armed-state.ts`, which this file reads and never copies.
 * `armedFromApi` is re-exported, not redefined, because `work-gate.ts` imports it from this file.
 * The blocker decider is `arm-pr`'s and is imported, since a second copy could disagree with it about order.
 * The entry guard compares real paths, since a bare `file://` comparison misreads a path with a space or a symlinked checkout.
 */
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { decideAndWarn, refusalBeforeArming, shouldSkipIfHeld } from "../auto-arm/sweep-decision.ts";
import { armedFromApi, armedReason, personHoldVerdict } from "./pr-armed-state.ts";
import { outsideArmOn, runArmPr, EXIT as ARM_EXIT } from "./arm-pr.ts";
import { delegates, trimmedRunOrOwn } from "../plugins/rows.ts";
import { readyPullRequest } from "../ticket-port/outside-arm-calls.ts";
import { attempt } from "../lib/attempt.ts";
import { outsideArmVerdict } from "../auto-arm/outside-arm-verdict.ts";
import type { OutsideArmPr, OutsideArmVerdict } from "../auto-arm/outside-arm-verdict.types.ts";
import { armedMeanwhileLine, mergedMeanwhileLine, hasReadSaidTrue, sleepSync } from "../auto-arm/sweep-read-retries.ts";

const reads = delegates("openPullRequestsQueryArgs", "readOpenPullNodes", "isMergedPull", "isArmedPull", "readSweepFacts", "isCrossRepositoryPull", "readOutsideArmListed", "armedNodeOf", "armPullAuto");

export { armedFromApi };
export { decideAndWarn, holdLookalikes, refusalBeforeArming, sweepDecision } from "../auto-arm/sweep-decision.ts";
export { outsideArmVerdict } from "../auto-arm/outside-arm-verdict.ts";
export type { OutsideArmPr, OutsideArmVerdict } from "../auto-arm/outside-arm-verdict.types.ts";

/**
 * The exit codes are the contract: 0 means the queue is drained, with every skip reported; 1 means at least one PR could not be armed, and it is named; 2 means a lookup failed, which is inconclusive and never fine.
 */
export const EXIT = { DRAINED: 0, COULD_NOT_ARM: 1, CANNOT_ASK: 2 };

/**
 * Named because neither number explains itself. The measured failures sat within about a second of `merged_at`, so three waits of two seconds give the API six seconds to catch up, and a genuinely failed arm costs the sweep at most that long before it reports FAILED TO ARM.
 */
export const MERGED_MEANWHILE_READS = 4;
export const MERGED_MEANWHILE_WAIT_MS = 2_000;

/** Same bound as `MERGED_MEANWHILE_READS`/`_WAIT_MS` -- the race is the same shape either direction. */
export const CONFIRM_ARMED_READS = 4;
export const CONFIRM_ARMED_WAIT_MS = 2_000;

/** The variable `waitBetweenReads` honours; only the tests that run the whole sweep set it. */
export const SWEEP_WAIT_ENV = "ATOMAUT_SWEEP_WAIT_MS";

/**
 * The candidate read asks the question `armedFromApi` answers, with the field list that rule decides on. The population this sweep has always had is the first 100 open pull requests, and the outside home reads the same 100.
 */
const CANDIDATE_LIMIT = 100;

/**
 * The `gh` ARGUMENTS for one read of the open pull requests against main, with every field `armedFromApi` decides on. A second reader, the work gate, makes this exact read with its own `run`, so the query exists once. The field list is a limit, not decoration: without `mergeQueueEntry`, `armedFromApi` answers `false` for every pull request in the merge queue.
 */
export const { openPullRequestsQueryArgs } = reads;

/** What one pass did, by pull request number. `failed` is a pull request the home tried to arm and could not: it is named, never counted. `cannotAsk` is a list that could not be read, which is INCONCLUSIVE and never "nothing to do". */
export type OutsideArmResult = { armed: number[]; readied: number[]; left: Array<{ number: number; why: string; }>; failed: number[]; cannotAsk: boolean; };

type OutsideArmLists = { listed: OutsideArmPr[]; armedBy: Map<number, boolean>; };

/**
 * One pass of the outside home over the open pull requests of `repo`, behind the flag. Off or unreadable reads nothing and writes nothing. `prs` may be handed in by a caller that already holds the policy fields (the gate does); `armed` is read once, with the sweep's own query. A pull request the armed read did not return is `null`, which {@link outsideArmVerdict} refuses. Each pull request is armed through `arm-pr`'s own command (`runArmPr`: the hold, authorship, ejection, blocker and red-leg checks and the session label are all its), and `armed` is read back by the next pass, not trusted from an exit code.
 * @param given the pass's inputs
 * @param given.repo the repository, as `owner/name`
 * @param given.switchesPath the project's decisions file, which holds the `outside.arm` switch
 * @param given.on whether the switch is on; read from `switchesPath` by default
 * @param given.prs the caller's open pull requests with their policy fields, when it holds them
 * @param given.run runs `gh` with the arguments and returns its stdout
 * @param given.log writes a line about the pass
 * @param given.lanes the project's lanes, handed to `arm-pr` as it is in a job; omitted, `arm-pr` reads the home checkout's own file
 * @param given.arm arms one pull request through `arm-pr` and returns its exit code; `say` is where `arm-pr` writes its lines, so a refusal is named by the line it wrote
 */
export function outsideArmPass({ repo, switchesPath, on = outsideArmOn(switchesPath), prs, run, log = console.log, lanes, arm = armThroughArmPr({ repo, run, lanes }) }: OutsidePassInput): OutsideArmResult {
  const result: OutsideArmResult = { armed: [], readied: [], left: [], failed: [], cannotAsk: false };
  if (!on) return result;
  const lists = readOutsideArmLists({ repo, prs, run, log });
  if (lists === null) {
    result.cannotAsk = true;
    return result;
  }
  armOrLeaveEach({ repo, run, log, arm, result }, lists);
  return result;
}

type OutsidePassInput = {
  repo: string; switchesPath: string; on?: boolean; prs?: OutsideArmPr[]; run?: (ghArgs: string[]) => string; log?: (line: string) => void;
  lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null;
  arm?: (number: number, say: (line: string) => void) => number;
};

type ArmOneBound = Readonly<{ repo: string; run: ((ghArgs: string[]) => string) | undefined; log: (line: string) => void; arm: (number: number, say: (line: string) => void) => number; result: OutsideArmResult; pr: OutsideArmPr; verdict: OutsideArmVerdict; }>;

type ArmPassBound = Omit<ArmOneBound, "pr" | "verdict">;

function armOrLeaveEach(pass: ArmPassBound, { listed, armedBy }: OutsideArmLists): void {
  for (const pr of listed) {
    const verdict = outsideArmVerdict(pr, armedBy.get(Number(pr.number)) ?? null);
    if (verdict.act === "leave") pass.result.left.push({ number: pr.number, why: verdict.why });
    else armOnePull({ repo: pass.repo, run: pass.run, log: pass.log, arm: pass.arm, result: pass.result, pr, verdict });
  }
}

function armThroughArmPr({ repo, run, lanes }: Pick<OutsidePassInput, "repo" | "run" | "lanes">) {
  return (number: number, say: (line: string) => void) => runArmPr({ argv: [`--pr=${number}`, `--repo=${repo}`], env: {}, run, sleep: () => "ok", log: say, error: say, lanes });
}

function armOnePull(bound: ArmOneBound): void {
  if (leaveHeldDraft(bound)) return;
  const said: string[] = [];
  const sayArm = (line: string) => { said.push(line); bound.log(line); };
  const code = armAndRead(bound, sayArm);
  if (code === null) return;
  settleArm(bound, said, code);
}

/**
 * It is asked before the ready write, which `arm-pr` comes after. A draft a person made is left a draft, with no ready or arm call.
 * @param bound the pull request being armed, with its verdict
 */
function leaveHeldDraft(bound: ArmOneBound): boolean {
  if (bound.verdict.act !== "ready-and-arm") return false;
  const hold = personHoldVerdict({ number: bound.pr.number, repo: bound.repo, run: bound.run });
  if (hold.kind === "clear") return false;
  if (hold.kind === "cannot-ask") failArm(bound, hold.why);
  else {
    bound.result.left.push({ number: bound.pr.number, why: hold.why });
    bound.log(`OUTSIDE-ARM: #${bound.pr.number} NOT READIED -- ${hold.why}`);
  }
  return true;
}

function armAndRead(bound: ArmOneBound, sayArm: (line: string) => void): number | null {
  try {
    if (bound.verdict.act === "ready-and-arm") { readyPullRequest({ number: bound.pr.number, repo: bound.repo, run: bound.run }); bound.result.readied.push(bound.pr.number); }
    return bound.arm(bound.pr.number, sayArm);
  } catch (cause) {
    restoreReady(bound);
    return failArm(bound, cause instanceof Error ? cause.message : String(cause));
  }
}

/**
 * The ready write comes before `arm-pr` can refuse, so a refusal would leave a draft the approval never asked to be ready. What this pass readied is put back to a draft whenever the pull request is not armed, and a failed put-back is named, never swallowed. A pull request whose armed state is unknown (a failed read-back) is left as it is.
 * @param bound the pull request being armed, with what this pass has done to it
 */
function restoreReady(bound: ArmOneBound): void {
  if (!bound.result.readied.includes(bound.pr.number)) return;
  const put = attempt(() => { readyPullRequest({ number: bound.pr.number, repo: bound.repo, run: bound.run, undo: true }); const at = bound.result.readied.indexOf(bound.pr.number); if (at !== -1) bound.result.readied.splice(at, 1); bound.log(`OUTSIDE-ARM: #${bound.pr.number} put back to a draft -- it was readied for an arm that did not happen`); });
  if (!put.ok) bound.log(`OUTSIDE-ARM: #${bound.pr.number} COULD NOT PUT BACK TO A DRAFT -- it stays ready and unarmed: ${put.error instanceof Error ? put.error.message : put.error}`);
}

/**
 * A nonzero exit is not "not armed": `arm-pr` exits 1, 3 and 4 after its arm write, so the pull request may be armed. Exit 1 is also the authorship refusal before any write. Every exit is read back, and what GitHub says is what the pass reports.
 * Not armed on the read-back after a nonzero exit, the exit is the cause, and it is named with what GitHub says.
 * @param bound the pull request being armed
 * @param said the lines `arm-pr` wrote
 * @param code the exit code `arm-pr` returned
 */
function settleArm(bound: ArmOneBound, said: string[], code: number): void {
  const exited = code === ARM_EXIT.DONE ? "" : `arm-pr exited ${code}${said.length > 0 ? ` (${said[said.length - 1]})` : ""}`;
  const node = readBackNode(bound, exited); if (node === null) return;
  if (armedHereOf(node, said, bound.pr.number)) {
    recordArmed(bound, node, exited);
    return;
  }
  restoreReady(bound);
  if (exited) { failArm(bound, `${exited}; read back: NOT ARMED`); return; }
  nameRefusal(bound, said);
}

function recordArmed(bound: ArmOneBound, node: Parameters<typeof armedFromApi>[0], exited: string): void {
  bound.result.armed.push(bound.pr.number);
  bound.log(`OUTSIDE-ARM: #${bound.pr.number} ${bound.verdict.act === "ready-and-arm" ? "readied and " : ""}armed -- read back: ${armedReason(node)}${exited ? `. BUT ${exited}` : ""}`);
}

/**
 * The answer is the read-back, never the exit code: `arm-pr` exits DONE for a deliberate refusal as it does for an arm, and a refusal is named by the line `arm-pr` wrote for it. Nothing here says "armed" without the read-back saying so.
 * @param bound the pull request being armed
 * @param exited what the exit code said, or empty when it said done
 */
function readBackNode(bound: ArmOneBound, exited: string): Parameters<typeof armedFromApi>[0] | null {
  try {
    return reads.armedNodeOf({ number: bound.pr.number, repo: bound.repo, run: bound.run });
  } catch (cause) {
    failArm(bound, `${exited || `arm-pr exited ${ARM_EXIT.DONE}`}, and the read-back could not say whether it took: ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

/**
 * A merged pull request reads as armed (`armedFromApi` counts the three states), but a merge this pass did not make is not an arm this pass made: it is named as settled, and "armed" is said only when `arm-pr` said so too.
 * @param node the pull request as the armed read gives it
 * @param said the lines `arm-pr` wrote
 * @param number the pull request's number
 */
function armedHereOf(node: Parameters<typeof armedFromApi>[0], said: string[], number: number): boolean {
  return armedFromApi(node) && (node?.merged !== true || said.some((line) => line.startsWith(`arm-pr: armed #${number} -- `)));
}

function nameRefusal(bound: ArmOneBound, said: string[]): void {
  const refusal = said.find((line) => line.startsWith(`arm-pr: NOT arming #${bound.pr.number} -- `));
  if (refusal !== undefined) {
    leaveRefused(bound, refusal);
    return;
  }
  failArm(bound, `arm-pr exited ${ARM_EXIT.DONE}, the read-back shows it is not armed, and arm-pr named no refusal for it`);
}

function leaveRefused(bound: ArmOneBound, refusal: string): void {
  bound.result.left.push({ number: bound.pr.number, why: refusal });
  bound.log(`OUTSIDE-ARM: #${bound.pr.number} NOT ARMED -- ${refusal}`);
}

function failArm(bound: ArmOneBound, why: string): null {
  bound.result.failed.push(bound.pr.number);
  bound.log(`OUTSIDE-ARM: #${bound.pr.number} COULD NOT ARM -- ${why}`);
  return null;
}

/**
 * The two reads a pass decides on: the policy fields of each open pull request (`prs`, when the caller holds them) and the armed state of each.
 * @param given the pass's inputs
 * @param given.repo the repository, as `owner/name`
 * @param given.prs the caller's open pull requests, when it holds them
 * @param given.run runs `gh` with the arguments and returns its stdout
 * @param given.log writes the line that names a failed read
 * @returns both, or `null` when either read failed, which is logged: nothing is armed by a pass that cannot ask.
 */
function readOutsideArmLists({ repo, prs, run, log }: { repo: string; prs: OutsideArmPr[] | undefined; run?: (ghArgs: string[]) => string; log: (line: string) => void; }): OutsideArmLists | null {
  try {
    return readOutsideArmListsOrThrow({ repo, prs, run });
  } catch (cause) {
    log(`OUTSIDE-ARM: COULD NOT ASK -- ${cause instanceof Error ? cause.message : cause}. Nothing was armed this pass.`);
    return null;
  }
}

function readOutsideArmListsOrThrow({ repo, prs, run }: { repo: string; prs: OutsideArmPr[] | undefined; run?: (ghArgs: string[]) => string; }): OutsideArmLists {
  const listed = (prs ?? reads.readOutsideArmListed({ repo, limit: CANDIDATE_LIMIT, run })) as OutsideArmPr[];
  const nodes = reads.readOpenPullNodes({ repo, run });
  if (!Array.isArray(listed) || !Array.isArray(nodes)) throw new Error("a read did not return a list");
  const armedBy = new Map(nodes.map((node: { number: number | string; }) => [Number(node?.number), armedFromApi(node as Parameters<typeof armedFromApi>[0])]));
  return { listed, armedBy };
}

/**
 * Takes no arguments on purpose: a mistyped one would be discarded in silence and the default reported as success, so `refuseUnknownFlags` refuses it. A skip is never silent, and an arming failure does not end the loop, so one unarmable pull request cannot strand the rest. In outside mode it also refuses a fork's head, since the project's own jobs refuse it in their `if:` and this sweep has no such line.
 */
function main() {
  refuseUnknownFlags(["--outside-switches="], { entry: import.meta.url, command: "node packages/agent-org/src/pulls/auto-arm-sweep.ts" });
  process.exit(runSweep());
}

/**
 * One whole sweep of the repository `GITHUB_REPOSITORY` names, and the exit status it ends with (see {@link EXIT}). It does not end the process, so a test can call it.
 * @param argv the program's arguments, `--outside-switches=` among them
 */
export function runSweep(argv: string[] = process.argv): number {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) return cannotAsk("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to sweep.");
  const switchesPath = flagValue(argv, "outside-switches");
  if (isOutsideSwitchOff(repo, switchesPath)) return EXIT.DRAINED;
  const candidates = readCandidates(repo);
  if (candidates === null) return EXIT.CANNOT_ASK;
  return sweepCandidates({ repo, outside: switchesPath !== undefined, candidates });
}

function cannotAsk(line: string): number {
  console.error(line);
  return EXIT.CANNOT_ASK;
}

function isOutsideSwitchOff(repo: string, switchesPath: string | undefined): boolean {
  if (switchesPath === undefined || outsideArmOn(switchesPath)) return false;
  console.log(`SWEEP: outside.arm is off for ${repo} (${switchesPath}), so the outside home does nothing. The project's own sweep is unaffected.`);
  return true;
}

/** The unarmed pull requests of `repo`, or `null` when they could not be listed, which is said. */
function readCandidates(repo: string): string[] | null {
  try {
    return unarmedCandidates(readOpenPullRequests(repo));
  } catch (cause) {
    console.error(`CANNOT ASK: listing open PRs failed -- ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

function sweepCandidates({ repo, outside, candidates }: { repo: string; outside: boolean; candidates: string[]; }): number {
  if (candidates.length === 0) {
    console.log("SWEEP: every open non-draft PR against main is already armed.");
    return EXIT.DRAINED;
  }
  console.log(`SWEEP: ${candidates.length} unarmed: ${candidates.join(" ")}`);
  return exitStatusAfter(sweepEachCandidate({ repo, outside, candidates }));
}

function sweepEachCandidate({ repo, outside, candidates }: { repo: string; outside: boolean; candidates: string[]; }): string[] {
  const failed: string[] = [];
  for (const number of candidates) {
    sweepCandidate(number, { repo, outside, failed });
  }
  return failed;
}

function exitStatusAfter(failed: string[]): number {
  if (failed.length === 0) return EXIT.DRAINED;
  console.error(`SWEEP: could not arm ${failed.length}: ${failed.join(" ")}`);
  return EXIT.COULD_NOT_ARM;
}

/**
 * One candidate of the sweep: ask about it, skip it when a refusal or the outside switch holds it, and arm it, reading the arm back.
 * A pull request the sweep could not ask about or could not arm is pushed into `failed`, which is named, never counted as a skip. The sweep asks `arm-pr`'s refusal again, or it would arm on the same event what `arm-pr` just refused.
 * @param number the pull request's number, as the sweep lists it
 * @param given the sweep's settings for this run
 * @param given.repo the repository, as `owner/name`
 * @param given.outside whether the outside home is in charge, which also refuses a fork's head
 * @param given.failed the numbers that could not be asked about or armed, which this adds to
 */
function sweepCandidate(number: string, { repo, outside, failed }: { repo: string; outside: boolean; failed: string[]; }): void {
  const facts = readFactsOrReport({ number, repo, failed });
  if (facts === null || skipsForkHead({ number, repo, outside })) return;
  const { arm, reason } = decideAndWarn({ number, labels: facts.labels, checkRunCount: facts.checkRunCount });
  const refusal = arm ? refusalBeforeArming({ number, repo, author: facts.author, prBody: facts.prBody, run: trimmedRunOrOwn() }) : ({ kind: "clear" } as { kind: "clear" });
  if (shouldSkipIfHeld({ number, repo, arm, reason, refusal, failed })) return;
  armAndReport({ number, repo, reason, failed });
}

function readFactsOrReport({ number, repo, failed }: { number: string; repo: string; failed: string[]; }) {
  const facts = attempt(() => {
    const { labels, author, prBody, checkRunCount } = reads.readSweepFacts({ repo, number });
    return { labels, author, prBody, checkRunCount };
  });
  if (facts.ok) return facts.value;
  console.log(`SWEEP: #${number} COULD NOT ASK -- ${facts.error instanceof Error ? facts.error.message : facts.error}`);
  failed.push(number);
  return null;
}

function skipsForkHead({ number, repo, outside }: { number: string; repo: string; outside: boolean; }): boolean {
  if (!outside || reads.isCrossRepositoryPull({ repo, number }) === false) return false;
  console.log(`SWEEP: #${number} SKIPPED -- its head is in a fork, or whether it is was not read`);
  return true;
}

function armAndReport({ number, repo, reason, failed }: { number: string; repo: string; reason: string; failed: string[]; }): void {
  const armed = attempt(() => {
    reads.armPullAuto({ repo, number });
    return confirmArmed(number, repo);
  });
  if (!armed.ok) reportArmFailure({ number, repo, cause: armed.error, failed });
  else reportConfirmation({ number, reason, confirmed: armed.value, failed });
}

function reportConfirmation({ number, reason, confirmed, failed }: { number: string; reason: string; confirmed: boolean; failed: string[]; }): void {
  if (confirmed) {
    console.log(`SWEEP: #${number} ARMED -- ${reason}`);
    return;
  }
  console.log(`SWEEP: #${number} ARM CLAIMED BUT NOT CONFIRMED -- gh pr merge --auto did not throw, `
    + `but autoMergeRequest is still null and the PR is not merged after ${CONFIRM_ARMED_READS} reads`);
  failed.push(number);
}

function reportArmFailure({ number, repo, cause, failed }: { number: string; repo: string; cause: unknown; failed: string[]; }): void {
  const verdict = armFailureVerdict({ number, repo, cause });
  console.log(verdict.line);
  if (verdict.failed) failed.push(number);
}

/**
 * Did the arm actually take? Asked of the API, never inferred from `gh pr merge --auto` not throwing: `gh` can print "already queued to merge" to stderr and exit 0 without the mutation landing. The shell call not throwing is evidence the command was accepted, not that the mutation landed.
 * It is read as `auto_merge != null` or already merged. A fast main can land the pull request between the arm call and this read, the same race `mergedMeanwhile` answers for the mirror case, so a landed pull request counts as confirmed rather than forcing a read of a field a merged pull request may no longer carry.
 * @param number the pull request's number
 * @param repo the repository the pull request is in
 * @param deps the reads and waits, which a test replaces
 * @param deps.read reads whether the arm took, from the API
 * @param deps.sleep blocks between two reads
 * @param deps.log writes a line for each read that failed
 * @returns whether the arm took, as the API reports it
 */
export function confirmArmed(number: string, repo: string, { read = readArmed, sleep = sleepSync, log = console.log }: {
    read?: (number: string, repo: string) => boolean; sleep?: (ms: number) => void;
    log?: (line: string) => void;
} = {}): boolean {
  return hasReadSaidTrue({ number, repo, label: "confirm-armed", reads: CONFIRM_ARMED_READS,
    waitMs: CONFIRM_ARMED_WAIT_MS, waitFor: waitBetweenReads, read, sleep, log });
}

/**
 * The wait a test may shorten, and nothing else may. The tests of the whole sweep run it against a fake `gh` that never changes its answer, so no injected `sleep` reaches them, and each read would otherwise exhaust its retries in real time; they set this variable to `0` for the sweep they run. Production leaves it unset, and no shipped unit, workflow or script sets it (`sweep-wait-override.test.ts` reads them), so an unset or unreadable value is the real wait. A value that is not a whole number of milliseconds is ignored rather than guessed at, because a typo must not turn the race window into zero.
 * @param realMs the real wait, in milliseconds, used unless the variable is a whole number
 * @param env the environment the variable is read from
 */
export function waitBetweenReads(realMs: number, env: NodeJS.ProcessEnv = process.env) {
  const given = env[SWEEP_WAIT_ENV];
  return given !== undefined && /^\d+$/.test(given) ? Number(given) : realMs;
}

/**
 * One read of whether the arm took, from the API.
 * @param number the pull request's number
 * @param repo the repository the pull request is in
 */
function readArmed(number: string, repo: string) {
  return reads.isArmedPull({ repo, number });
}

/**
 * The arm call threw, and the state is read, never the exit code. `gh` exits non-zero for a merged pull request, an already-queued one, an unmergeable one and a network fault alike, so the message text cannot tell them apart; this asks the API.
 * Merged meanwhile is the ordinary case on a fast main: the candidate list is read at the top of a run, and on a main taking eight merges in half an hour a pull request can go green, arm itself and land before this line.
 * Armed meanwhile is the same race one step earlier, and it is what the candidate read's own fix cannot close: a pull request that arms between the list and the arm is still queued rather than merged, so `mergedMeanwhile` answers `false` for it. Fixing only the candidate read leaves that race; fixing only this leaves the sweep spending an arm call per queued pull request per run. Both, or neither is finished.
 * The cost is paid by the failing path only. A genuine failure costs two bounded re-reads rather than one, and both answers must be `false` before FAILED TO ARM is believed; a pull request that merged or armed meanwhile short-circuits on the first `true`.
 * @param given the pull request and the failure
 * @param given.number the pull request's number
 * @param given.repo the repository the pull request is in
 * @param given.cause the error the arm call threw
 * @param deps the reads that decide what happened, which a test replaces
 * @param deps.merged reads whether the pull request merged meanwhile
 * @param deps.armed reads whether it is armed or queued meanwhile
 * @returns the line to print, and whether the arm failed
 */
export function armFailureVerdict({ number, repo, cause }: { number: string; repo: string; cause: unknown; }, { merged = mergedMeanwhile, armed = confirmArmed }: { merged?: (n: string, r: string) => boolean; armed?: (n: string, r: string) => boolean; } = {}): { failed: boolean; line: string; } {
  if (merged(number, repo)) return { failed: false, line: mergedMeanwhileLine(number) };
  if (armed(number, repo)) return { failed: false, line: armedMeanwhileLine(number) };
  return { failed: true, line: `SWEEP: #${number} FAILED TO ARM -- ${cause instanceof Error ? cause.message : cause}` };
}

/**
 * Did this pull request merge between the candidate read and the arm? Asked of the API, never inferred from the failure's message: `gh pr merge --auto` exits non-zero for a merged pull request, an unmergeable one and a network fault alike.
 * It is asked more than once. The race is the `arm` job merging the very pull request this sweep listed, and one read at that instant can get the pre-merge answer. So a `false` is re-read, a bounded number of times with a named wait between, before it is believed.
 * Unreadable is not merged. A lookup that fails counts as `false`, so the caller reports FAILED TO ARM, which is the honest answer: not knowing why an arm failed is not the same as knowing it was harmless. The failure is printed with its cause, because a bare `catch` made "the lookup failed" and "not merged yet" the same line.
 * @param number the pull request's number
 * @param repo the repository the pull request is in
 * @param deps the reads and waits, which a test replaces
 * @param deps.read reads whether the pull request merged, from the API
 * @param deps.sleep blocks between two reads
 * @param deps.log writes a line for each read that failed
 * @returns whether it merged
 */
export function mergedMeanwhile(number: string, repo: string, { read = readMerged, sleep = sleepSync, log = console.log }: {
    read?: (number: string, repo: string) => boolean; sleep?: (ms: number) => void;
    log?: (line: string) => void;
} = {}): boolean {
  return hasReadSaidTrue({ number, repo, label: "merged-meanwhile", reads: MERGED_MEANWHILE_READS,
    waitMs: MERGED_MEANWHILE_WAIT_MS, waitFor: waitBetweenReads, read, sleep, log });
}

/**
 * One read of whether the pull request merged, from the API.
 * @param number the pull request's number
 * @param repo the repository the pull request is in
 */
function readMerged(number: string, repo: string) {
  return reads.isMergedPull({ repo, number });
}

/**
 * One read of the open pull requests against main, with every field `armedFromApi` decides on.
 * @param repo the repository, as `owner/name`
 */
function readOpenPullRequests(repo: string) {
  return reads.readOpenPullNodes({ repo });
}

/**
 * PURE. Which of these open pull requests does the sweep still have to arm?
 *
 * Split from the read for the same reason `armedFromApi` is -- so the rule is testable without a network,
 * and so a fourth armed state is added in ONE place. A draft is excluded here rather than in the query
 * because `isDraft` is the sweep's own precondition (`gh pr merge --auto` refuses a draft), not part of
 * what "armed" means.
 *
 * @param nodes the open pull requests as the read gives them, or `null`
 * @returns PR numbers as strings, in the order the API returned them
 */
export function unarmedCandidates(nodes: Array<{ number: number | string; isDraft?: boolean; } & Parameters<typeof armedFromApi>[0]> | null): string[] {
  return (nodes ?? [])
    .filter((pr) => pr && pr.isDraft !== true && !armedFromApi(pr))
    .map((pr) => String(pr.number));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
