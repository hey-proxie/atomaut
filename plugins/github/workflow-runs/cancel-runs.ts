/**
 * module: the cancel of workflow runs that are still in progress (HEY-278, code host contract 4.17)
 *
 * GitHub refuses to rerun a run that has not completed, so a check that runs far too long is stopped first. A cancel stops the run's other jobs too; the rerun of its failed jobs (`rerunFailedChecks`) repeats the ones it cut and leaves the ones that passed.
 */
import { refusalLine, runsOf } from "../checks/check-runs.ts";
import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import type { CancelledRun } from "./cancel-runs.types.ts";

/** Why GitHub would not cancel, in one line, from the failure `error`: its own words where `gh` printed them, since the first line of the failure is only the command. */
const reasonOf = (error: unknown): string => (error instanceof GhFailureError ? error.stderr.split("\n").map((line) => line.trim()).find((line) => line !== "") : undefined) ?? refusalLine(error);

/** Cancels the runs `detailsUrls` name, each once and in order, through `gh`. Every run is asked, since one that has ended meanwhile refuses and says nothing of the next. Answers the first refusal ({@link reasonOf}), or null once GitHub took them all. */
export async function cancelRunsAsync(detailsUrls: readonly string[], gh: AsyncGh): Promise<string | null> {
  const refusals: string[] = [];
  for (const run of runsOf(detailsUrls)) refusals.push(...(await refusalOf(run, gh)));
  return refusals[0] ?? null;
}

/** The refusal of the cancel of `run` through `gh`, in a list of its own, or none when GitHub took it. */
async function refusalOf(run: CancelledRun, gh: AsyncGh): Promise<string[]> {
  try {
    await gh(["run", "cancel", String(run.runId), "-R", run.repo]);
    return [];
  } catch (error) {
    return [reasonOf(error)];
  }
}
