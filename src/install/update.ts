#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: update -- move this install to the newest release (or `--version vX.Y.Z`, or `--channel main`), and restart the instance and the ui; it applies within minutes, and a BREAKING release drains first unless `--force`
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { runCommand } from "./shell-command/command-exit.ts";
import { chooseReleaseTag, compareReleaseTags, isReleaseTag, LATEST } from "../lib/release-tag.ts";
import { TOOL_SERVICES, type ServiceName } from "./service.ts";
import { hostFilePath, readOrNull } from "./paths.ts";
import { hostSettings } from "./instance-queue.ts";
import { doesDeclareUiBuildIn } from "./update/ui-asset.ts";
import { HOUR_MS } from "./update/update-safety.ts";
import { breakingLines } from "./update/breaking-release.ts";
import type { BreakingLine } from "./update/breaking-release.types.ts";
import { toolDirectory, toolVersionAt } from "./tool-copy/tool-versions.ts";
import { mainVersionName, mirrorTags, withUpdateLock } from "./tool-copy/tool-install.ts";
import { pluginUpkeep } from "./programs/plugin-upkeep.ts";
import { fetchHerdrNewest, runHerdr } from "./herdr-upkeep.ts";
import { attempt } from "../lib/attempt.ts";
import { UpdateRefusal } from "./update/dependencies.ts";
import type { Channel, UpdateDependencies, UpdateLock } from "./update/index.types.ts";
import { defaultUpdateDependencies } from "./update/wiring.ts";
import { keepHostCheck, keepRepaired, runUpkeep } from "./update/upkeep.ts";
import type { DrainRecord } from "./update/update-drain.types.ts";

export { UpdateRefusal, type Channel, type UpdateDependencies as UpdateDeps, type UpdateLock };
export { conventionsWiring, herdrPluginWiring, herdrWiring, pinnedVersion, runsSliceWiring, versionsInUse, watchdogWiring } from "./update/wiring.ts";

/** What the move is to: the version folder's name, and the ref in the mirror it is built from. */
type Target = Readonly<{ name: string; ref: string }>;


async function updateFromArgv(args: string[]): Promise<number> {
  const asked = updateOptions(args);
  const upkeep = await pluginUpkeep(hostSettings(), process.env, { hostText: readOrNull(hostFilePath(process.env)) });
  const newestHerdr = await fetchHerdrNewest(runHerdr);
  return await runUpdate(asked, defaultUpdateDependencies(upkeep, newestHerdr), (work) => withUpdateLock(toolDirectory(process.env, homedir()), work));
}

/**
 * `update` under `lock`, then the doctor's repairs (A11-500), and the exit status of the run: 1 when herdr's upkeep met a plugin step that failed for the first time (A11-287), so the person or the service manager
 * sees the update fail once. The move of the tool, if any, stays applied; the same failure on a later run is held and exits 0. The repairs run after a refused or failed move too, and a repair that fails is a line
 * in the log: it never fails the update. They do not run when another update holds the lock, nor when `current` moved: the code running now is the old release, and the next cycle runs them on the new one.
 * @param options the version or channel to move to, and whether `--force` skips the drain
 * @param deps what the move and its repairs run on
 * @param lock takes the update's lock for the work it is given
 */
export async function runUpdate(options: Parameters<typeof update>[0], deps: UpdateDependencies, lock: UpdateLock = (work) => work()): Promise<number> {
  let newFailures = 0;
  const herdr: UpdateDependencies["herdr"] = () => { const upkeep = deps.herdr(); newFailures = upkeep.newFailures; return upkeep; };
  await moveThenRepair(deps, lock, () => update(options, { ...deps, herdr }));
  return newFailures > 0 ? 1 : 0;
}

/**
 * Runs `move` under `lock`, then the doctor's repairs when the lock was taken: a refused lock means another update is moving the tool now, so nothing is repaired.
 * @param deps what the repairs run on
 * @param lock takes the update's lock for the work it is given
 * @param move the move of the tool
 */
async function moveThenRepair(deps: UpdateDependencies, lock: UpdateLock, move: () => void): Promise<void> {
  const locked = { held: false, current: null as string | null };
  try {
    lock(() => {
      Object.assign(locked, { held: true, current: deps.current() });
      move();
    });
  } finally {
    if (locked.held) await keepRepaired(deps, locked.current);
  }
}

/**
 * Move to the newest release and restart what ran, unless the release is breaking and a run is live and `force` is not given: then the folder is built, the drain record written, and nothing
 * else changes. What the plugins keep true is kept whatever the move did (the code host's stacking extension, A11-106), and the conventions plugins are refreshed: a failure to do either is said, never raised.
 * @param options the version or channel to move to, and whether `--force` skips the drain
 * @param options.version the release tag asked for, or undefined to follow the newest
 * @param options.channel `release` or `main`
 * @param options.force whether a breaking release applies without its drain
 * @param deps what the move and its upkeep run on
 * @returns whether `current` moved
 */
export function update(options: { version: string | undefined; channel: Channel; force?: boolean }, deps: UpdateDependencies): boolean {
  const from = deps.current();
  let moved = false;
  try {
    moved = moveTool(options, deps);
    return moved;
  } finally {
    runUpkeep(deps);
    if (moved) keepHostCheck(deps, from);
  }
}

/** What the move is to; the release `latest` the status file reports (the target when following the newest, else the newest tag of the mirror); and the newer tags left alone for want of their UI build. */
type Choice = Readonly<{ target: Target; latest: string; notReleased: readonly string[] }>;

const refuseNoRelease = (tags: readonly string[], wanted: string): never => {
  const why = wanted === LATEST ? `it holds no release tag after fetching them; the tags it has: ${tags.join(", ") || "none"}` : `${wanted} is not a release it holds; the release tags it has: ${tags.filter(isReleaseTag).join(", ") || "none"}`;
  throw new UpdateRefusal(`atomaut was not moved: ${why}. It stays where it is and does not fall back to main.`);
};

/**
 * The version this install is at: the folder `current` names, else the version of the code running this (an install that has not migrated).
 * @param deps what names the installed version
 */
const installedName = (deps: UpdateDependencies): string | null => deps.current() ?? toolVersionAt(deps.root);

/**
 * Moves the tool to the release asked for, or builds it and writes the drain record when a live run and a breaking release make it wait.
 * Services are read as running before the move, since a restart is for a service that ran the old version and nothing else. A drain for a release that cannot be built would hold the queue for nothing, so it is cleared.
 * The live runs are read after the build, which can take minutes: a run that started meanwhile is live, and one that finished is not waited for.
 * @param target the version or channel to move to, and whether `--force` skips the drain
 * @param target.version the release tag asked for, or undefined to follow the newest
 * @param target.channel `release` or `main`
 * @param target.force whether a breaking release applies without its drain
 * @param deps what the move runs on
 * @returns whether `current` moved
 */
function moveTool({ version, channel, force = false }: { version: string | undefined; channel: Channel; force?: boolean }, deps: UpdateDependencies): boolean {
  refuseBadVersionFlags(version, channel);
  const running = TOOL_SERVICES.filter((name) => deps.state(name) === "running");
  deps.fetch(channel);
  const { target, latest, notReleased } = choose(deps, version, channel);
  const installed = installedName(deps);
  sayNotReleased(deps, notReleased, target.name === deps.current() ? target.name : null);
  if (target.name === deps.current()) return stayAt(deps, { target, latest, installed, running, channel });
  const breaking = breakingTo(deps, { target, installed, channel });
  buildOrRefuse(deps, target, installed);
  return applyOrDrain(deps, { target, latest, installed, running, channel, force, breaking });
}

function refuseBadVersionFlags(version: string | undefined, channel: Channel): void {
  if (version !== undefined && channel === "main") throw new UpdateRefusal("--version picks a release, and --channel main follows main: give one of them");
  if (version !== undefined && !isReleaseTag(version)) throw new UpdateRefusal(`--version ${version} is not a release tag such as v0.3.0`);
}

/**
 * Builds the target, or refuses: a failed build clears the drain and names the version the install stays at.
 * @param deps what builds the target
 * @param target the release being moved to
 * @param installed the installed version, or null when none is known
 */
function buildOrRefuse(deps: UpdateDependencies, target: Target, installed: string | null): void {
  const built = deps.build(target.name, target.ref);
  if (built.state === "failed") {
    deps.drain.clear();
    throw new UpdateRefusal(`atomaut stays at ${installed ?? "its current version"}, not moved to ${target.name}, because building it failed: ${built.reason}. Run \`atomaut doctor\`, then update again.`);
  }
  if (built.said !== undefined) deps.out.log(`atomaut update: ${built.said}`);
}

/**
 * Drains when a breaking release meets live runs, otherwise applies the move.
 * @param deps what the move runs on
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
function applyOrDrain(deps: UpdateDependencies, { target, latest, installed, running, channel, force, breaking }: { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel; force: boolean; breaking: readonly BreakingLine[] }): boolean {
  const live = running.includes("instance") ? deps.liveRuns() : null;
  if (mustDrain({ breaking: breaking.length > 0, force, live })) return drain(deps, { target, latest, installed, channel, live: live ?? 0, lines: breaking.map((line) => `${line.release}: ${line.summary}`) });
  return apply(deps, { target, latest, installed, running, channel, holdForStarts: !force });
}

/**
 * Nothing newer than the installed release: the UI build is completed, the units are pointed at `current`, and the running services restart if anything was rewritten.
 * A drain record for a release already applied is over, since an update may have stopped between its swap and its cleanup. A unit that still names an earlier install's checkout is pointed at `current` now, since install.sh or the checkout's own timer may have run the first update.
 * The missing UI build is refused after the status file and the restarts, so what the update keeps true is kept, and the update still does not report success with the build missing.
 * @param deps what the update runs on
 * @param facts the state the move is judged by
 * @param facts.target the release the install is at
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the version the install is at
 * @param facts.running the services that ran before the move
 * @param facts.channel `release` or `main`
 * @returns false, since nothing moved
 */
function stayAt(deps: UpdateDependencies, { target, latest, installed, running, channel }: { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel }): false {
  deps.drain.clear();
  deps.out.log(`atomaut is at ${target.name}: nothing newer`);
  const noBuild = completeCurrentUi(deps, target.name);
  migrateAndRestart(deps, running);
  finish(deps, channel, { latest, installed });
  if (noBuild !== null) throw new UpdateRefusal(`atomaut is at ${target.name}, but it has no UI build, so the board shows "The UI build is missing": ${noBuild}`);
  return false;
}

function migrateAndRestart(deps: UpdateDependencies, running: readonly ServiceName[]): void {
  const migrated = deps.migrate();
  sayMigrated(deps, migrated);
  if (migrated.length > 0) {
    waitForStarts(deps, running);
    restartRunning(deps, running);
  }
}

/**
 * The breaking lines between what is installed and `target`, read from the target tag's changelog; none on the main channel or when the changelog cannot be read.
 * @param deps what reads the changelog
 * @param facts what the move is to and from
 * @param facts.target the release being moved to
 * @param facts.installed the installed release, or null when none is known
 * @param facts.channel `release` or `main`
 */
function breakingTo(deps: UpdateDependencies, { target, installed, channel }: { target: Target; installed: string | null; channel: Channel }): ReturnType<typeof breakingLines> {
  if (channel === "main") return [];
  return changelogBreakingLines(deps, target, installed);
}

/**
 * The breaking lines read from the target's changelog. A changelog that cannot be read is treated as breaking, since it is not known not to be: with runs live the move waits, and a wait is bounded.
 * @param deps what reads the changelog
 * @param target the release being moved to
 * @param installed the installed release, or null when none is known
 */
function changelogBreakingLines(deps: UpdateDependencies, target: Target, installed: string | null): ReturnType<typeof breakingLines> {
  try {
    return breakingLines(deps.git(["show", `${target.ref}:CHANGELOG.md`]), installed, target.name);
  } catch (err) {
    return [{ release: target.name, summary: `Breaking: its changelog could not be read (${String((err as Error).message).split("\n")[0]})` }];
  }
}

/**
 * The release the move is to, or the main build. REFUSES when the mirror holds no such release: no fallback to `origin/main`, the host runs a release or the last one it ran. A named version (`--version`
 * or the host file's `toolVersion`) is the person's choice and is targeted as it is; following the newest targets the newest released one.
 * @param deps what reads the mirror's tags and the pinned version
 * @param version the release tag asked for, or undefined
 * @param channel `release` or `main`
 */
function choose(deps: UpdateDependencies, version: string | undefined, channel: Channel): Choice {
  if (channel === "main") return { target: { name: mainVersionName(deps.git), ref: "refs/heads/main" }, latest: "main", notReleased: [] };
  const wanted = version ?? deps.pinned() ?? LATEST;
  const tags = mirrorTags(deps.git);
  const tag = chooseReleaseTag(tags, wanted);
  if (tag === null) return refuseNoRelease(tags, wanted);
  const newestFirst = tags.filter(isReleaseTag).toSorted((a, b) => compareReleaseTags(b, a));
  if (wanted !== LATEST) return { target: { name: tag, ref: `refs/tags/${tag}` }, latest: newestFirst[0], notReleased: [] };
  const released = newestReleased(deps, newestFirst, installedName(deps));
  return { target: { name: released.tag, ref: `refs/tags/${released.tag}` }, latest: released.tag, notReleased: released.notReleased };
}

/**
 * The newest RELEASED release (A11-284). A tag exists minutes before CI attaches its UI build, and a release counts as released only once the build it declares is attached, so the tags are walked
 * newest first, each one that awaits its build is skipped, and the walk stops at the installed version, which is never asked about and never gone below. An installed version that is not one of the
 * tags (a main build, a checkout) gives the walk nothing to stop at, so it is not walked: the newest tag is the answer and the build reports why it cannot be had.
 * @param deps what asks whether a release has its UI build
 * @param newestFirst the release tags, newest first
 * @param installed the installed version, or null when none is known
 */
function newestReleased(deps: UpdateDependencies, newestFirst: readonly string[], installed: string | null): Readonly<{ tag: string; notReleased: string[] }> {
  const [newest = ""] = newestFirst;
  if (installed === null || !newestFirst.includes(installed)) return { tag: newest, notReleased: [] };
  const tag = newestFirst.find((candidate) => candidate === installed || !awaitsUiBuild(deps, candidate)) ?? newest;
  return { tag, notReleased: newestFirst.slice(0, newestFirst.indexOf(tag)) };
}

/**
 * Whether the release `tag` is yet to be released (A11-284): it declares a UI build (`atomaut.shipsUiBuild` in its `package.json`) and CI has not attached it. A manifest that cannot be read and a probe that cannot tell are not "not yet": the tag is targeted and the build reports the real failure.
 * @param deps what reads the tag's manifest and its UI build
 * @param tag the release tag
 */
function awaitsUiBuild(deps: UpdateDependencies, tag: string): boolean {
  const manifest = attempt(() => deps.git(["show", `refs/tags/${tag}:package.json`]));
  return manifest.ok && doesDeclareUiBuildIn(manifest.value) && deps.released(tag) === "not-yet";
}

/**
 * Whether a breaking release waits on live runs: it is breaking, `--force` is not given, and the instance has a live run (a queue that cannot be read has none to wait for).
 * A run that started before a breaking release may not be resumable on it, so the release waits for the live runs.
 * @param facts what the move is judged by
 * @param facts.breaking whether the move is breaking
 * @param facts.force whether `--force` is given
 * @param facts.live the live runs, or null when the queue cannot be read
 */
function mustDrain({ breaking, force, live }: { breaking: boolean; force: boolean; live: number | null }): boolean {
  return breaking && !force && (live ?? 0) > 0;
}

/**
 * Write the drain record, keeping the start of an earlier one: a release that supersedes the one being waited for does not give the live runs a fresh wait.
 * The instance starts no run while the record exists, and stops and re-queues the live runs once `tickets.updateMaxDeferHours` has passed.
 * @param deps what writes the record and the status file
 * @param facts what the drain is for
 * @param facts.target the release being waited for
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the installed version, or null when none is known
 * @param facts.channel `release` or `main`
 * @param facts.live the live runs
 * @param facts.lines the breaking changelog lines, as `release: summary`
 * @returns false, since nothing moved
 */
function drain(deps: UpdateDependencies, { target, latest, installed, channel, live, lines }: { target: Target; latest: string; installed: string | null; channel: Channel; live: number; lines: readonly string[] }): false {
  const { since, startedAt } = drainStart(deps);
  writeDrainRecord(deps, { target, since, startedAt });
  deps.out.log(`atomaut update: ${target.name} is breaking (${lines.join("; ")}). ${live} ${live === 1 ? "run is" : "runs are"} live, so it is built and waits: no new run starts, the live runs finish, and any still live `
    + `${deps.maxDeferHours} ${deps.maxDeferHours === 1 ? "hour" : "hours"} after ${new Date(startedAt).toISOString()} are stopped and re-queued. \`atomaut update --force\` applies it now.`);
  recordStatus(deps, channel, { latest, installed: installed ?? target.name });
  return false;
}

/**
 * The drain record read now, and the moment the drain began: the earlier record's start, or now when there is none.
 * @param deps what reads the record and the clock
 */
function drainStart(deps: UpdateDependencies): Readonly<{ since: DrainRecord | null; startedAt: number }> {
  const earlier = deps.drain.read();
  const since = earlier.kind === "draining" ? earlier.record : null;
  return { since, startedAt: since === null ? deps.now() : Date.parse(since.since) };
}

function writeDrainRecord(deps: UpdateDependencies, { target, since, startedAt }: { target: Target; since: DrainRecord | null; startedAt: number }): void {
  deps.drain.write({
    target: target.name, since: new Date(startedAt).toISOString(), deadline: new Date(startedAt + deps.maxDeferHours * HOUR_MS).toISOString(),
    stopped: since?.stopped ?? [], ...(since?.forcedAt === undefined ? {} : { forcedAt: since.forcedAt }),
  });
}

/**
 * Swap `current`, point the units at it (the first update from a checkout rewrites them once), restart what ran, and clean up.
 * It applies whatever is live, since a restart of the instance reaches no worker: herdr holds every pane in a service of its own. The checkout itself is left untouched, since runs that started on it keep calling it.
 * Restarts come before the status file, since a status that cannot be written must not leave a moved install's services on the old modules.
 * @param deps what the move runs on
 * @param facts what the move is to and from
 * @param facts.target the release being moved to
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the installed version, or null when none is known
 * @param facts.running the services that ran before the move
 * @param facts.channel `release` or `main`
 * @param facts.holdForStarts whether the restart waits for runs that are starting
 * @returns true, since `current` moved
 */
function apply(deps: UpdateDependencies, { target, latest, installed, running, channel, holdForStarts }: { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel; holdForStarts: boolean }): boolean {
  swapTo(deps, target.name, installed);
  const migrated = deps.migrate();
  deps.out.log(`atomaut ${target.name} is current${installed !== null && installed !== target.name ? ` (it was ${installed})` : ""}`);
  sayMigrated(deps, migrated);
  if (holdForStarts) waitForStarts(deps, running);
  restartRunning(deps, running);
  deps.drain.clear();
  finish(deps, channel, { latest, installed: target.name });
  return true;
}

/**
 * The folder `current` names, given the UI build its release declares when it has none (A11-191). The release that first ships the build is installed by the previous version's update, which does not
 * know of it, so this version's own update completes it. @returns why the build could not be had, or null when the folder has it (A11-266): the caller finishes the update and then refuses, because
 * an update that leaves the board without its UI build must not exit as a success.
 * @param deps what completes the UI build
 * @param name the version folder `current` names
 */
function completeCurrentUi(deps: UpdateDependencies, name: string): string | null {
  const done = deps.completeUi(name);
  if (done.state === "failed") return done.reason;
  if (done.said !== undefined) deps.out.log(`atomaut update: ${done.said}`);
  return null;
}

/**
 * Says what the migration rewrote.
 * @param deps the output the lines are said to
 * @param migrated the lines the migration answered
 */
function sayMigrated(deps: UpdateDependencies, migrated: readonly string[]): void {
  for (const line of migrated) deps.out.log(`atomaut update: ${line}`);
}

/** How often the runs that are starting are counted again while the restart waits for them (A11-294). */
export const STARTING_POLL_MS = 5_000;
/** The longest the restart of the instance waits for the runs that are starting (A11-294): two minutes, after which it restarts and the board puts those runs back on its queue. */
export const STARTING_WAIT_MS = 120_000;
const MS_PER_SECOND = 1000;

/**
 * Hold the restart of the instance until no run is `starting`, for at most {@link STARTING_WAIT_MS} (A11-294). A run still starting has no agent open, and the board that restarts puts it back on its queue, so this only
 * saves it the start. A queue that cannot be read waits for nothing, and the wait is said in a line.
 * @param deps what counts the starting runs and pauses
 * @param running the services that ran before the move
 */
function waitForStarts(deps: UpdateDependencies, running: readonly ServiceName[]): void {
  if (!running.includes("instance")) return;
  const startingNow = (): number => deps.startingRuns() ?? 0;
  let starting = startingNow();
  if (starting === 0) return;
  deps.out.log(`atomaut update: ${countedRuns(starting)} starting, so the restart of the instance waits for ${starting === 1 ? "it" : "them"}, for at most ${STARTING_WAIT_MS / MS_PER_SECOND} seconds`);
  for (let waited = 0; starting > 0 && waited < STARTING_WAIT_MS; waited += STARTING_POLL_MS) {
    deps.pause(STARTING_POLL_MS);
    starting = startingNow();
  }
  if (starting > 0) deps.out.log(`atomaut update: ${countedRuns(starting)} still starting after ${STARTING_WAIT_MS / MS_PER_SECOND} seconds, so the instance restarts and the board queues ${starting === 1 ? "it" : "them"} again`);
}

function countedRuns(count: number): string {
  return `${count} ${count === 1 ? "run is" : "runs are"}`;
}

/**
 * Restart the services that ran, so they run the version `current` names. The terminal and herdr are not among them: the terminal runs herdr web UI's code, herdr runs in its own service, and the auto-update timer is what runs this command.
 * @param deps what restarts the services
 * @param running the services that ran before the move
 */
function restartRunning(deps: UpdateDependencies, running: readonly ServiceName[]): void {
  for (const name of running) deps.out.log(restartOrLeave(deps, name));
}

/** Restart the service `name` with `deps`, unless it restarts itself at a quiet moment; the line that says which. */
function restartOrLeave(deps: UpdateDependencies, name: ServiceName): string {
  if (deps.restartsItself(name)) return `left the ${name} service running: it restarts itself on the version above at its next quiet moment, so a conversation is not cut`;
  deps.restart(name);
  return `restarted the ${name} service so it runs the version above`;
}

function swapTo(deps: UpdateDependencies, name: string, installed: string | null): void {
  try {
    deps.swap(name);
  } catch (err) {
    throw new UpdateRefusal(`atomaut stays at ${installed ?? "its current version"}, not moved to ${name}, because current could not be moved to it: ${(err as Error).message}. Run \`atomaut doctor\`, then update again.`);
  }
}

/**
 * The status file, and the folders no run uses any more. A queue that cannot be read prunes nothing.
 * A run's hooks and commands name the version folder it started on, so nothing under a live run changes, and a folder is pruned only once no run that still has a workspace names it.
 * @param deps what prunes the folders and writes the status
 * @param channel `release` or `main`
 * @param facts the release the status file reports, and the version the install is at
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the version the install is at
 */
function finish(deps: UpdateDependencies, channel: Channel, { latest, installed }: { latest: string; installed: string | null }): void {
  const inUse = deps.inUse();
  if (inUse !== null) {
    const removed = deps.prune(inUse);
    if (removed.length > 0) deps.out.log(`atomaut update: removed ${removed.join(", ")}, which no run uses`);
  }
  recordStatus(deps, channel, { latest, installed: installed ?? latest });
}

/**
 * Says each release this update left alone because CI has not attached its UI build yet (A11-284): not an error, it is how every release looks for a few minutes.
 * @param deps the output the lines are said to
 * @param tags the releases left alone
 * @param staysAt the version `current` stays at, or null when it moves
 */
function sayNotReleased(deps: UpdateDependencies, tags: readonly string[], staysAt: string | null): void {
  const then = staysAt === null ? "the next update tries again" : `atomaut stays at ${staysAt} and the next update tries again`;
  for (const tag of tags) deps.out.log(`atomaut update: ${tag} has not attached its UI build yet, so it is not released until it has; ${then}`);
}

/**
 * Writes what this run saw: the install, and the newest release that is released. `doctor` reads it, so an unreleased tag is never a version to be behind.
 * @param deps what reads the tag's date and writes the status
 * @param channel `release` or `main`
 * @param facts the newest release and the version the install is at
 * @param facts.latest the newest release that is released
 * @param facts.installed the version the install is at
 */
function recordStatus(deps: UpdateDependencies, channel: Channel, { latest, installed }: { latest: string; installed: string }): void {
  const date = (ref: string): string => {
    try {
      return deps.git(["log", "-1", "--format=%cI", ref]).trim();
    } catch {
      return new Date(deps.now()).toISOString();
    }
  };
  deps.status.write({ checkedAt: new Date(deps.now()).toISOString(), channel, installed, latest, latestSince: date(channel === "main" ? "refs/heads/main" : `refs/tags/${latest}`) });
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await runCommand("update", async () => {
    try {
      return await updateFromArgv(process.argv.slice(2));
    } catch (err) {
      console.error(`atomaut update: ${(err as Error).message}`);
      return 2;
    }
  });
}

function updateOptions(args: string[]): Parameters<typeof update>[0] {
  const { values } = parseArgs({ args, strict: true, options: { version: { type: "string" }, channel: { type: "string", default: "release" }, force: { type: "boolean", default: false } } });
  if (values.channel !== "release" && values.channel !== "main") throw new UpdateRefusal(`--channel ${values.channel} is not release or main`);
  return { version: values.version, channel: values.channel, force: values.force };
}
