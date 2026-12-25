// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: classify every /tmp entry this host leaks, and remove only the ones an authority calls dead
import { existsSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { queueFor, topEntries } from "./prune-tmp/candidate-paths.ts";
import type { Family } from "./prune-tmp/family-names.ts";
import type { PruneDeps as PruneDependencies } from "./prune-tmp/run-options.ts";
import { formatAppliedReport, formatDryRunReport, type PruneReport } from "./prune-tmp/report-text.ts";
import { startRun, sweepAll } from "./prune-tmp/sweep-run.ts";

export { ACTIVITY_WINDOW_MS, FIXTURE_WINDOW_MS, MAX_EXAMINED_PER_RUN, MAX_REMOVALS_PER_RUN, MAX_RUN_MS, PAUSE_BETWEEN_REMOVALS_MS, RemovalBudget } from "./prune-tmp/run-options.ts";
export { agedFamilyOf, DOOMED_PREFIX, FIXTURE_PREFIXES, familyOf, REVIEW_PREFIXES, SCRATCHPAD_ROOT } from "./prune-tmp/family-names.ts";
export type { Family } from "./prune-tmp/family-names.ts";
export { newestMtimeMs } from "./prune-tmp/entry-age-and-owner.ts";
export type { PathStatus } from "./prune-tmp/entry-age-and-owner.ts";
export { heldEntries, processStrings, selfSessions } from "./prune-tmp/process-holds.ts";
export { openPullRequests } from "./prune-tmp/open-pull-requests.ts";
export { classifyEntry } from "./prune-tmp/verdicts.ts";
export type { Authorities, Verdict } from "./prune-tmp/verdicts.ts";
export { removeFromLeaves, removePath } from "./prune-tmp/tree-removal.ts";
export { formatAppliedReport, formatDryRunReport } from "./prune-tmp/report-text.ts";
export type { PruneReport } from "./prune-tmp/report-text.ts";
export { agedPaths, doomedPaths, fixturePaths, sweepablePaths } from "./prune-tmp/candidate-paths.ts";

/**
 * A command named like a report is run to look at, on a host with live sessions, so the default is the listing.
 * The review and scratchpad families get no timer until their named list has been announced one cycle first.
 * A test fixture is made by this repository's own tests, so nobody's current work lives in one, and an aged entry is cold by the same reading.
 * The timer runs it every minute at `Nice=19` with idle I/O, and the same gentle code clears the existing pile over its first runs, not a one-off script.
 */
async function main() {
  refuseUnknownFlags(["--apply", "--tmp", "--fixtures-only", "--timer"],
    { entry: import.meta.url, command: "node packages/agent-org/src/prune-tmp.ts" });
  const isDryRun = !process.argv.includes("--apply");
  const temporaryRoot = process.argv.find((a) => a.startsWith("--tmp="))?.slice("--tmp=".length) ?? "/tmp";
  if (!existsSync(temporaryRoot)) throw new Error(`prune-tmp: ${temporaryRoot} does not exist -- nothing was read or written`);
  const families = cliFamilies(process.argv);
  const report = pruneTemporary(temporaryRoot, { dryRun: isDryRun, families });
  process.stdout.write((isDryRun ? formatDryRunReport(report) : formatAppliedReport(report)) + "\n");
}

/**
 * The families a run walks. `--timer` is the minute timer's set (A11-348): the fixtures, the trees a killed run left, and the aged entries -- every one a thing
 * nobody's current work can be in once it is a day cold and no process holds it. `--fixtures-only` is the narrower set the timer ran before. Neither flag: every family.
 * @param argv the process's command-line arguments
 * @returns Family["family"][] | undefined
 */
export function cliFamilies(argv: string[]): Family["family"][] | undefined {
  if (argv.includes("--timer")) return ["fixture", "doomed", "aged"];
  return argv.includes("--fixtures-only") ? ["fixture", "doomed"] : undefined;
}

/**
 * The whole flow: walk the families, classify each path, and -- only under `--apply` -- remove the ones every authority called dead,
 * until the run's budget is spent.
 *
 * `/tmp` is a RAM-backed tmpfs and RAM is what runs out, so a disk reading sees nothing of it. It reached 80% on a host that
 * still had half its disk free, and the chairman cleared the rest by hand, which does not scale: that is why this sweep exists.
 *
 * `dryRun` SKIPS THE REMOVAL AND NOTHING ELSE. Same walk, same classifier, same reasons, so the listing
 * is this tool's own answer rather than a second implementation of it -- the shape `prune-worktrees.ts`
 * records a hand-rolled re-implementation getting wrong on 99 of 114 worktrees.
 *
 * THE ORDER IS THE STATE MACHINE: trees an earlier run began removing first (a killed run leaves exactly that), then the two
 * original families, then the fixtures. A dry run spends one unit of budget per path it would remove, so its listing is the size of one run.
 *
 * The aged family runs only when `families` names it: `--tmp` can point this tool anywhere, and an aged sweep of that is a sweep of whatever it is.
 * The pull request list is read only when a review leftover is reached, since a timer that sweeps fixtures must not spend the GraphQL pool every minute.
 * An entry's own mtime is a lower bound on its newest write, so a young one is refused by a single lstat and costs nothing against the read cap, which an old entry behind young ones would never reach.
 *
 * @param temporaryRoot the directory to sweep
 * @param dependencies the run's options, each one optional
 * @param dependencies.dryRun when true, nothing is removed
 * @param dependencies.now the time of the run, in milliseconds
 * @param dependencies.windowMs how long a session path stays in use after its newest write, in milliseconds
 * @param dependencies.fixtureWindowMs how long a test fixture stays in use after its newest write, in milliseconds
 * @param dependencies.env the environment, read for the sweeping session's own uuid
 * @param dependencies.run the runner that asks the code host for open pull requests
 * @param dependencies.procRoot where the process table is read from
 * @param dependencies.remove removes one tree and answers `false` when it stopped before the end, and anything else when it finished
 * @param dependencies.claim reads the claim on each worktree inside a path
 * @param dependencies.record writes the removal log's line
 * @param dependencies.pause the pause between removals
 * @param dependencies.maxRemovals the removals one run may make
 * @param dependencies.maxExamined the paths one run may read
 * @param dependencies.maxMs the run's wall-clock limit, in milliseconds
 * @param dependencies.families the families the walk covers, all of them when omitted
 * @param dependencies.uid the user whose entries the aged family may remove, the process's own by default
 * @param dependencies.owner says whose a path is and on which device, `lstat` by default
 */
export function pruneTemporary(temporaryRoot: string, dependencies: PruneDependencies = {}): PruneReport {
  const { now = Date.now() } = dependencies;
  const topRead = topEntries(temporaryRoot);
  const queue = queueFor(temporaryRoot, topRead, dependencies);
  const run = startRun({ tmpRoot: temporaryRoot, now, topRead, queue, deps: dependencies });
  sweepAll(queue, run);
  return run.report;
}

import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await main();
}
