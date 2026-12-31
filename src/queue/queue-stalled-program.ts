// @ts-check
/**
 * The entry guard compares realpaths, since a bare file:// comparison misreads a path with a space in it or a symlinked checkout.
 */
import { execFileSync } from "node:child_process";

import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../plugins/rows.ts";
import { outsideArmOn } from "../pulls/arm-pr-program.ts";
import type { FindingSinks } from "./queue-stalled.types.ts";
import { printSummary, reportExaminedPr } from "./queue-stalled-program/finding-lines.ts";
import { examinePr } from "./queue-stalled-program/pr-examination.ts";

/**
 * A lookup that failed exits CANNOT_ASK, which is inconclusive and never read as fine.
 */
export const EXIT = { EXAMINED: 0, CANNOT_ASK: 2 };

/**
 * The code host's own runner: `gh` as this process's account, with its stderr let through and its answer trimmed.
 *
 * @param commandArguments the arguments to `gh`
 */
const gh: RowsRun = (commandArguments) => rows().runnerWith({})(commandArguments).trim();

/**
 * The report reads and reports: the flag only decides whether the copy run from outside the project exists, which is made only when the project's `decisions.json` switches `outside.arm` on.
 */
export function main(): number {
  refuseUnknownFlags(["--outside-switches="], { entry: new URL("queue-stalled.ts", import.meta.url).href, command: "node packages/agent-org/src/queue/queue-stalled.ts" });
  if (saysOutsideArmOff(flagValue(process.argv, "outside-switches"))) return EXIT.EXAMINED;
  const repository = repositoryFromEnvironmentOrExit();
  const prs = listOpenPullsOrExit(repository);
  fetchBranchTipsOrExit();
  const now = Date.now();
  const sinks: FindingSinks = { stalled: [], superseded: [], neverScheduled: [] };
  for (const pr of prs) reportExaminedPr(examinePr(pr, now), sinks);
  printSummary(sinks);
  return EXIT.EXAMINED;
}

function saysOutsideArmOff(switchesPath: string | undefined): boolean {
  if (switchesPath === undefined || outsideArmOn(switchesPath)) {
    return false;
  }

  console.log(`QUEUE: outside.arm is off (${switchesPath}), so the outside home examines nothing. The project's own report is unaffected.`);
  return true;
}

function repositoryFromEnvironmentOrExit(): string {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) {
    throw new CommandStopError("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to examine.", EXIT.CANNOT_ASK);
  }
  return repository;
}

function listOpenPullsOrExit(repository: string) {
  try {
    return rows().openMainPullRollupsOf({ repo: repository, run: gh });
  } catch (error) {
    throw new CommandStopError(`CANNOT ASK: listing open PRs failed -- ${Error.isError(error) ? error.message : error}`, EXIT.CANNOT_ASK, { cause: error });
  }
}

function fetchBranchTipsOrExit() {
  try {
    execFileSync("git", ["fetch", "origin", "--quiet", "+refs/heads/*:refs/remotes/origin/*"],
      { stdio: "pipe", env: sandboxGitEnvironment() });
  } catch (error) {
    throw new CommandStopError(`CANNOT ASK: fetching branch tips failed -- ${Error.isError(error) ? error.message : error}`, EXIT.CANNOT_ASK, { cause: error });
  }
}
