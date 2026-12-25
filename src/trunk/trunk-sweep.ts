#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: sweep main for a gate failure while GITHUB_TOKEN-authored merges suppress every triggering event
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";
import type { MainTip, SweepSay } from "./trunk-sweep.types.ts";

/** The exit codes the sweep ends with: a lookup that failed is CANNOT_ASK, which is inconclusive and never read as fine. */
export const EXIT = { DONE: 0, COULD_NOT_TRIGGER: 1, CANNOT_ASK: 2 };

/**
 * The code host's own runner: `gh` as this process's account, with its stderr let through.
 *
 * @param commandArguments the arguments to `gh`
 */
const run: RowsRun = (commandArguments) => rows().runnerWith({})(commandArguments);

export function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/trunk/trunk-sweep.ts" });

  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) {
    console.error("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to sweep.");
    process.exit(EXIT.CANNOT_ASK);
  }

  process.exit(sweepTrunk(repository, { out: (line) => console.log(line), err: (line) => console.error(line) }));
}

/**
 * One sweep of `repository`'s trunk, and the exit code it ends with: read the tip of `main` and its check runs, and dispatch `trunk.yml` when the tip carries none.
 * A merge that GITHUB_TOKEN completes fires no `push` or `pull_request` event, so `trunk.yml` may never have run for the tip; this dispatches it.
 * The dispatch names no ref, so it runs against the default branch, which is `main`.
 *
 * @param repository the repository to sweep, as `owner/name`
 * @param say where the sweep's lines go
 */
export function sweepTrunk(repository: string, say: SweepSay): number {
  const tip = readMainTip(repository);
  if ("failure" in tip) {
    say.err(tip.failure);
    return EXIT.CANNOT_ASK;
  }

  if (!needsGateSweep(tip.count)) {
    say.out(`TRUNK-SWEEP: main's tip (${tip.sha}) already carries ${tip.count} check run(s) -- nothing to do.`);
    return EXIT.DONE;
  }
  return triggerTrunk(repository, say, tip.sha);
}

function readMainTip(repository: string): MainTip {
  try {
    const sha = rows().mainShaOf({ repo: repository, run });
    return { sha, count: rows().checkRunTotalOf({ repo: repository, sha, run }) };
  } catch (error) {
    return { failure: `CANNOT ASK: reading main's tip or its check runs failed -- `
      + `${Error.isError(error) ? error.message : error}` };
  }
}

function triggerTrunk(repository: string, say: SweepSay, sha: string): number {
  say.out(`TRUNK-SWEEP: main's tip (${sha}) carries ZERO check runs -- triggering trunk.yml.`);
  const failure = dispatchTrunkOrFailure(repository);
  if (failure !== undefined) {
    say.err(failure);
    return EXIT.COULD_NOT_TRIGGER;
  }
  say.out("TRUNK-SWEEP: triggered.");
  return EXIT.DONE;
}

function dispatchTrunkOrFailure(repository: string): string | undefined {
  try {
    rows().dispatchWorkflow({ repo: repository, workflow: "trunk.yml", run });
    return undefined;
  } catch (error) {
    return `TRUNK-SWEEP: could not trigger trunk.yml -- `
      + `${Error.isError(error) ? error.message : error}`;
  }
}

/**
 * PURE. Does main's tip need a gate run triggered for it?
 *
 * @param checkRunCount the check runs on main's tip
 */
export function needsGateSweep(checkRunCount: number): boolean {
  return checkRunCount === 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
