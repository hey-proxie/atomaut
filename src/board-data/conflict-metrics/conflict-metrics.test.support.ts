/** Test support: what the two `conflict-metrics` test files share. */
import { substituteCodeHost } from "../../plugins/active.ts";
import type { SinceRead } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import type { Seed } from "./conflict-metrics.test.types.ts";

export const SINCE = "2026-09-08T00:00:00.000Z";

/** The run `composeConflictMetrics` is handed: the fake code host acts on its own state, so one that is reached is a mistake. */
export const NO_RUN = (): string => { throw new Error("the fake code host answers from its world, never through the run it is handed"); };

/**
 * The fake code host in place with its rows WATCHED. `asks` are the windows the composition read, in order, as the code host was asked, and `runs` the run each of those reads was handed.
 * The fake host does not answer as GitHub does: the field names the connection yields, and how it orders rows it has updated, are exercised only where `board-report.ts` calls the live `conflictMetrics`.
 * The `gh` arguments of each window, and how GitHub's pages are read, are tested by the plugin's rows-since test.
 *
 * @param pulls the pull requests the world holds
 */
export function windowWorld(pulls: Seed[]) {
  const host = createFakeCodeHost();
  for (const seed of pulls) fakePull(host.rowsWorld, seed.number, { title: "fixture", ...seed });
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { runs: () => watched.calls.filter((call) => call.op === "readRowsSince").map((call) => call.request.run), asks: () => watched.calls.filter((call) => call.op === "readRowsSince").map((call) => call.request.ask as SinceRead) };
}
