/**
 * What the update keeps true after a move, whatever the move did: the plugins' and the conventions' upkeep, the agents host's install, herdr, the watchdog and the runs' slice, each said as it says, the host check's reading of a moved `current`, and the doctor's repairs.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { repairAll } from "../doctor/doctor-repair.ts";
import { messageOf } from "../doctor/doctor-repair/repair-makers.ts";
import type { ConventionsUpdate } from "../programs/plugin-install.types.ts";
import type { UpdateDependencies } from "./index.types.ts";

export function runUpkeep(dependencies: UpdateDependencies): void {
  keepPlugins(dependencies);
  keepConventions(dependencies);
  keepHost(dependencies);
  keepHerdr(dependencies);
  sayUpkeep(dependencies, dependencies.watchdog());
  sayUpkeep(dependencies, dependencies.runsSlice());
  sayUpkeep(dependencies, dependencies.listener());
  sayUpkeep(dependencies, dependencies.restarts());
}

/**
 * The repair each failing doctor row carries, run as `doctor --fix` runs it (A11-500), with the update's own rules: a row whose fix is a person's (`access`, `frozen`) is left and said, a repair that runs
 * `atomaut update` is not run again, a restart waits while a run is live, and a service that is not running is left as it is. One line in the log for each row it looked at. When `current` is no longer what
 * it was before the move, nothing runs: one line says the next update repairs. Never throws.
 * @param dependencies what the repairs run on
 * @param before the version `current` named before the move, or null
 */
export async function keepRepaired(dependencies: UpdateDependencies, before: string | null): Promise<void> {
  const repaired = await attemptAsync(() => repairUnlessMoved(dependencies, before));
  if (!repaired.ok) dependencies.out.error(`atomaut update: the doctor's repairs stopped: ${messageOf(repaired.error)}`);
}

/**
 * The repairs of {@link keepRepaired} with `dependencies`, or the one line that says they wait when `current` is no longer `before`. THROWS what diagnosing or a repair threw.
 * @param dependencies what the repairs run on
 * @param before the version `current` named before the move, or null
 */
async function repairUnlessMoved(dependencies: UpdateDependencies, before: string | null): Promise<void> {
  const now = dependencies.current();
  if (now !== before) {
    dependencies.out.log(`atomaut update: the doctor's repairs wait for the next update, which runs ${now ?? "the new install"}: this one runs the release it moved from`);
    return;
  }
  const lines = await repairAll(await dependencies.repair.diagnose(), { context: "update", dryRun: false, runsLive: dependencies.repair.runsLive });
  for (const line of lines) dependencies.out.log(`atomaut update: ${line}`);
}

/**
 * What the plugins keep true, said as each says it: an error for one that failed, and nothing for one with nothing to say.
 * @param dependencies the upkeep and the output it is said to
 */
function keepPlugins(dependencies: UpdateDependencies): void {
  for (const { ok, detail } of dependencies.upkeep()) {
    if (detail === "") continue;
    (ok ? dependencies.out.log : dependencies.out.error)(`atomaut update: ${detail}`);
  }
}

/**
 * The conventions plugins, refreshed from their repositories at every update: a plugin that moved is said with its versions, and a step that failed is said as an error. Neither fails the update.
 * @param dependencies the conventions refresh and the output it is said to
 */
function keepConventions(dependencies: UpdateDependencies): void {
  sayUpkeep(dependencies, dependencies.conventions());
}

/**
 * What an upkeep step did, in the update's log: a line for each change, an error line for each step that failed.
 * @param dependencies the output the lines are said to
 * @param upkeep what the step said and the steps that failed
 * @param upkeep.said the lines for each change
 * @param upkeep.failed the lines for each step that failed
 */
function sayUpkeep(dependencies: UpdateDependencies, { said, failed }: ConventionsUpdate): void {
  for (const line of said) dependencies.out.log(`atomaut update: ${line}`);
  for (const line of failed) dependencies.out.error(`atomaut update: ${line}`);
}

/**
 * What the release ships to the agents host, installed from the release that is `current` after the move, or kept (A11-354). Whatever the move did, a refused or failed one included: the host runs
 * what `current` names, and a unit that release ships is on the host or it is a finding. What it changed is said, and a step that failed is an error line that fails nothing.
 * It installs from `current` and never from a checkout, on every run, since a person's `host:install` is refused inside a ticket run. A file edited on the host, or a unit a failed run left, is put right within one ten-minute cycle.
 * @param dependencies the host install and the output it is said to
 */
function keepHost(dependencies: UpdateDependencies): void {
  sayUpkeep(dependencies, dependencies.hostInstall());
}

/**
 * The reading of the host after a move of `current`, kept through `dependencies` (HEY-37). `from` is what `current` named before the move. Asked for only when `moveTool` answered that it moved: a move whose restart or status write then
 * threw answers nothing, so it keeps no reading, and the next move's entry shows the gap.
 * @param dependencies the host check's history and the current version
 * @param from what `current` named before the move, or null
 */
export function keepHostCheck(dependencies: UpdateDependencies, from: string | null): void {
  const to = dependencies.current();
  if (to !== null) sayUpkeep(dependencies, dependencies.hostCheckHistory({ from, to }));
}

/**
 * herdr's integrations and plugins, kept current at every update (A11-184): what it changed is said, and a step that failed is an error. It runs whatever the move did, a drain included: none
 * of it reaches a live run (ADR 0004), and only the terminal service restarts, when the web UI moved or was reinstalled, or a refused restart is owed. A failure is an error line and does not fail the move; `runUpdate` turns a plugin step that failed
 * for the first time into exit 1.
 * @param dependencies the herdr upkeep and the output it is said to
 */
function keepHerdr(dependencies: UpdateDependencies): void {
  sayUpkeep(dependencies, dependencies.herdr());
}
