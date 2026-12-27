// @ts-check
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
import { decideAndWarn, refusalBeforeArming, shouldSkipIfHeld } from "../auto-arm/sweep-decision.ts";
import { armedFromApi } from "./pr-armed-state.ts";
import { outsideArmOn } from "./arm-pr-program.ts";
import { delegates, trimmedRunOrOwn } from "../plugins/rows.ts";
import { attempt } from "../lib/attempt.ts";
import { armedMeanwhileLine, mergedMeanwhileLine, hasReadSaidTrue, sleepSync } from "../auto-arm/sweep-read-retries.ts";
import type { SweepCandidatesInput, SweepCandidateInput, ClearRefusal, ReadFactsInput, SkipForkHeadInput, ArmAndReportInput, ReportConfirmationInput, ReportArmFailureInput, SweepReadDependencies, ArmFailureInput, ArmFailureDependencies, ArmFailureVerdict, CandidateNode } from "./auto-arm-sweep.types.ts";
export { decideAndWarn, holdLookalikes, refusalBeforeArming, sweepDecision } from "../auto-arm/sweep-decision.ts";
export { armedFromApi } from "./pr-armed-state.ts";

const reads = delegates("openPullRequestsQueryArgs", "readOpenPullNodes", "isMergedPull", "isArmedPull", "readSweepFacts", "isCrossRepositoryPull", "readOutsideArmListed", "armedNodeOf", "armPullAuto");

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
 * The `gh` ARGUMENTS for one read of the open pull requests against main, with every field `armedFromApi` decides on. A second reader, the work gate, makes this exact read with its own `run`, so the query exists once. The field list is a limit, not decoration: without `mergeQueueEntry`, `armedFromApi` answers `false` for every pull request in the merge queue.
 */
export const { openPullRequestsQueryArgs: openPullRequestsQueryArguments } = reads;

/**
 * Takes no arguments on purpose: a mistyped one would be discarded in silence and the default reported as success, so `refuseUnknownFlags` refuses it. A skip is never silent, and an arming failure does not end the loop, so one unarmable pull request cannot strand the rest. In outside mode it also refuses a fork's head, since the project's own jobs refuse it in their `if:` and this sweep has no such line.
 */
export function main() {
  refuseUnknownFlags(["--outside-switches="], { entry: new URL("./auto-arm-sweep.ts", import.meta.url).href, command: "node packages/agent-org/src/pulls/auto-arm-sweep.ts" });
  process.exit(runSweep());
}

/**
 * One whole sweep of the repository `GITHUB_REPOSITORY` names, and the exit status it ends with (see {@link EXIT}). It does not end the process, so a test can call it.
 * @param argv the program's arguments, `--outside-switches=` among them
 */
export function runSweep(argv: string[] = process.argv): number {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) return cannotAsk("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to sweep.");
  const switchesPath = flagValue(argv, "outside-switches");
  if (isOutsideSwitchOff(repository, switchesPath)) return EXIT.DRAINED;
  const candidates = readCandidates(repository);
  if (candidates === null) return EXIT.CANNOT_ASK;
  return sweepCandidates({ repo: repository, outside: switchesPath !== undefined, candidates });
}

function cannotAsk(line: string): number {
  console.error(line);
  return EXIT.CANNOT_ASK;
}

function isOutsideSwitchOff(repository: string, switchesPath: string | undefined): boolean {
  if (switchesPath === undefined || outsideArmOn(switchesPath)) return false;
  console.log(`SWEEP: outside.arm is off for ${repository} (${switchesPath}), so the outside home does nothing. The project's own sweep is unaffected.`);
  return true;
}

/**
 * The unarmed pull requests of `repository`, or `null` when they could not be listed, which is said.
 * @param repository the repository whose open pull requests are listed
 */
function readCandidates(repository: string): string[] | null {
  try {
    return unarmedCandidates(readOpenPullRequests(repository));
  } catch (error) {
    console.error(`CANNOT ASK: listing open PRs failed -- ${Error.isError(error) ? error.message : error}`);
    return null;
  }
}

function sweepCandidates({ repo, outside, candidates }: SweepCandidatesInput): number {
  if (candidates.length === 0) {
    console.log("SWEEP: every open non-draft PR against main is already armed.");
    return EXIT.DRAINED;
  }
  console.log(`SWEEP: ${candidates.length} unarmed: ${candidates.join(" ")}`);
  return exitStatusAfter(sweepEachCandidate({ repo, outside, candidates }));
}

function sweepEachCandidate({ repo, outside, candidates }: SweepCandidatesInput): string[] {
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
function sweepCandidate(number: string, { repo, outside, failed }: SweepCandidateInput): void {
  const facts = readFactsOrReport({ number, repo, failed });
  if (facts === null || isForkHeadSkipped({ number, repo, outside })) return;
  const { arm, reason } = decideAndWarn({ number, labels: facts.labels, checkRunCount: facts.checkRunCount });
  const refusal = arm ? refusalBeforeArming({ number, repo, author: facts.author, prBody: facts.prBody, run: trimmedRunOrOwn() }) : ({ kind: "clear" } as ClearRefusal);
  if (shouldSkipIfHeld({ number, repo, arm, reason, refusal, failed })) return;
  armAndReport({ number, repo, reason, failed });
}

function readFactsOrReport({ number, repo, failed }: ReadFactsInput) {
  const facts = attempt(() => {
    const { labels, author, prBody, checkRunCount } = reads.readSweepFacts({ repo, number });
    return { labels, author, prBody, checkRunCount };
  });
  if (facts.ok) return facts.value;
  console.log(`SWEEP: #${number} COULD NOT ASK -- ${Error.isError(facts.error) ? facts.error.message : facts.error}`);
  failed.push(number);
  return null;
}

function isForkHeadSkipped({ number, repo, outside }: SkipForkHeadInput): boolean {
  if (!outside || reads.isCrossRepositoryPull({ repo, number }) === false) return false;
  console.log(`SWEEP: #${number} SKIPPED -- its head is in a fork, or whether it is was not read`);
  return true;
}

function armAndReport({ number, repo, reason, failed }: ArmAndReportInput): void {
  const armed = attempt(() => {
    reads.armPullAuto({ repo, number });
    return confirmArmed(number, repo);
  });
  if (armed.ok) {reportConfirmation({ number, reason, confirmed: armed.value, failed });}
  else {reportArmFailure({ number, repo, cause: armed.error, failed });}
}

function reportConfirmation({ number, reason, confirmed, failed }: ReportConfirmationInput): void {
  if (confirmed) {
    console.log(`SWEEP: #${number} ARMED -- ${reason}`);
    return;
  }
  console.log(`SWEEP: #${number} ARM CLAIMED BUT NOT CONFIRMED -- gh pr merge --auto did not throw, `
    + `but autoMergeRequest is still null and the PR is not merged after ${CONFIRM_ARMED_READS} reads`);
  failed.push(number);
}

function reportArmFailure({ number, repo, cause, failed }: ReportArmFailureInput): void {
  const verdict = armFailureVerdict({ number, repo, cause });
  console.log(verdict.line);
  if (verdict.failed) failed.push(number);
}

/**
 * Did the arm actually take? Asked of the API, never inferred from `gh pr merge --auto` not throwing: `gh` can print "already queued to merge" to stderr and exit 0 without the mutation landing. The shell call not throwing is evidence the command was accepted, not that the mutation landed.
 * It is read as `auto_merge != null` or already merged. A fast main can land the pull request between the arm call and this read, the same race `mergedMeanwhile` answers for the mirror case, so a landed pull request counts as confirmed rather than forcing a read of a field a merged pull request may no longer carry.
 * @param number the pull request's number
 * @param repository the repository the pull request is in
 * @param deps the reads and waits, which a test replaces
 * @param deps.read reads whether the arm took, from the API
 * @param deps.sleep blocks between two reads
 * @param deps.log writes a line for each read that failed
 * @returns whether the arm took, as the API reports it
 */
export function confirmArmed(number: string, repository: string, { read = readArmed, sleep = sleepSync, log = console.log }: SweepReadDependencies = {}): boolean {
  return hasReadSaidTrue({ number, repo: repository, label: "confirm-armed", reads: CONFIRM_ARMED_READS,
    waitMs: CONFIRM_ARMED_WAIT_MS, waitFor: waitBetweenReads, read, sleep, log });
}

/**
 * The wait a test may shorten, and nothing else may. The tests of the whole sweep run it against a fake `gh` that never changes its answer, so no injected `sleep` reaches them, and each read would otherwise exhaust its retries in real time; they set this variable to `0` for the sweep they run. Production leaves it unset, and no shipped unit, workflow or script sets it (`sweep-wait-override.test.ts` reads them), so an unset or unreadable value is the real wait. A value that is not a whole number of milliseconds is ignored rather than guessed at, because a typo must not turn the race window into zero.
 * @param realMs the real wait, in milliseconds, used unless the variable is a whole number
 * @param environment the environment the variable is read from
 */
export function waitBetweenReads(realMs: number, environment: NodeJS.ProcessEnv = process.env) {
  const given = environment[SWEEP_WAIT_ENV];
  return given !== undefined && /^\d+$/.test(given) ? Number(given) : realMs;
}

/**
 * One read of whether the arm took, from the API.
 * @param number the pull request's number
 * @param repository the repository the pull request is in
 */
function readArmed(number: string, repository: string) {
  return reads.isArmedPull({ repo: repository, number });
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
export function armFailureVerdict({ number, repo, cause }: ArmFailureInput, { merged = mergedMeanwhile, armed = confirmArmed }: ArmFailureDependencies = {}): ArmFailureVerdict {
  if (merged(number, repo)) return { failed: false, line: mergedMeanwhileLine(number) };
  if (armed(number, repo)) return { failed: false, line: armedMeanwhileLine(number) };
  return { failed: true, line: `SWEEP: #${number} FAILED TO ARM -- ${Error.isError(cause) ? cause.message : cause}` };
}

/**
 * Did this pull request merge between the candidate read and the arm? Asked of the API, never inferred from the failure's message: `gh pr merge --auto` exits non-zero for a merged pull request, an unmergeable one and a network fault alike.
 * It is asked more than once. The race is the `arm` job merging the very pull request this sweep listed, and one read at that instant can get the pre-merge answer. So a `false` is re-read, a bounded number of times with a named wait between, before it is believed.
 * Unreadable is not merged. A lookup that fails counts as `false`, so the caller reports FAILED TO ARM, which is the honest answer: not knowing why an arm failed is not the same as knowing it was harmless. The failure is printed with its cause, because a bare `catch` made "the lookup failed" and "not merged yet" the same line.
 * @param number the pull request's number
 * @param repository the repository the pull request is in
 * @param deps the reads and waits, which a test replaces
 * @param deps.read reads whether the pull request merged, from the API
 * @param deps.sleep blocks between two reads
 * @param deps.log writes a line for each read that failed
 * @returns whether it merged
 */
export function mergedMeanwhile(number: string, repository: string, { read = readMerged, sleep = sleepSync, log = console.log }: SweepReadDependencies = {}): boolean {
  return hasReadSaidTrue({ number, repo: repository, label: "merged-meanwhile", reads: MERGED_MEANWHILE_READS,
    waitMs: MERGED_MEANWHILE_WAIT_MS, waitFor: waitBetweenReads, read, sleep, log });
}

/**
 * One read of whether the pull request merged, from the API.
 * @param number the pull request's number
 * @param repository the repository the pull request is in
 */
function readMerged(number: string, repository: string) {
  return reads.isMergedPull({ repo: repository, number });
}

/**
 * One read of the open pull requests against main, with every field `armedFromApi` decides on.
 * @param repository the repository, as `owner/name`
 */
function readOpenPullRequests(repository: string) {
  return reads.readOpenPullNodes({ repo: repository });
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
export function unarmedCandidates(nodes: Array<CandidateNode & Parameters<typeof armedFromApi>[0]> | null): string[] {
  return (Array.isArray(nodes) ? nodes : [])
    .filter((pr) => pr && pr.isDraft !== true && !armedFromApi(pr))
    .map((pr) => String(pr.number));
}
