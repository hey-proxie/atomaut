#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: refuse to file a backlog row via `gh issue create` when its body is missing a required section, or board/label it wrong -- see #844's own addition below for the second half
/**
 * The label lands last, after the Status is set, because a `ready` label on an item with no Status makes `moveProjectStatus`'s pre-write snapshot refuse the filing; the lane label follows the same order.
 * A `Filed-by:` line goes in the body and never a label, because a label means claimed and a second label for filing would put two meanings in one namespace.
 * The required sections are checked here because the issue form applies only in the web UI, which `gh issue create --body` bypasses.
 * The body check is `missingTemplateFields` from `row-claim/template-fields-rule.ts`, unchanged and never a second rule, so a body that would fail `row-claim claim` cannot be filed.
 * Refusal happens at filing, not only at claiming, so the cost lands on whoever holds the context and not on whoever picks the row up later.
 * Lane labels come from `loadLanes` and `inLane`, the functions `lane-ownership.ts` owns, so the rule cannot drift from the guard that refuses the branch; a missing or malformed lane file refuses the filing.
 * A Region touching two lanes gets both labels, never one picked silently, and a Region touching none gets `lane:any`, a real answer and not a fallback.
 * Backfilling pre-existing rows is out of scope, so this reaches only rows filed from here on.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { fetchLabels as fetchIssueLabels } from "./row-claim.ts";
import { launchGate } from "./board/board-snapshot-scope.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { loadLanes } from "./ownership/lane-ownership.ts";
import { DISTINCT_FROM_FLAG, duplicateRowCheck, type DuplicateCheck } from "./duplicate-row.ts";
import { homeHostConfig, primarySettingsOf, stateEntryPath } from "./host/host-config.ts";
import type { HostConfig } from "./host/host-config.types.ts";
import { ALLOW_SAME_TITLE_FLAG, KIND_FLAG, KNOWN_GH_ISSUE_CREATE_FLAGS, READY_FLAG, ROADMAP_FLAG, TRACKER_FLAG, bodyFromArgv, defaultRun, titleFromArgv } from "./row-file/issue-body-and-region-checks.ts";
import { fetchIssueBoardStatus } from "./row-file/title-kind-and-label-refusals.ts";
import { BOARD_FLAG, PROMOTE_FLAG, boardArgvRefusal, boardExisting, chooseTracker, createIssue, ensureLabelsOn, moveTrackerStatus, promoteAndReviewRow } from "./row-file/roadmap-and-milestone-checks.ts";

/**
 * The discovery guard in `cli-flags.test.ts` requires every file that reads argv to call `refuseUnknownFlags`, and this file is not exempt.
 * Known flags are `gh issue create`'s own list, so a new `gh` flag is refused by name rather than passed through; values are never checked.
 * Routing reads a flag's presence, not its value, so a bad `--promote=` reaches `promoteRow`'s own refusal, and `--board=` is checked first because it takes an existing number and a lane.
 * `--session=` is the flag `row-claim` uses too, so a session states its identity in one place.
 */
async function main() {
  refuseUnknownRowFileFlags();
  if (launchGate("row-file")) {
    process.exitCode = 1;
    return;
  }
  const argv = process.argv.slice(2);
  const present = (flag: string) => argv.some((a) => a.startsWith(flag));
  if (present(BOARD_FLAG)) process.exitCode = boardRow(argv);
  else if (present(PROMOTE_FLAG)) process.exitCode = await promoteAndReviewRow(argv);
  else process.exitCode = (await semanticDuplicateExit(argv)) ?? createIssue(argv);
}

function refuseUnknownRowFileFlags(): void {
  refuseUnknownFlags([...KNOWN_GH_ISSUE_CREATE_FLAGS, "--session=", READY_FLAG, PROMOTE_FLAG, BOARD_FLAG, "--lane=", TRACKER_FLAG, ROADMAP_FLAG, KIND_FLAG, `${KIND_FLAG}=`, ALLOW_SAME_TITLE_FLAG, DISTINCT_FROM_FLAG],
    { entry: import.meta.url, command: "pnpm run row-file" });
}

/**
 * It runs before `createIssue` because it asks a provider over the network and `createIssue` is synchronous.
 * A machine with no host declaration declares no provider, so the optional check is simply absent.
 * `.agent-org/decisions.json` is the primary project's settings, not a worktree's, so the check reads the primary's.
 * @param argv the command-line arguments of the filing
 * @returns the exit code of a refusal, else null
 */
async function semanticDuplicateExit(argv: string[]): Promise<number | null> {
  const title = titleFromArgv(argv);
  const body = bodyFromArgv(argv);
  if (title === null || body === null) return null;
  const chosen = chooseTracker(argv, body, homeProjectDeclaration());
  if ("refusal" in chosen) return null;
  const host = homeHostOrNull();
  if (host === null) return null;
  const projectDir = primarySettingsOf(host) ?? process.cwd();
  const check = await duplicateRowCheck({ argv, title, body, repo: chosen.tracker.repo, host, projectDir, ledgerPath: stateEntryPath("wake-ledger") });
  return reportDuplicateCheck(check);
}

function homeHostOrNull(): Readonly<HostConfig> | null {
  try {
    return homeHostConfig();
  } catch {
    return null;
  }
}

function reportDuplicateCheck(check: DuplicateCheck): number | null {
  for (const warning of check.warnings) process.stderr.write(`${warning}\n`);
  if (check.refusal === null) return null;
  process.stderr.write(`${check.refusal}\n`);
  return 1;
}

/**
 * The CLI's board path. Exit 1 is refused with nothing changed; exit 2 is written and not confirmed (`promoteRow`'s own two codes); exit 0 is boarded or already boarded, which the line says.
 * @param argv the command-line arguments after the program name
 * @param deps the seams that replace the real GitHub and lane reads and writes, each defaulting to the real one
 * @param deps.run runs a `gh` command and returns its output
 * @param deps.fetchBoardStatus reads the Status an issue has on the project board
 * @param deps.fetchLabels reads an issue's labels
 * @param deps.moveStatus moves an issue to a Status on the project board
 * @param deps.ensureLabels adds the labels an issue needs
 * @param deps.loadLanesConfig loads the lane-ownership file
 * @returns the process exit code
 */
export function boardRow(argv: string[], deps: {
    run?: typeof defaultRun; fetchBoardStatus?: typeof fetchIssueBoardStatus;
    fetchLabels?: typeof fetchIssueLabels; moveStatus?: typeof moveTrackerStatus;
    ensureLabels?: typeof ensureLabelsOn; loadLanesConfig?: typeof loadLanes;
} = {}): number {
  const merged = { run: defaultRun, fetchBoardStatus: fetchIssueBoardStatus, fetchLabels: fetchIssueLabels,
    moveStatus: moveTrackerStatus, ensureLabels: ensureLabelsOn, loadLanesConfig: loadLanes, ...deps };
  return printBoardResult(boardResultOf(argv, merged));
}

function boardResultOf(argv: string[], merged: Parameters<typeof boardExisting>[1]): ReturnType<typeof boardExisting> {
  const stray = boardArgvRefusal(argv);
  return stray ? { ok: false, code: 1, message: stray } : boardExisting(argv, merged);
}

function printBoardResult(result: ReturnType<typeof boardExisting>): number {
  if (!result.ok) {
    process.stderr.write(`${result.message}\n`);
    return (result.code as number);
  }
  process.stdout.write(`${result.message}\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main().catch((error) => {
    process.stderr.write(`row-file: failed before anything was filed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
