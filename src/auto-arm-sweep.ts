#!/usr/bin/env node
// @ts-check
// command: arm auto-merge on open PRs that predate auto-arm.yml and were never armed
// ARM THE PRs `auto-arm.yml` STRUCTURALLY CANNOT SEE -- the ones that were already open. #344.
//
// `auto-arm.yml` triggers on `pull_request: [opened, ready_for_review]`. A PR that was already open when
// that workflow shipped (10:38Z, 2026-09-07) has no such event left to fire, so nothing ever armed it and
// nothing ever would. Measured at 11:35Z, four hours later:
//
//   [276, 183, 181, 172]   open, base main, not draft, autoMergeRequest = null
//
// #183 and #181 had been GREEN ON `gate` and unarmed since 01:39 and 01:27. `synchronize` would not have
// fixed it: a PR nobody pushes to produces no `synchronize` event any more than a second `opened`.
//
// ## Why this is not a scheduled sweep
//
// `board-liveness.test.ts` pins the measurement: GitHub disables scheduled workflows repository-wide after
// 60 days of inactivity, and `board-schedule-liveness.test.ts` records `board-report.yml` firing ZERO
// scheduled runs the day after it was added. An arming sweep on a cron fails by STOPPING SILENTLY, and its
// symptom -- PRs quietly not merging -- reads as workers being slow rather than as a dead trigger. Riding
// the `pull_request` trigger cannot have that fault: the event it needs is another PR being opened, which
// in this repo is the most frequent event there is (11 in the hour this was measured).
//
// ## The predicate is STRICTER than the `arm` job's, deliberately
//
// The `arm` job's population is a PR opened seconds ago: its head is current by construction and nobody is
// inside it yet, so "open, base main, not draft" is the whole question. This job's population is the
// opposite -- a PR that has been STANDING, long enough that what was true when it opened may not be now.
// Three of the four it was built for must not be armed on sight, each for a reason a machine can check:
//
//   NO CHECK RUNS (#172)   `merge-guard.ts`'s own headline: a required context that never ran is not a
//                          failing check, it is the ABSENCE of one, and it reads as CLEAN. Arming it is
//                          harmless (GitHub withholds), and REPORTING it is the useful act -- a PR nothing
//                          has ever tested is STRANDED, not slow, and needs a push, not patience.
//   HELD (#183)            it carries `session:worker-capture`. #266/#268's rule: on a PR the `session:`
//                          label IS the hold, and arming a PR somebody is working inside is the collision
//                          that rule was measured into existence by (#258, and #197's three
//                          double-dispatches before it).
//   BLOCKED (#181)         a 1,337-line move refused on its move-check by a person, and a green `gate`
//                          says nothing about that. There is no machine-checkable form of "somebody
//                          refused this", so it carries `blocked` -- ON THE PR, where its author can see
//                          the refusal, and NOT as a PR number hard-coded in a workflow. A number in a
//                          file is a fact stated twice with nothing comparing the copies, and it outlives
//                          its reason silently.
//
// Everything else is armed, on the same argument `auto-arm.yml` makes for arming at all: GitHub cannot
// complete a merge this arms without `gate`, and therefore `mergeSafety`, reporting green for the real,
// current head.
//
// ## It reports every PR it did NOT arm, and why
//
// A sweep that silently skips is a queue-drainer reporting success having drained nothing -- this
// repository's most-recorded defect, arriving in the one place whose whole job is to notice a stalled
// queue. Every skip prints its reason, and an arming FAILURE does not end the loop: failures are collected
// and the run exits non-zero naming them, so one unarmable PR cannot strand the rest.
//
// IT TAKES NO ARGUMENTS, AND THAT IS PRECISELY WHY IT IS GUARDED RATHER THAN SKIPPED.
//
// The first version of this comment said the opposite -- "no flag to mistype, so it is not an argv-reading
// module" -- and `cli-flags.test.ts` refused it: #164 widened that census to top-level `scripts/`, and a
// command with NO flags is exactly where a mistyped one is discarded in silence and the default reported
// as success. `check-preregistered-verdict.mjs` and `build-packages.mjs` both call it with an empty list
// for the same reason. An argument handed to this sweep means the caller wanted something other than
// "arm the standing queue", and running the sweep anyway would answer a question nobody asked.
//
// THE IMPORT IS RELATIVE, never `@a11ign/screenreader-fleet/cli-flags`. The package specifier resolves to
// `dist/cli-flags.ts`, so it needs `pnpm install` AND a build to have happened -- and this job deliberately has
// neither, only `actions/checkout`. #330 and #331 are what that circular bootstrap costs: a top-level
// workspace import in `build-packages.mjs` took `main` down, and every worktree symlinking `node_modules`
// to a sibling's inherited a stale `dist` and never saw it fail locally. `cli-flags.ts` itself imports
// only `node:path`, `node:fs` and `node:url`, so the relative form needs nothing installed.
//
// Exit codes are the contract:
//   0  the queue is drained -- everything armable was armed, and every skip was reported with its reason
//   1  at least one PR could not be armed. NAMED, never counted.
//   2  a lookup failed. INCONCLUSIVE, never "fine".
import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { armabilityOf, HOLD_PREFIX } from "./pr-hold-state.ts";
// A LEAF (no imports), so this job's `actions/checkout`-only bootstrap still resolves it.
import { PARITY } from "./review-attribution.ts";
import { SESSION_PREFIX, BLOCKED_LABEL } from "./project-vocabulary.ts";
// #2046: ONE PLACE DECIDES WHETHER A PR IS ARMED, the way `pr-hold-state.ts` above owns whether it is
// held. The rule was written here and `arm-pr.ts`'s refusal path did not call it, which is the third
// row of the same shape (#1729, #2004, #2046) -- so it moved out to a module with no imports, and this
// file is now one of its readers rather than its owner.
import { armedFromApi, armedReason } from "./pr-armed-state.ts";
// #3544: THE BLOCKER DECIDER IS `arm-pr`'s, IMPORTED -- a second copy is the one place the two doors could disagree about order.
import {
  announceBlocked, armDecision, outsideArmOn, runArmPr, EXIT as ARM_EXIT,
} from "./arm-pr.ts";
import { trimmedRunOrOwn } from "./plugins/rows.ts";
import { readyPullRequest } from "./ticket-port/outside-arm-calls.ts";
// agent-org#1501: `arm-pr`'s deliberate refusal, asked again here for the reason the authorship one is (#3254).
import { attempt } from "./lib/attempt.ts";
import { CONFIRM_ARMED_READS, armFailureVerdict, confirmArmed, reads, refusalBeforeArming } from "./auto-arm-sweep-reading.ts";
export { CONFIRM_ARMED_READS, CONFIRM_ARMED_WAIT_MS, MERGED_MEANWHILE_READS, MERGED_MEANWHILE_WAIT_MS, SWEEP_WAIT_ENV, armFailureVerdict, confirmArmed, mergedMeanwhile, refusalBeforeArming, waitBetweenReads } from "./auto-arm-sweep-reading.ts";

// RE-EXPORTED, NOT REDEFINED. `work-gate.ts` imports `armedFromApi` from this file and its own header
// reasons about the shape of that import graph -- `pr-armed-state.ts` is core's delegate to the code host now, so the property
// the gate states about itself still holds through this line.
export { armedFromApi };

export const EXIT = { DRAINED: 0, COULD_NOT_ARM: 1, CANNOT_ASK: 2 };

/**
 * THE CANDIDATE READ ASKS THE SAME QUESTION `armedFromApi` ANSWERS (#2004): open pull requests against `main`, with every field the armed rule decides on, in one GraphQL read (the code host's
 * `openPullRequestsQueryArgs` and `readOpenPullNodes`). The query moved into the GitHub plugin with the rule; the field list is not decoration: drop `mergeQueueEntry` from a copy and `armedFromApi`
 * silently answers `false` for every pull request sitting in the merge queue, which is the defect #2004 measured against #1999.
 *
 * The population this sweep has always had is the first 100 open ones, and the outside home reads the same 100 (`CANDIDATE_LIMIT`).
 */
const CANDIDATE_LIMIT = 100;

/**
 * The `gh` ARGUMENTS for one read of the open pull requests against main, with every field `armedFromApi` decides on, SPLIT FROM THE CALL for #1969 so a second reader (`work-gate.ts`, which injects its own
 * `run`) makes this exact read without a second copy of the QUERY. They are the code host's now, and this is the delegate.
 */
export const { openPullRequestsQueryArgs } = reads;

/**
 * agent-org#1573 (the outside home of arming, flag `outside.arm`, shipped OFF): WHAT A PULL REQUEST IS, TO THE ARMER THAT RUNS BESIDE THE PROJECT'S OWN ARMING JOB.
 * `labels` are names or `{ name }` objects (`gh pr list --json labels` gives the second); `armed` is {@link armedFromApi}'s answer, read apart because `gh pr list` has no merge-queue field.
 */
export type OutsideArmPr = { number: number; state?: string; isDraft?: boolean; baseRefName?: string; isCrossRepository?: boolean; reviewDecision?: string | null; labels?: Array<string | { name: string; }>; };
export type OutsideArmVerdict = { act: "arm" | "ready-and-arm" | "leave"; why: string; };

/** What one pass did, by pull request number. `failed` is a pull request the home tried to arm and could not: it is named, never counted. `cannotAsk` is a list that could not be read, which is INCONCLUSIVE and never "nothing to do". */
export type OutsideArmResult = { armed: number[]; readied: number[]; left: Array<{ number: number; why: string; }>; failed: number[]; cannotAsk: boolean; };

/**
 * agent-org#1573: ONE PASS OF THE OUTSIDE HOME OVER THE OPEN PULL REQUESTS OF `repo`, behind the flag. OFF OR UNREADABLE READS NOTHING AND WRITES NOTHING.
 * `prs` may be handed in by a caller that already holds the policy fields (the gate does); `armed` is read once, with the sweep's own query. A pull request the armed read did not
 * return is `null`, which {@link outsideArmVerdict} refuses. Each pull request is armed through `arm-pr`'s own command (`runArmPr`: the hold, authorship, ejection, blocker and
 * red-leg checks and the session label are all its), and `armed` is read back by the next pass, not trusted from an exit code (#1022).
 */
export function outsideArmPass({ repo, switchesPath, on = outsideArmOn(switchesPath), prs, run, log = console.log, lanes, arm = (number, say) => runArmPr({ argv: [`--pr=${number}`, `--repo=${repo}`], env: {}, run, sleep: () => "ok", log: say, error: say, lanes }) }: {
  repo: string; switchesPath: string; on?: boolean; prs?: OutsideArmPr[]; run?: (ghArgs: string[]) => string; log?: (line: string) => void;
  /** The project's lanes, handed to `arm-pr` as it is handed to it in a job. Omitted, `arm-pr` reads the home checkout's own file. */
  lanes?: { lanes: import("./lane-ownership.ts").Lane[]; } | null;
  /** `say` is where `arm-pr` writes its lines; the pass keeps them, so a refusal it made is named by the line `arm-pr` wrote, not by a guess. */
  arm?: (number: number, say: (line: string) => void) => number;
}): OutsideArmResult {
  const result: OutsideArmResult = { armed: [], readied: [], left: [], failed: [], cannotAsk: false };
  if (!on) return result;
  const lists = readOutsideArmLists({ repo, prs, run, log });
  if (lists === null) {
    result.cannotAsk = true;
    return result;
  }
  const { listed, armedBy } = lists;
  for (const pr of listed) {
    const verdict = outsideArmVerdict(pr, armedBy.get(Number(pr.number)) ?? null);
    if (verdict.act === "leave") result.left.push({ number: pr.number, why: verdict.why });
    else armOnePull({ repo, run, log, arm, result, pr, verdict });
  }
  return result;
}

type ArmOneBound = Readonly<{ repo: string; run: ((ghArgs: string[]) => string) | undefined; log: (line: string) => void; arm: (number: number, say: (line: string) => void) => number; result: OutsideArmResult; pr: OutsideArmPr; verdict: OutsideArmVerdict; }>;

function armOnePull(bound: ArmOneBound): void {
  const said: string[] = [];
  const sayArm = (line: string) => { said.push(line); bound.log(line); };
  const code = armAndRead(bound, sayArm);
  if (code === null) return;
  settleArm(bound, said, code);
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

// agent-org#1628: THE READY WRITE COMES BEFORE `arm-pr` CAN REFUSE, SO A REFUSAL LEAVES A DRAFT THE APPROVAL NEVER ASKED TO BE READY. What this pass readied it puts back to a draft
// whenever the pull request is not armed; a failed put-back is named, never swallowed. A pull request whose armed state is unknown (a failed read-back) is left as it is.
function restoreReady(bound: ArmOneBound): void {
  if (!bound.result.readied.includes(bound.pr.number)) return;
  const put = attempt(() => { readyPullRequest({ number: bound.pr.number, repo: bound.repo, run: bound.run, undo: true }); const at = bound.result.readied.indexOf(bound.pr.number); if (at >= 0) bound.result.readied.splice(at, 1); bound.log(`OUTSIDE-ARM: #${bound.pr.number} put back to a draft -- it was readied for an arm that did not happen`); });
  if (!put.ok) bound.log(`OUTSIDE-ARM: #${bound.pr.number} COULD NOT PUT BACK TO A DRAFT -- it stays ready and unarmed: ${put.error instanceof Error ? put.error.message : put.error}`);
}

// agent-org#1626: A NONZERO EXIT IS NOT "NOT ARMED". `arm-pr` exits 1 (the retired-session label refusal), 3 (ARMED_THEN_LABEL_FAILED) and 4 (JUMP_UNCONFIRMED) AFTER its arm write,
// so the pull request may be armed; exit 1 is also the authorship refusal BEFORE any write. Every exit is read back, and what GitHub says is what the pass reports.
function settleArm(bound: ArmOneBound, said: string[], code: number): void {
  const exited = code === ARM_EXIT.DONE ? "" : `arm-pr exited ${code}${said.length > 0 ? ` (${said[said.length - 1]})` : ""}`;
  const node = readBackNode(bound, exited); if (node === null) return;
  if (armedHereOf(node, said, bound.pr.number)) {
    bound.result.armed.push(bound.pr.number);
    bound.log(`OUTSIDE-ARM: #${bound.pr.number} ${bound.verdict.act === "ready-and-arm" ? "readied and " : ""}armed -- read back: ${armedReason(node)}${exited ? `. BUT ${exited}` : ""}`);
    return;
  }
  // Not armed on the read-back after a nonzero exit: the exit is the cause (a refusal before the write, or a failure that left nothing armed), and it is named with what GitHub says.
  restoreReady(bound);
  if (exited) { failArm(bound, `${exited}; read back: NOT ARMED`); return; }
  nameRefusal(bound, said);
}

// agent-org#1622: `arm-pr` exits DONE for a deliberate refusal as it does for an arm, so the exit code is not the answer. THE ANSWER IS THE READ-BACK, and a refusal is
// named by the line `arm-pr` wrote for it. Nothing here says "armed" without the read-back saying so.
function readBackNode(bound: ArmOneBound, exited: string): Parameters<typeof armedFromApi>[0] | null {
  try {
    return reads.armedNodeOf({ number: bound.pr.number, repo: bound.repo, run: bound.run });
  } catch (cause) {
    failArm(bound, `${exited || `arm-pr exited ${ARM_EXIT.DONE}`}, and the read-back could not say whether it took: ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

// A MERGED pull request reads as armed (`armedFromApi` counts the three states), but a merge this pass did not make is not an arm this pass made:
// it is named as settled below, and "armed" is said only when `arm-pr` said so too.
function armedHereOf(node: Parameters<typeof armedFromApi>[0], said: string[], number: number): boolean {
  return armedFromApi(node) && (node?.merged !== true || said.some((line) => line.startsWith(`arm-pr: armed #${number} -- `)));
}

function nameRefusal(bound: ArmOneBound, said: string[]): void {
  const refusal = said.find((line) => line.startsWith(`arm-pr: NOT arming #${bound.pr.number} -- `));
  if (refusal !== undefined) {
    bound.result.left.push({ number: bound.pr.number, why: refusal });
    bound.log(`OUTSIDE-ARM: #${bound.pr.number} NOT ARMED -- ${refusal}`);
    return;
  }
  failArm(bound, `arm-pr exited ${ARM_EXIT.DONE}, the read-back shows it is not armed, and arm-pr named no refusal for it`);
}

function failArm(bound: ArmOneBound, why: string): null {
  bound.result.failed.push(bound.pr.number);
  bound.log(`OUTSIDE-ARM: #${bound.pr.number} COULD NOT ARM -- ${why}`);
  return null;
}

/**
 * The two reads a pass decides on: the policy fields of each open pull request (`prs`, when the caller holds them) and the armed state of each.
 * @returns both, or `null` when either read failed, which is logged: nothing is armed by a pass that cannot ask.
 */
function readOutsideArmLists({ repo, prs, run, log }: { repo: string; prs: OutsideArmPr[] | undefined; run?: (ghArgs: string[]) => string; log: (line: string) => void; }): { listed: OutsideArmPr[]; armedBy: Map<number, boolean>; } | null {
  try {
    const listed = (prs ?? reads.readOutsideArmListed({ repo, limit: CANDIDATE_LIMIT, run })) as OutsideArmPr[];
    const nodes = reads.readOpenPullNodes({ repo, run });
    if (!Array.isArray(listed) || !Array.isArray(nodes)) throw new Error("a read did not return a list");
    const armedBy = new Map(nodes.map((node: { number: number | string; }) => [Number(node?.number), armedFromApi(node as Parameters<typeof armedFromApi>[0])]));
    return { listed, armedBy };
  } catch (cause) {
    log(`OUTSIDE-ARM: COULD NOT ASK -- ${cause instanceof Error ? cause.message : cause}. Nothing was armed this pass.`);
    return null;
  }
}

/**
 * PURE. WHAT THE HOME DOES WITH ONE PULL REQUEST, ON THE REFUSALS OF THE PROJECT'S `arm` AND `arm-approved` JOBS: not open, not against `main`, a head in a fork, held, already armed
 * (the second actor finds the work done and does nothing), and a draft is armed only when an approving review marks it ready first (`arm-approved`). A field the read did not carry is
 * a refusal, never a pass: absence is not proof that the head is the repository's own. The order is `arm-approved`'s, so a line in a log says the same thing from either actor.
 */
export function outsideArmVerdict(pr: OutsideArmPr, armed: boolean | null): OutsideArmVerdict {
  // agent-org#1622: an unread label list is not an unheld one (`armDecision` refuses null, and so does the job's own read). The pass says so before any write.
  if (!Array.isArray(pr.labels)) return { act: "leave", why: "its labels were not read" };
  const labels = pr.labels.map((label) => (typeof label === "string" ? label : label.name));
  if (pr.state !== undefined && pr.state !== "OPEN") return { act: "leave", why: `the pull request is ${pr.state}` };
  if (pr.baseRefName !== "main") return { act: "leave", why: `its base is ${pr.baseRefName ?? "unread"}, not main` };
  if (pr.isCrossRepository !== false) return { act: "leave", why: pr.isCrossRepository === true ? "its head is in a fork" : "whether its head is in a fork was not read" };
  const hold = armDecision(labels);
  if (!hold.arm) return { act: "leave", why: hold.reason };
  if (armed === null) return { act: "leave", why: "whether it is armed was not read" };
  if (armed) return { act: "leave", why: "already armed" };
  if (pr.isDraft !== true) return { act: "arm", why: "open, unheld, against main and not armed" };
  return pr.reviewDecision === "APPROVED"
    ? { act: "ready-and-arm", why: "an approved draft: ready it, then arm" }
    : { act: "leave", why: `a draft that is not approved (reviewDecision ${pr.reviewDecision || "empty"})` };
}

function main() {
  refuseUnknownFlags(["--outside-switches="], { entry: import.meta.url, command: "node packages/agent-org/src/auto-arm-sweep.ts" });

  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    console.error("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to sweep.");
    process.exit(EXIT.CANNOT_ASK);
  }
  // agent-org#1573: RUN FROM OUTSIDE THE PROJECT, the sweep acts only when the project's `decisions.json` switches `outside.arm` ON, and in that mode it also refuses a fork's head
  // (the project's own jobs refuse it in their `if:`; this sweep has no such line). Without the flag it is the sweep it has always been.
  const switchesPath = flagValue(process.argv, "outside-switches");
  const outside = switchesPath !== undefined;
  if (outside && !outsideArmOn(switchesPath)) {
    console.log(`SWEEP: outside.arm is off for ${repo} (${switchesPath}), so the outside home does nothing. The project's own sweep is unaffected.`);
    process.exit(EXIT.DRAINED);
  }

  let candidates;
  try {
    candidates = unarmedCandidates(readOpenPullRequests(repo));
  } catch (cause) {
    console.error(`CANNOT ASK: listing open PRs failed -- ${cause instanceof Error ? cause.message : cause}`);
    process.exit(EXIT.CANNOT_ASK);
  }

  if (candidates.length === 0) {
    console.log("SWEEP: every open non-draft PR against main is already armed.");
    process.exit(EXIT.DRAINED);
  }
  console.log(`SWEEP: ${candidates.length} unarmed: ${candidates.join(" ")}`);

  const failed: string[] = [];
  for (const number of candidates) {
    sweepCandidate(number, { repo, outside, failed });
  }

  if (failed.length > 0) {
    console.error(`SWEEP: could not arm ${failed.length}: ${failed.join(" ")}`);
    process.exit(EXIT.COULD_NOT_ARM);
  }
  process.exit(EXIT.DRAINED);
}

/**
 * One candidate of the sweep: ask about it, skip it when a refusal or the outside switch holds it, and arm it, reading the arm back.
 * A pull request the sweep could not ask about or could not arm is pushed into `failed`, which is named, never counted as a skip.
 */
function sweepCandidate(number: string, { repo, outside, failed }: { repo: string; outside: boolean; failed: string[]; }): void {
  let labels, checkRunCount, author, prBody;
  try {
    ({ labels, author, prBody, checkRunCount } = reads.readSweepFacts({ repo, number }));
  } catch (cause) {
    // A PR we could not ASK about is not a PR we may arm, and it is not a clean skip either.
    console.log(`SWEEP: #${number} COULD NOT ASK -- ${cause instanceof Error ? cause.message : cause}`);
    failed.push(number);
    return;
  }

  if (outside && reads.isCrossRepositoryPull({ repo, number }) !== false) {
    console.log(`SWEEP: #${number} SKIPPED -- its head is in a fork, or whether it is was not read`);
    return;
  }
  const { arm, reason } = decideAndWarn({ number, labels, checkRunCount });
  // #3254: `arm-pr`'s refusal, asked again here, or this sweep would arm on the same event what `arm-pr` just refused.
  const refusal = arm ? refusalBeforeArming({ number, repo, author, prBody, run: trimmedRunOrOwn() }) : ({ kind: "clear" } as { kind: "clear" });
  if (refusal.kind !== "clear") {
    console.log(`SWEEP: #${number} SKIPPED -- ${refusal.why}`);
    if (refusal.kind === "open-blocker" || refusal.kind === "cross-repo-red") announceBlocked({ number, repo, verdict: refusal, error: console.error });
    else if (refusal.kind === "deliberate") announceBlocked({ number, repo, verdict: { why: refusal.why, deliberate: true }, error: console.error });
    if (refusal.kind === "cannot-ask") failed.push(number);
    return;
  }
  if (!arm) {
    console.log(`SWEEP: #${number} SKIPPED -- ${reason}`);
    return;
  }

  try {
    reads.armPullAuto({ repo, number });
    // NOT THROWING IS NOT ARMED (#1729). `gh` can print "already queued to merge" to stderr and still
    // exit 0 without the mutation landing -- read `autoMergeRequest` back before believing it.
    if (confirmArmed(number, repo)) {
      console.log(`SWEEP: #${number} ARMED -- ${reason}`);
    } else {
      console.log(`SWEEP: #${number} ARM CLAIMED BUT NOT CONFIRMED -- gh pr merge --auto did not throw, `
        + `but autoMergeRequest is still null and the PR is not merged after ${CONFIRM_ARMED_READS} reads`);
      failed.push(number);
    }
  } catch (cause) {
    // WHY IT THREW IS ASKED OF THE API, never inferred from the exit code -- see `armFailureVerdict`.
    const verdict = armFailureVerdict({ number, repo, cause });
    console.log(verdict.line);
    if (verdict.failed) failed.push(number);
  }
}

/**
 * #1595: the decision for one PR, with a warning printed for each hold lookalike FIRST. The warnings never change
 * the answer: this returns `sweepDecision`'s own result, so a lookalike on a green, unheld PR still arms.
 *
 * @param [io]
 * @param io.number the string or number
 * @param io.labels the list of string
 * @param io.checkRunCount the number
 * @returns
 */
export function decideAndWarn({ number, labels, checkRunCount }: { number: string | number; labels: string[]; checkRunCount: number; }, { log = console.log }: { log?: (line: string) => void; } = {}): { arm: boolean; reason: string; } {
  for (const label of holdLookalikes(labels)) {
    const why = label.startsWith(SESSION_PREFIX)
      ? `a \`${SESSION_PREFIX}\` label is OWNERSHIP, not a hold, since 2026-09-09`
      : "no code reads it";
    log(`SWEEP: #${number} carries \`${label}\`, which looks like a hold but is not one (${why}) -- a hold is `
      + `\`pnpm run pr:hold ${number} --session=<name>\` (\`${HOLD_PREFIX}<name>\`)`);
  }
  return sweepDecision({ labels, checkRunCount });
}

/**
 * #1595: LABELS THAT LOOK LIKE A HOLD AND ARE NOT ONE.
 *
 * On 2026-09-14 #1592 carried a hand-added `pr:hold` and auto-merge switched off; this sweep armed it at 12:33:24Z
 * and it merged eleven seconds later. The sweep was right -- `pr:hold` is the NAME of the command that writes a
 * hold, not a hold -- and silent, so the person who added it believed the PR was held until it merged. `session:`
 * is on the list because it was the hold label until 2026-09-09 and is ownership now. Warning only: the ONE hold
 * spelling is `HOLD_PREFIX`, and a second spelling that also refused would be the fact stated twice again.
 *
 * @returns the lookalikes, in the PR's own label order
 */
export function holdLookalikes(labels: string[]): string[] {
  return labels.filter((label) => !label.startsWith(HOLD_PREFIX)
    && (["pr:hold", "hold", "held"].includes(label.toLowerCase()) || label.startsWith(SESSION_PREFIX)));
}

/**
 * MAY AN UNATTENDED SWEEP ARM THIS PR? -- the whole decision, as one pure function.
 *
 * Separated from the `gh` calls so it can be driven with real shapes rather than asserted against the
 * text of a shell script. A guard whose expectations are scraped out of the source it is testing is this
 * repository's own recorded defect (`SIGNAL_TYPES`, the `sweepLog` regex) -- both passed having examined
 * nothing.
 *
 * `parity` is `review-attribution.ts`'s own answer for the review that would arm this PR (#2195), and ONLY
 * `violation` refuses. `correct`, absent and `unobservable` all arm: `unobservable` is deliberate, because it
 * was every review's answer before attribution recorded and refusing on it would stop the queue rather than
 * the defect. #2079 was armed on an off-parity approval and the parity owner's refusal landed 61s later.
 * `parityOwner` and `reviewedBy` only make the refusal say WHO -- the author needs both to re-prompt.
 *
 * @returns
 */
export function sweepDecision({ labels, checkRunCount, holdReason = null, parity, parityOwner, reviewedBy = [] }: {
        labels: string[]; checkRunCount: number; holdReason?: string | null; parity?: string;
        parityOwner?: string; reviewedBy?: string[];
    }): { arm: boolean; reason: string; } {
  if (labels.includes(BLOCKED_LABEL)) {
    return { arm: false, reason: `labelled \`${BLOCKED_LABEL}\` -- a person refused this one, and a green \`gate\` does not answer that` };
  }
  // ONE PLACE DECIDES WHETHER A PR IS HELD (#645). This was written here and NOT in `auto-arm.yml`'s
  // per-PR `arm` job, so a held PR was refused by the sweep and re-armed by its own next event -- the
  // fact-stated-twice shape, with only one copy correct. Both callers now read `pr-hold-state.ts`.
  const held = armabilityOf({ labels, holdReason });
  if (!held.arm) return held;
  if (parity === PARITY.violation) return { arm: false, reason: parityViolationReason({ parityOwner, reviewedBy }) };
  if (checkRunCount === 0) {
    return {
      arm: false,
      reason: "NO CHECK RUNS EXIST for its head -- not one, ever. Nothing has tested this code; push to the "
        + "branch to trigger `ci.yml`. This is STRANDED, not slow",
    };
  }
  return { arm: true, reason: `${checkRunCount} check run(s) on its head` };
}

/**
 * WHY AN OFF-PARITY REVIEW DOES NOT ARM, saying by whom and who should have (#2195). A bare "refused" costs the
 * author the re-prompt this refusal exists to make possible. Names are optional so a caller that knows only
 * the verdict still gets a reason that says what rule was broken.
 */
function parityViolationReason({ parityOwner, reviewedBy }: { parityOwner?: string; reviewedBy: string[]; }) {
  const by = reviewedBy.length > 0 ? reviewedBy.map((s) => `\`${s}\``).join(", ") : "a session other than its parity owner";
  const owner = parityOwner ? `\`${parityOwner}\`` : "its parity owner";
  return `reviewed off parity -- by ${by}, and the parity rule gives this PR to ${owner}. Arming now would queue it before `
    + `${owner}'s verdict can stop it (#2079); prompt ${owner} for a verdict at this head`;
}

/** One read of the open pull requests against main, with every field `armedFromApi` decides on. @param {string} repo */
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
 * @returns PR numbers as strings, in the order the API returned them
 */
export function unarmedCandidates(nodes: Array<{ number: number | string; isDraft?: boolean; } & Parameters<typeof armedFromApi>[0]> | null): string[] {
  return (nodes ?? [])
    .filter((pr) => pr && pr.isDraft !== true && !armedFromApi(pr))
    .map((pr) => String(pr.number));
}

// The same entry guard `merge-guard.ts` uses: a bare `file://` + argv[1] comparison misreads a path
// with a space in it and a symlinked checkout, and reports the module as "imported, not run".
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
