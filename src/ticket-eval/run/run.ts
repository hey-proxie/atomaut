/**
 * `atomaut eval run`: runs the baseline and the candidate version of atomaut on the same cases, each trial in a sandbox of its own, and judges the results by the plan.
 * With no `--live` the builder is a fake and no model is called; the results are then marked as simulated.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compareResults } from "../compare-results.ts";
import { parsePlan } from "../plan.ts";
import { renderJson, renderMarkdown } from "../report.ts";
import type { Results } from "../results.types.ts";
import { revisionOf } from "./arms.ts";
import { selectedCases } from "./cases.ts";
import { openLiveRun, runsDirectory, WORK_PREFIX } from "./leftovers.ts";
import type { OpenRun, Planned, RunFolders, RunHost, Running, RunOptions, RunSignals } from "./run.types.ts";
import { git } from "./task-tree.ts";
import { trialsOf } from "./trials.ts";
import { wallRefusal } from "./wall.ts";

const REFUSED = 2;
const CANCELLED = 130;

/**
 * Runs the evaluation and answers its exit code: 0, 2 for invalid results, or 130 when it was cancelled. THROWS, before anything starts, on a run that is refused.
 * @param options what was asked
 * @param host what the run reads and runs with
 * @param signals where the report is printed (`write`) and what cancels the run (`cancelled`)
 */
export async function runEvaluation(options: RunOptions, host: RunHost, signals: RunSignals): Promise<number> {
  const planned = plannedRun(options, host);
  const recordFolder = join(runsDirectory(host.stateDir), `run-${host.now()}-${process.pid}`);
  const runFolder = options.out ?? recordFolder;
  const record = openRecord({ runFolder, recordFolder }, host);
  try {
    const running = { host, runFolder, record, signals };
    return report(await trialsOf(planned, running), planned, running);
  } finally {
    record.live.close();
  }
}

/** Everything that can refuse a run of `options` on `host` is read here, before a folder is made or a program started. */
function plannedRun(options: RunOptions, host: RunHost): Planned {
  refuseHost(options, host);
  const planText = readFileSync(options.plan, "utf8");
  const plan = parsePlan(planText);
  const repository = options.repo ?? host.toolRoot;
  const revisions = revisionsOf(repository, options);
  const cases = selectedCases(host.stateDir, options);
  refuseUncalibrated(options, cases);
  const isHeldOut = cases.some(({ split }) => split === "holdout");
  if (isHeldOut && options.hypothesis === null) throw new Error("a run on holdout cases needs --hypothesis, which is logged");
  return { options, plan, planText, cases, ...revisions, repo: repository };
}

/** THROWS when a live run (`isLive`) is not allowed by `host` or has no `maxUsd`, and when the host can make no sandbox. */
function refuseHost({ isLive, maxUsd }: RunOptions, host: RunHost): void {
  if (isLive && !host.isLiveOn()) throw new Error("live runs are off: set tickets.evalLive to true in the host file");
  if (isLive && maxUsd === null) throw new Error("--live needs --max-usd, the most the run may spend");
  const refusal = wallRefusal();
  if (refusal !== null) throw new Error(`${refusal}, so nothing is run`);
}

/** THROWS when a live run (`isLive`) would spend on one of `cases` that nobody has shown can be passed. */
function refuseUncalibrated({ isLive }: RunOptions, cases: Planned["cases"]): void {
  const without = cases.filter(({ scoring }) => scoring === null).map(({ key }) => key);
  if (isLive && without.length > 0) throw new Error(`not calibrated: ${without.join(", ")}. Run \`atomaut eval calibrate\` first`);
}

/** What the two versions of `options` name in the atomaut checkout `repository`. THROWS when both are one commit. */
function revisionsOf(repository: string, options: RunOptions): Pick<Planned, "baseline" | "candidate"> {
  const baseline = revisionOf(git, repository, options.baseline);
  const candidate = revisionOf(git, repository, options.candidate);
  if (baseline.sha !== null && baseline.sha === candidate.sha) throw new Error(`both arms are the same revision, ${baseline.sha}`);
  return { baseline, candidate };
}

/** The work folder and the record of a run on `host`, which a crash leaves for the next command to remove. The record is in `recordFolder`, where that command looks, wherever `runFolder` keeps the results. */
export function openRecord({ runFolder, recordFolder }: RunFolders, host: RunHost): OpenRun {
  mkdirSync(join(runFolder, "logs"), { recursive: true, mode: 0o700 });
  const work = mkdtempSync(join(host.env.TMPDIR ?? tmpdir(), WORK_PREFIX));
  return { work, live: openLiveRun(recordFolder, [work]) };
}

/** Writes the report on `results`, judged by `plan`, into `runFolder`, prints it through `signals`, and answers the exit code. */
function report(results: Results, { plan }: Planned, { runFolder, signals }: Running): number {
  const comparison = compareResults(results, plan);
  const markdown = renderMarkdown(comparison);
  writeFileSync(join(runFolder, "report.md"), markdown);
  writeFileSync(join(runFolder, "report.json"), renderJson(comparison));
  signals.write(`${markdown}\nresults: ${runFolder}\n`);
  if (signals.cancelled.aborted) return CANCELLED;
  return comparison.verdict === "invalid" ? REFUSED : 0;
}
