/**
 * module: the cancel of workflow runs that are still in progress (HEY-278, code host contract 4.17)
 *
 * GitHub refuses to rerun a run that has not completed, so a check that runs far too long is stopped first. A cancel stops the run's other jobs too; the rerun of its failed jobs (`rerunFailedChecks`) repeats the ones it cut and leaves the ones that passed.
 */
import { refusalLine, runsOf } from "./check-runs.ts";
import { type AsyncGh, GhFailure } from "./gh.ts";

/** Why GitHub would not cancel, in one line, from the failure `err`: its own words where `gh` printed them, since the first line of the failure is only the command. */
const reasonOf = (err: unknown): string => (err instanceof GhFailure ? err.stderr.split("\n").map((line) => line.trim()).find((line) => line !== "") : undefined) ?? refusalLine(err);

/** Cancels the runs `detailsUrls` name, each once, one at a time and in order, through `gh`. Answers why GitHub refused ({@link reasonOf}), which stops the rest, or null once it took them all. */
export async function cancelRunsAsync(detailsUrls: readonly string[], gh: AsyncGh): Promise<string | null> {
  try {
    for (const { repo, runId } of runsOf(detailsUrls)) await gh(["run", "cancel", String(runId), "-R", repo]);
    return null;
  } catch (err) {
    return reasonOf(err);
  }
}
