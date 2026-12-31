// @ts-check

import { homedir } from "node:os";
import { parseArgs } from "node:util";

import { isReleaseTag } from "../lib/versions/release-tag.ts";
import { fetchHerdrNewest, runHerdr } from "./herdr-upkeep/herdr-upkeep.ts";
import { hostSettings } from "./instance-queue.ts";
import { hostFilePath, readOrNull } from "./paths.ts";
import { pluginUpkeep } from "./programs/plugin-upkeep.ts";
import { TOOL_SERVICES } from "./service.ts";
import { withUpdateLock } from "./tool-copy/tool-install/update-lock.ts";
import { toolDirectory } from "./tool-copy/tool-versions.ts";
import type { ApplyFacts, MoveFacts, MoveStep, StayFacts, Target, UpdateRequest } from "./update.types.ts";
import { UpdateRefusalError } from "./update/dependencies.ts";
import type { Channel, UpdateDependencies, UpdateLock } from "./update/index.types.ts";
import { breakingTo, didDrain, shouldDrain } from "./update/move/breaking-drain.ts";
import { migrateAndRestart, restartRunning, sayMigrated, waitForStarts } from "./update/move/restarts.ts";
import { finish } from "./update/move/status-record.ts";
import { choose, installedName, sayNotReleased } from "./update/move/target-release.ts";
import { keepHostCheck, keepRepaired, runUpkeep } from "./update/upkeep.ts";
import { defaultUpdateDependencies } from "./update/wiring.ts";

export { UpdateRefusalError } from "./update/dependencies.ts";
export type { Channel, UpdateDependencies, UpdateLock } from "./update/index.types.ts";
export { herdrPluginWiring, herdrWiring } from "./update/wiring/herdr-upkeep-wiring.ts";
export { pinnedVersion } from "./update/wiring/mirror-and-builds.ts";
export { conventionsWiring, runsSliceWiring, watchdogWiring } from "./update/wiring/service-upkeep.ts";
export { versionsInUse } from "./update/wiring/services-and-queue.ts";

export async function updateFromArgv(arguments_: string[]): Promise<number> {
  const asked = updateOptions(arguments_);
  const upkeep = await pluginUpkeep(hostSettings(), { env: process.env, hostText: readOrNull(hostFilePath(process.env)) ?? undefined });
  const newestHerdr = await fetchHerdrNewest(runHerdr);
  return await runUpdate(asked, defaultUpdateDependencies(upkeep, newestHerdr), (work) => withUpdateLock(toolDirectory(process.env, homedir()), work));
}

/**
 * `update` under `lock`, then the doctor's repairs (A11-500), and the exit status of the run: 1 when herdr's upkeep met a plugin step that failed for the first time (A11-287), so the person or the service manager
 * sees the update fail once. The move of the tool, if any, stays applied; the same failure on a later run is held and exits 0. The repairs run after a refused or failed move too, and a repair that fails is a line
 * in the log: it never fails the update. They do not run when another update holds the lock, nor when `current` moved: the code running now is the old release, and the next cycle runs them on the new one.
 * @param options the version or channel to move to, and whether `--force` skips the drain
 * @param dependencies what the move and its repairs run on
 * @param lock takes the update's lock for the work it is given
 */
export async function runUpdate(options: Parameters<typeof didUpdate>[0], dependencies: UpdateDependencies, lock: UpdateLock = (work) => work()): Promise<number> {
  let newFailures = 0;
  const herdr: UpdateDependencies["herdr"] = () => { const upkeep = dependencies.herdr(); newFailures = upkeep.newFailures; return upkeep; };
  await moveThenRepair(dependencies, lock, () => didUpdate(options, { ...dependencies, herdr }));
  return newFailures > 0 ? 1 : 0;
}

/**
 * Runs `move` under `lock`, then the doctor's repairs when the lock was taken: a refused lock means another update is moving the tool now, so nothing is repaired.
 * @param dependencies what the repairs run on
 * @param lock takes the update's lock for the work it is given
 * @param move the move of the tool
 */
async function moveThenRepair(dependencies: UpdateDependencies, lock: UpdateLock, move: MoveStep): Promise<void> {
  const locked = { held: false, current: null as string | null };
  try {
    lock(() => {
      Object.assign(locked, { held: true, current: dependencies.current() });
      move();
    });
  } finally {
    if (locked.held) await keepRepaired(dependencies, locked.current);
  }
}

/**
 * Move to the newest release and restart what ran, unless the release is breaking and a run is live and `force` is not given: then the folder is built, the drain record written, and nothing
 * else changes. What the plugins keep true is kept whatever the move did (the code host's stacking extension, A11-106), and the conventions plugins are refreshed: a failure to do either is said, never raised.
 * @param options the version or channel to move to, and whether `--force` skips the drain
 * @param options.version the release tag asked for, or undefined to follow the newest
 * @param options.channel `release` or `main`
 * @param options.force whether a breaking release applies without its drain
 * @param dependencies what the move and its upkeep run on
 * @returns whether `current` moved
 */
export function didUpdate(options: UpdateRequest, dependencies: UpdateDependencies): boolean {
  const from = dependencies.current();
  let isMoved = false;
  try {
    isMoved = didMoveTool(options, dependencies);
    return isMoved;
  } finally {
    runUpkeep(dependencies);
    if (isMoved) keepHostCheck(dependencies, from);
  }
}

/**
 * Moves the tool to the release asked for, or builds it and writes the drain record when a live run and a breaking release make it wait.
 * Services are read as running before the move, since a restart is for a service that ran the old version and nothing else. A drain for a release that cannot be built would hold the queue for nothing, so it is cleared.
 * The live runs are read after the build, which can take minutes: a run that started meanwhile is live, and one that finished is not waited for.
 * @param target the version or channel to move to, and whether `--force` skips the drain
 * @param target.version the release tag asked for, or undefined to follow the newest
 * @param target.channel `release` or `main`
 * @param target.force whether a breaking release applies without its drain
 * @param dependencies what the move runs on
 * @returns whether `current` moved
 */
function didMoveTool({ version, channel, force = false }: UpdateRequest, dependencies: UpdateDependencies): boolean {
  refuseBadVersionFlags(version, channel);
  const running = TOOL_SERVICES.filter((name) => dependencies.state(name) === "running");
  dependencies.fetch(channel);
  const { target, latest, notReleased } = choose(dependencies, version, channel);
  const installed = installedName(dependencies);
  sayNotReleased(dependencies, notReleased, target.name === dependencies.current() ? target.name : null);
  if (target.name === dependencies.current()) return didStayAt(dependencies, { target, latest, installed, running, channel });
  const breaking = breakingTo(dependencies, { target, installed, channel });
  buildOrRefuse(dependencies, target, installed);
  return didApplyOrDrain(dependencies, { target, latest, installed, running, channel, force, breaking });
}

function refuseBadVersionFlags(version: string | undefined, channel: Channel): void {
  if (version !== undefined && channel === "main") throw new UpdateRefusalError("--version picks a release, and --channel main follows main: give one of them");
  if (version !== undefined && !isReleaseTag(version)) throw new UpdateRefusalError(`--version ${version} is not a release tag such as v0.3.0`);
}

/**
 * Builds the target, or refuses: a failed build clears the drain and names the version the install stays at.
 * @param dependencies what builds the target
 * @param target the release being moved to
 * @param installed the installed version, or null when none is known
 */
function buildOrRefuse(dependencies: UpdateDependencies, target: Target, installed: string | null): void {
  const built = dependencies.build(target.name, target.ref);
  if (built.state === "failed") {
    dependencies.drain.clear();
    throw new UpdateRefusalError(`atomaut stays at ${installed ?? "its current version"}, not moved to ${target.name}, because building it failed: ${built.reason}. Run \`atomaut doctor\`, then update again.`);
  }
  if (built.said !== undefined) dependencies.out.log(`atomaut update: ${built.said}`);
}

/**
 * Drains when a breaking release meets live runs, otherwise applies the move.
 * @param dependencies what the move runs on
 * @param facts what the move is to and from
 * @param facts.target the release being moved to
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the installed version, or null when none is known
 * @param facts.running the services that ran before the move
 * @param facts.channel `release` or `main`
 * @param facts.force whether `--force` is given
 * @param facts.breaking the breaking changelog lines between the installed release and the target
 * @returns whether `current` moved
 */
function didApplyOrDrain(dependencies: UpdateDependencies, { target, latest, installed, running, channel, force, breaking }: MoveFacts): boolean {
  const live = running.includes("instance") ? dependencies.liveRuns() : null;
  if (shouldDrain({ breaking: breaking.length > 0, force, live })) return didDrain(dependencies, { target, latest, installed, channel, live: live ?? 0, lines: breaking.map((line) => `${line.release}: ${line.summary}`) });
  return didApply(dependencies, { target, latest, installed, running, channel, holdForStarts: !force });
}

/**
 * Nothing newer than the installed release: the UI build is completed, the units are pointed at `current`, and the running services restart if anything was rewritten.
 * A drain record for a release already applied is over, since an update may have stopped between its swap and its cleanup. A unit that still names an earlier install's checkout is pointed at `current` now, since install.sh or the checkout's own timer may have run the first update.
 * The missing UI build is refused after the status file and the restarts, so what the update keeps true is kept, and the update still does not report success with the build missing.
 * @param dependencies what the update runs on
 * @param facts the state the move is judged by
 * @param facts.target the release the install is at
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the version the install is at
 * @param facts.running the services that ran before the move
 * @param facts.channel `release` or `main`
 * @returns false, since nothing moved
 */
function didStayAt(dependencies: UpdateDependencies, { target, latest, installed, running, channel }: StayFacts): false {
  dependencies.drain.clear();
  dependencies.out.log(`atomaut is at ${target.name}: nothing newer`);
  const noBuild = completeCurrentUi(dependencies, target.name);
  migrateAndRestart(dependencies, running);
  finish(dependencies, channel, { latest, installed });
  if (noBuild !== null) throw new UpdateRefusalError(`atomaut is at ${target.name}, but it has no UI build, so the board shows "The UI build is missing": ${noBuild}`);
  return false;
}

/**
 * Swap `current`, point the units at it (the first update from a checkout rewrites them once), restart what ran, and clean up.
 * It applies whatever is live, since a restart of the instance reaches no worker: herdr holds every pane in a service of its own. The checkout itself is left untouched, since runs that started on it keep calling it.
 * Restarts come before the status file, since a status that cannot be written must not leave a moved install's services on the old modules.
 * @param dependencies what the move runs on
 * @param facts what the move is to and from
 * @param facts.target the release being moved to
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the installed version, or null when none is known
 * @param facts.running the services that ran before the move
 * @param facts.channel `release` or `main`
 * @param facts.holdForStarts whether the restart waits for runs that are starting
 * @returns true, since `current` moved
 */
function didApply(dependencies: UpdateDependencies, { target, latest, installed, running, channel, holdForStarts }: ApplyFacts): boolean {
  swapTo(dependencies, target.name, installed);
  const migrated = dependencies.migrate();
  dependencies.out.log(`atomaut ${target.name} is current${installed === null || installed === target.name ? "" : ` (it was ${installed})`}`);
  sayMigrated(dependencies, migrated);
  if (holdForStarts) waitForStarts(dependencies, running);
  restartRunning(dependencies, running);
  dependencies.drain.clear();
  finish(dependencies, channel, { latest, installed: target.name });
  return true;
}

/**
 * The folder `current` names, given the UI build its release declares when it has none (A11-191). The release that first ships the build is installed by the previous version's update, which does not
 * know of it, so this version's own update completes it. @returns why the build could not be had, or null when the folder has it (A11-266): the caller finishes the update and then refuses, because
 * an update that leaves the board without its UI build must not exit as a success.
 * @param dependencies what completes the UI build
 * @param name the version folder `current` names
 */
function completeCurrentUi(dependencies: UpdateDependencies, name: string): string | null {
  const done = dependencies.completeUi(name);
  if (done.state === "failed") return done.reason;
  if (done.said !== undefined) dependencies.out.log(`atomaut update: ${done.said}`);
  return null;
}

function swapTo(dependencies: UpdateDependencies, name: string, installed: string | null): void {
  try {
    dependencies.swap(name);
  } catch (error) {
    throw new UpdateRefusalError(`atomaut stays at ${installed ?? "its current version"}, not moved to ${name}, because current could not be moved to it: ${(error as Error).message}. Run \`atomaut doctor\`, then update again.`);
  }
}

function updateOptions(arguments_: string[]): Parameters<typeof didUpdate>[0] {
  const { values } = parseArgs({ args: arguments_, strict: true, options: { version: { type: "string" }, channel: { type: "string", default: "release" }, force: { type: "boolean", default: false } } });
  if (values.channel !== "release" && values.channel !== "main") throw new UpdateRefusalError(`--channel ${values.channel} is not release or main`);
  return { version: values.version, channel: values.channel, force: values.force };
}
