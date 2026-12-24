#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: update -- move this install to the newest release (or `--version vX.Y.Z`, or `--channel main`), and restart the instance and the ui; it applies within minutes, and a BREAKING release drains first unless `--force`
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { runCommand } from "./command-exit.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { chooseReleaseTag, compareReleaseTags, isReleaseTag, isToolVersion, LATEST } from "../lib/release-tag.ts";
import { defaultServiceDeps, ioWeightWarning, keepRunsSlice, registerService, reloadService, restartService, serviceState, TOOL_SERVICES, type ServiceDeps, type ServiceName, type ServiceState } from "./service.ts";
import { hostFilePath, readOrNull, TOOL_ROOT } from "./paths.ts";
import { hostSettings, readLiveRuns, readQueue, readStartingRuns } from "./instance-queue.ts";
import { toolRootsInUse } from "../ticket-mode/queue/queue-pins.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../ticket-mode/settings.ts";
import { pinnedPnpm } from "./pnpm.ts";
import { declaresUiBuildIn, type UiAttached } from "./ui-asset.ts";
import { runProgram, stateOfRecord, updateConventions, type ConventionsUpdate, type Run } from "./plugin-install.ts";
import { updateStatusPath, writeUpdateStatus, type UpdateStatus } from "./update-safety.ts";
import { clearDrain, drainPath, readDrain, writeDrain, type Drain, type DrainRecord } from "./update-drain.ts";
import { breakingLines } from "./breaking-release.ts";
import { toolDir, toolVersionAt } from "./tool-versions.ts";
import { buildVersion, completeUiBuild, withUpdateLock, currentVersionName, fetchMirror, mainVersionName, mirrorGit, mirrorTags, pruneVersions, seedMirror, swapCurrent, uiBuildReleased, type Build, type Exec, type Git } from "./tool-install.ts";
import { migrateInstall } from "./tool-migrate.ts";
import { migrateThroughCurrent } from "./update-units.ts";
import { isAlive, listenerRelease, restartsItself } from "../messaging/release-watch.ts";
import { defaultLedgerPath } from "../messaging/state.ts";
import { pluginUpkeep } from "./plugin-upkeep.ts";
import { HOUR_MS } from "./update-safety.ts";
import type { StepResult } from "../plugins/manifest.ts";
import { findBun } from "./bun.ts";
import { gitRemoteTags, fetchHerdrNewest, herdrStatusPath, herdrUpkeep, readHerdrStatus, runHerdr, writeHerdrStatus, type HerdrNewest, type HerdrRun, type HerdrUpkeep, type PluginReinstallDeps } from "./herdr-upkeep.ts";
import { wantedIntegrations } from "./herdr-integrations-wanted.ts";
import { runPluginAction, type PluginActionRun } from "./herdr-program.ts";
import { herdrConfigDir } from "./terminal.ts";
import { hostInstallUpkeep } from "./host-install.ts";
import { hostCheckHistoryPath, recordHostCheck, type Move } from "./host-check-history.ts";
import { messageOf, repairAll, type RepairableRow } from "./doctor-repair.ts";
import { attempt, attemptAsync } from "../lib/attempt.ts";

export type Channel = "release" | "main";

/** What the move is to: the version folder's name, and the ref in the mirror it is built from. */
type Target = Readonly<{ name: string; ref: string }>;

export type UpdateDeps = Readonly<{
  /** The folder of the code running this: a version folder, or the checkout of an install that has not migrated. */
  root: string;
  /** git in the bare mirror. */
  git: Git;
  /** Fetch the release tags (and `main`) into the mirror, making the mirror first from the checkout's remote when there is none. */
  fetch: (channel: Channel) => void;
  /** Build `versions/<name>` from `ref`, or find it built. */
  build: (name: string, ref: string) => Build;
  /** Give the version folder `name` the UI build its release declares and it lacks (A11-191). */
  completeUi: (name: string) => Build;
  /** Whether the release `tag` has its UI build attached (A11-284): a 404 for it is `not-yet`, and any other failure to ask is `unknown`. */
  released: (tag: string) => UiAttached;
  /** Point `current` at `versions/<name>`. */
  swap: (name: string) => void;
  /** The version `current` names, or null when there is none (an install that has not migrated). */
  current: () => string | null;
  /** `toolVersion` of the host file when it pins a release, else undefined. */
  pinned: () => string | undefined;
  state: (name: ServiceName) => ServiceState;
  restart: (name: ServiceName) => void;
  /** Whether the service `name` restarts itself onto the new release, at a quiet moment: the voice listener, whose note is fresh. The update then leaves it running. */
  restartsItself: (name: ServiceName) => boolean;
  /** How many runs the instance has live, or null when its queue cannot be read (no host file, or no ticket settings in it). */
  liveRuns: () => number | null;
  /** How many runs the instance has that are still `starting` (A11-294), or null when its queue cannot be read. */
  startingRuns: () => number | null;
  /** Waits `ms` milliseconds, synchronously (as `update` is): the wait for the runs that are starting. A test passes a stand-in that moves its clock. */
  pause: (ms: number) => void;
  /** The version folders the queue still names (a run with a workspace, live or parked), or null when the queue cannot be read, in which case nothing is pruned. */
  inUse: () => readonly string[] | null;
  /** Remove the version folders nothing uses; returns the names removed. */
  prune: (inUse: readonly string[]) => string[];
  /** Point the units (and, from a checkout, the launcher and the host file's `tool`) at `current`; returns the lines to say, empty when everything already names it. */
  migrate: () => string[];
  /** The drain record: read, written whole, and removed. */
  drain: Readonly<{ read: () => Drain; write: (record: DrainRecord) => void; clear: () => void }>;
  /** `tickets.updateMaxDeferHours`: how long a breaking release may wait on live runs before they are stopped and re-queued. */
  maxDeferHours: number;
  now: () => number;
  /** The status file `doctor` reads, written whole after each run. */
  status: Readonly<{ write: (status: UpdateStatus) => void }>;
  /** What each enabled plugin keeps true on this machine, run at the end of every update: the code host keeps its stacking extension present (A11-106, A11-160). Never throws. */
  upkeep: () => readonly StepResult[];
  /** The conventions plugins `tickets.plugins` names, updated from their repositories (A11-145). Never throws. */
  conventions: () => ConventionsUpdate;
  /** herdr's side kept current (A11-184): its claude and codex integrations, and the herdr plugins atomaut installed, moved to their newest release tag. Never throws. */
  herdr: () => HerdrUpkeep;
  /** What the release `current` names ships to the agents host, installed from that release (A11-354): the units, the launcher, the workers README, the reviewers' door. Run at every update, the one that finds nothing newer included. Never throws. */
  hostInstall: () => ConventionsUpdate;
  /** What `host:check` of the release `current` names says, kept after a move of `current` (HEY-37), which the doctor reads over 7 days. Run once everything else the update keeps is kept, so after `hostInstall`. Never throws. */
  hostCheckHistory: (move: Move) => ConventionsUpdate;
  /** The watchdog service (A11-363): registered on a machine that runs the instance and has none, so every board is watched without a person remembering to start it. Never throws. */
  watchdog: () => ConventionsUpdate;
  /** The runs slice (HEY-141), written on a host whose herdr service was installed before it, with no restart. Run at every update. Never throws. */
  runsSlice: () => ConventionsUpdate;
  /**
   * The doctor's rows read now, and whether a run is live (A11-500): after its keep steps the update runs the repair each failing row carries, as `doctor --fix` does, through the same runner. `diagnose` may
   * throw; the update says so and goes on.
   */
  repair: Readonly<{ diagnose: () => Promise<readonly RepairableRow[]>; runsLive: () => boolean }>;
  out: Pick<Console, "log" | "error">;
}>;

export class UpdateRefusal extends Error {}

/** Runs `work` holding the update's lock, and THROWS without running it when another update holds it. The repairs run after it is released, since a repair may take the lock itself (the UI build's fetch). */
export type UpdateLock = (work: () => void) => void;

async function updateFromArgv(args: string[]): Promise<number> {
  const asked = updateOptions(args);
  const upkeep = await pluginUpkeep(hostSettings(), process.env, { hostText: readOrNull(hostFilePath(process.env)) });
  const newestHerdr = await fetchHerdrNewest(runHerdr);
  return await runUpdate(asked, defaultUpdateDeps(upkeep, newestHerdr), (work) => withUpdateLock(toolDir(process.env, homedir()), work));
}

/**
 * `update` under `lock`, then the doctor's repairs (A11-500), and the exit status of the run: 1 when herdr's upkeep met a plugin step that failed for the first time (A11-287), so the person or the service manager
 * sees the update fail once. The move of the tool, if any, stays applied; the same failure on a later run is held and exits 0. The repairs run after a refused or failed move too, and a repair that fails is a line
 * in the log: it never fails the update. They do not run when another update holds the lock, nor when `current` moved: the code running now is the old release, and the next cycle runs them on the new one.
 * @param options the version or channel to move to, and whether `--force` skips the drain
 * @param deps what the move and its repairs run on
 * @param lock takes the update's lock for the work it is given
 */
export async function runUpdate(options: Parameters<typeof update>[0], deps: UpdateDeps, lock: UpdateLock = (work) => work()): Promise<number> {
  let newFailures = 0;
  const herdr: UpdateDeps["herdr"] = () => { const upkeep = deps.herdr(); newFailures = upkeep.newFailures; return upkeep; };
  await moveThenRepair(deps, lock, () => update(options, { ...deps, herdr }));
  return newFailures > 0 ? 1 : 0;
}

/**
 * Runs `move` under `lock`, then the doctor's repairs when the lock was taken: a refused lock means another update is moving the tool now, so nothing is repaired.
 * @param deps what the repairs run on
 * @param lock takes the update's lock for the work it is given
 * @param move the move of the tool
 */
async function moveThenRepair(deps: UpdateDeps, lock: UpdateLock, move: () => void): Promise<void> {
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
export function update(options: { version: string | undefined; channel: Channel; force?: boolean }, deps: UpdateDeps): boolean {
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

function runUpkeep(deps: UpdateDeps): void {
  keepPlugins(deps);
  keepConventions(deps);
  keepHost(deps);
  keepHerdr(deps);
  sayUpkeep(deps, deps.watchdog());
  sayUpkeep(deps, deps.runsSlice());
}

/**
 * The repair each failing doctor row carries, run as `doctor --fix` runs it (A11-500), with the update's own rules: a row whose fix is a person's (`access`, `frozen`) is left and said, a repair that runs
 * `atomaut update` is not run again, a restart waits while a run is live, and a service that is not running is left as it is. One line in the log for each row it looked at. When `current` is no longer what
 * it was before the move, nothing runs: one line says the next update repairs. Never throws.
 * @param deps what the repairs run on
 * @param before the version `current` named before the move, or null
 */
async function keepRepaired(deps: UpdateDeps, before: string | null): Promise<void> {
  const repaired = await attemptAsync(() => repairUnlessMoved(deps, before));
  if (!repaired.ok) deps.out.error(`atomaut update: the doctor's repairs stopped: ${messageOf(repaired.error)}`);
}

/** The repairs of {@link keepRepaired} with `deps`, or the one line that says they wait when `current` is no longer `before`. THROWS what diagnosing or a repair threw. */
async function repairUnlessMoved(deps: UpdateDeps, before: string | null): Promise<void> {
  const now = deps.current();
  if (now !== before) {
    deps.out.log(`atomaut update: the doctor's repairs wait for the next update, which runs ${now ?? "the new install"}: this one runs the release it moved from`);
    return;
  }
  const lines = await repairAll(await deps.repair.diagnose(), { context: "update", dryRun: false, runsLive: deps.repair.runsLive });
  for (const line of lines) deps.out.log(`atomaut update: ${line}`);
}

/**
 * What the plugins keep true, said as each says it: an error for one that failed, and nothing for one with nothing to say.
 * @param deps the upkeep and the output it is said to
 */
function keepPlugins(deps: UpdateDeps): void {
  for (const { ok, detail } of deps.upkeep()) {
    if (detail === "") continue;
    (ok ? deps.out.log : deps.out.error)(`atomaut update: ${detail}`);
  }
}

/**
 * The conventions plugins, refreshed from their repositories at every update: a plugin that moved is said with its versions, and a step that failed is said as an error. Neither fails the update.
 * @param deps the conventions refresh and the output it is said to
 */
function keepConventions(deps: UpdateDeps): void {
  sayUpkeep(deps, deps.conventions());
}

/**
 * What an upkeep step did, in the update's log: a line for each change, an error line for each step that failed.
 * @param deps the output the lines are said to
 * @param upkeep what the step said and the steps that failed
 * @param upkeep.said the lines for each change
 * @param upkeep.failed the lines for each step that failed
 */
function sayUpkeep(deps: UpdateDeps, { said, failed }: ConventionsUpdate): void {
  for (const line of said) deps.out.log(`atomaut update: ${line}`);
  for (const line of failed) deps.out.error(`atomaut update: ${line}`);
}

/**
 * What the release ships to the agents host, installed from the release that is `current` after the move, or kept (A11-354). Whatever the move did, a refused or failed one included: the host runs
 * what `current` names, and a unit that release ships is on the host or it is a finding. What it changed is said, and a step that failed is an error line that fails nothing.
 * It installs from `current` and never from a checkout, on every run, since a person's `host:install` is refused inside a ticket run. A file edited on the host, or a unit a failed run left, is put right within one ten-minute cycle.
 * @param deps the host install and the output it is said to
 */
function keepHost(deps: UpdateDeps): void {
  sayUpkeep(deps, deps.hostInstall());
}

/**
 * The reading of the host after a move of `current`, kept through `deps` (HEY-37). `from` is what `current` named before the move. Asked for only when `moveTool` answered that it moved: a move whose restart or status write then
 * threw answers nothing, so it keeps no reading, and the next move's entry shows the gap.
 */
function keepHostCheck(deps: UpdateDeps, from: string | null): void {
  const to = deps.current();
  if (to !== null) sayUpkeep(deps, deps.hostCheckHistory({ from, to }));
}

/**
 * herdr's integrations and plugins, kept current at every update (A11-184): what it changed is said, and a step that failed is an error. It runs whatever the move did, a drain included: none
 * of it reaches a live run (ADR 0004), and only the terminal service restarts, when the web UI moved or was reinstalled, or a refused restart is owed. A failure is an error line and does not fail the move; `runUpdate` turns a plugin step that failed
 * for the first time into exit 1.
 * @param deps the herdr upkeep and the output it is said to
 */
function keepHerdr(deps: UpdateDeps): void {
  sayUpkeep(deps, deps.herdr());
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
const installedName = (deps: UpdateDeps): string | null => deps.current() ?? toolVersionAt(deps.root);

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
function moveTool({ version, channel, force = false }: { version: string | undefined; channel: Channel; force?: boolean }, deps: UpdateDeps): boolean {
  if (version !== undefined && channel === "main") throw new UpdateRefusal("--version picks a release, and --channel main follows main: give one of them");
  if (version !== undefined && !isReleaseTag(version)) throw new UpdateRefusal(`--version ${version} is not a release tag such as v0.3.0`);
  const running = TOOL_SERVICES.filter((name) => deps.state(name) === "running");
  deps.fetch(channel);
  const { target, latest, notReleased } = choose(deps, version, channel);
  const installed = installedName(deps);
  sayNotReleased(deps, notReleased, target.name === deps.current() ? target.name : null);
  if (target.name === deps.current()) return stayAt(deps, { target, latest, installed, running, channel });
  const breaking = breakingTo(deps, target, installed, channel);
  const built = deps.build(target.name, target.ref);
  if (built.state === "failed") {
    deps.drain.clear();
    throw new UpdateRefusal(`atomaut stays at ${installed ?? "its current version"}, not moved to ${target.name}, because building it failed: ${built.reason}. Run \`atomaut doctor\`, then update again.`);
  }
  if (built.said !== undefined) deps.out.log(`atomaut update: ${built.said}`);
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
function stayAt(deps: UpdateDeps, { target, latest, installed, running, channel }: { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel }): false {
  deps.drain.clear();
  deps.out.log(`atomaut is at ${target.name}: nothing newer`);
  const noBuild = completeCurrentUi(deps, target.name);
  migrateAndRestart(deps, running);
  finish(deps, channel, { latest, installed });
  if (noBuild !== null) throw new UpdateRefusal(`atomaut is at ${target.name}, but it has no UI build, so the board shows "The UI build is missing": ${noBuild}`);
  return false;
}

function migrateAndRestart(deps: UpdateDeps, running: readonly ServiceName[]): void {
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
 * @param target the release being moved to
 * @param installed the installed release, or null when none is known
 * @param channel `release` or `main`
 */
function breakingTo(deps: UpdateDeps, target: Target, installed: string | null, channel: Channel): ReturnType<typeof breakingLines> {
  if (channel === "main") return [];
  return changelogBreakingLines(deps, target, installed);
}

/**
 * The breaking lines read from the target's changelog. A changelog that cannot be read is treated as breaking, since it is not known not to be: with runs live the move waits, and a wait is bounded.
 * @param deps what reads the changelog
 * @param target the release being moved to
 * @param installed the installed release, or null when none is known
 */
function changelogBreakingLines(deps: UpdateDeps, target: Target, installed: string | null): ReturnType<typeof breakingLines> {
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
function choose(deps: UpdateDeps, version: string | undefined, channel: Channel): Choice {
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
function newestReleased(deps: UpdateDeps, newestFirst: readonly string[], installed: string | null): Readonly<{ tag: string; notReleased: string[] }> {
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
function awaitsUiBuild(deps: UpdateDeps, tag: string): boolean {
  const manifest = attempt(() => deps.git(["show", `refs/tags/${tag}:package.json`]));
  return manifest.ok && declaresUiBuildIn(manifest.value) && deps.released(tag) === "not-yet";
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
function drain(deps: UpdateDeps, { target, latest, installed, channel, live, lines }: { target: Target; latest: string; installed: string | null; channel: Channel; live: number; lines: readonly string[] }): false {
  const earlier = deps.drain.read();
  const since = earlier.kind === "draining" ? earlier.record : null;
  const startedAt = since === null ? deps.now() : Date.parse(since.since);
  deps.drain.write({
    target: target.name, since: new Date(startedAt).toISOString(), deadline: new Date(startedAt + deps.maxDeferHours * HOUR_MS).toISOString(),
    stopped: since?.stopped ?? [], ...(since?.forcedAt === undefined ? {} : { forcedAt: since.forcedAt }),
  });
  deps.out.log(`atomaut update: ${target.name} is breaking (${lines.join("; ")}). ${live} ${live === 1 ? "run is" : "runs are"} live, so it is built and waits: no new run starts, the live runs finish, and any still live `
    + `${deps.maxDeferHours} ${deps.maxDeferHours === 1 ? "hour" : "hours"} after ${new Date(startedAt).toISOString()} are stopped and re-queued. \`atomaut update --force\` applies it now.`);
  recordStatus(deps, channel, { latest, installed: installed ?? target.name });
  return false;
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
function apply(deps: UpdateDeps, { target, latest, installed, running, channel, holdForStarts }: { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel; holdForStarts: boolean }): boolean {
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
function completeCurrentUi(deps: UpdateDeps, name: string): string | null {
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
function sayMigrated(deps: UpdateDeps, migrated: readonly string[]): void {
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
function waitForStarts(deps: UpdateDeps, running: readonly ServiceName[]): void {
  if (!running.includes("instance")) return;
  const startingNow = (): number => deps.startingRuns() ?? 0;
  const runs = (count: number): string => `${count} ${count === 1 ? "run is" : "runs are"}`;
  let starting = startingNow();
  if (starting === 0) return;
  deps.out.log(`atomaut update: ${runs(starting)} starting, so the restart of the instance waits for ${starting === 1 ? "it" : "them"}, for at most ${STARTING_WAIT_MS / MS_PER_SECOND} seconds`);
  for (let waited = 0; starting > 0 && waited < STARTING_WAIT_MS; waited += STARTING_POLL_MS) {
    deps.pause(STARTING_POLL_MS);
    starting = startingNow();
  }
  if (starting > 0) deps.out.log(`atomaut update: ${runs(starting)} still starting after ${STARTING_WAIT_MS / MS_PER_SECOND} seconds, so the instance restarts and the board queues ${starting === 1 ? "it" : "them"} again`);
}

/**
 * Restart the services that ran, so they run the version `current` names. The terminal and herdr are not among them: the terminal runs herdr web UI's code, herdr runs in its own service, and the auto-update timer is what runs this command.
 * @param deps what restarts the services
 * @param running the services that ran before the move
 */
function restartRunning(deps: UpdateDeps, running: readonly ServiceName[]): void {
  for (const name of running) deps.out.log(restartOrLeave(deps, name));
}

/** Restart the service `name` with `deps`, unless it restarts itself at a quiet moment; the line that says which. */
function restartOrLeave(deps: UpdateDeps, name: ServiceName): string {
  if (deps.restartsItself(name)) return `left the ${name} service running: it restarts itself on the version above at its next quiet moment, so a conversation is not cut`;
  deps.restart(name);
  return `restarted the ${name} service so it runs the version above`;
}

function swapTo(deps: UpdateDeps, name: string, installed: string | null): void {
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
function finish(deps: UpdateDeps, channel: Channel, { latest, installed }: { latest: string; installed: string | null }): void {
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
function sayNotReleased(deps: UpdateDeps, tags: readonly string[], staysAt: string | null): void {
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
function recordStatus(deps: UpdateDeps, channel: Channel, { latest, installed }: { latest: string; installed: string }): void {
  const date = (ref: string): string => {
    try {
      return deps.git(["log", "-1", "--format=%cI", ref]).trim();
    } catch {
      return new Date(deps.now()).toISOString();
    }
  };
  deps.status.write({ checkedAt: new Date(deps.now()).toISOString(), channel, installed, latest, latestSince: date(channel === "main" ? "refs/heads/main" : `refs/tags/${latest}`) });
}

/**
 * The production wiring of the update: the real mirror, builds, services, queue and status. Corepack fetches the pinned pnpm the first time, and with no person at a prompt it must not ask.
 * The first update from a checkout seeds the mirror from the checkout's own remote; an install made in version folders has its mirror already.
 * @param upkeep what each enabled plugin keeps true
 * @param newestHerdr herdr's newest version, read before the lock
 */
function defaultUpdateDeps(upkeep: UpdateDeps["upkeep"], newestHerdr: HerdrNewest): UpdateDeps {
  process.env.COREPACK_ENABLE_DOWNLOAD_PROMPT = "0";
  const root = TOOL_ROOT;
  const home = homedir();
  const tool = toolDir(process.env, home);
  const git = mirrorGit(tool);
  const exec: Exec = execFileSync;
  const services = defaultServiceDeps();
  const settings = hostSettings();
  const statusPath = updateStatusPath(process.env, home);
  const drainFile = drainPath(process.env, home);
  return {
    root, git,
    fetch: (channel) => {
      if (!existsSync(join(tool, "repo.git", "HEAD"))) seedMirror(tool, execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8", env: sandboxGitEnv() }).trim(), exec);
      fetchMirror(git, channel);
    },
    build: (name, ref) => buildVersion({ tool, name, ref, exec, pnpm: pinnedPnpm }),
    completeUi: (name) => completeUiBuild({ tool, name }),
    released: (tag) => uiBuildReleased({ tool, tag }),
    swap: (name) => swapCurrent(tool, name),
    current: () => currentVersionName(tool),
    pinned: () => pinnedVersion(),
    state: (name) => serviceState(name, services),
    restart: (name) => restartService(name, services),
    restartsItself: (name) => name === "listener" && restartsItself(dirname(defaultLedgerPath(home)), { now: Date.now(), alive: isAlive }),
    liveRuns: () => readLiveRuns(),
    startingRuns: () => readStartingRuns(),
    pause: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
    inUse: () => versionsInUse(readQueue(), { state: dirname(defaultLedgerPath(home)), now: Date.now(), alive: isAlive }),
    prune: (inUse) => pruneVersions({ tool, inUse, self: root }),
    migrate: () => migrateThroughCurrent({
      tool, oldRoot: root,
      inProcess: () => migrateInstall({ oldRoot: root, tool, home, env: process.env, services, hostPath: hostFilePath(process.env), binDir: settings?.binDir ?? join(home, ".local", "bin") }),
    }),
    drain: { read: () => readDrain(drainFile), write: (record) => writeDrain(drainFile, record), clear: () => clearDrain(drainFile) },
    maxDeferHours: settings?.updateMaxDeferHours ?? 2,
    now: () => Date.now(),
    status: { write: (status) => writeUpdateStatus(statusPath, status) },
    upkeep,
    ...conventionsWiring(settings, home),
    ...herdrWiring(newestHerdr, services),
    ...watchdogWiring(services),
    ...runsSliceWiring(services),
    hostInstall: () => hostInstallUpkeep(tool),
    hostCheckHistory: (move) => recordHostCheck({ tool, path: hostCheckHistoryPath(process.env, home), move }),
    repair: doctorRepairWiring(),
    out: console,
  };
}

/**
 * The releases that must stay: those the runs on `queue` use, and the one a listener that restarts itself still runs, from its note in `state` (fresh at `now`,
 * its process `alive`). Null when the queue cannot be read, so nothing is pruned.
 */
export function versionsInUse(queue: Queue | null, { state, now, alive }: Readonly<{ state: string; now: number; alive: (pid: number) => boolean }>): string[] | null {
  if (queue === null) return null;
  const listener = listenerRelease(state, { now, alive });
  return [...toolRootsInUse(queue), ...(listener === null ? [] : [listener])];
}

/**
 * The production wiring of the update's repairs (A11-500): the doctor's own rows and repairs, read as `atomaut doctor` reads them. The doctor's modules are loaded only when the repairs run, so the move is not slowed by
 * its imports. A queue that cannot be read is taken as live, as `doctor --fix` takes it, so a restart waits.
 */
function doctorRepairWiring(): UpdateDeps["repair"] {
  return {
    diagnose: async () => {
      const { defaultDoctorDeps } = await import("./doctor/machine-deps.ts");
      const { diagnose } = await import("./doctor/diagnose.ts");
      return diagnose(defaultDoctorDeps());
    },
    runsLive: () => (readLiveRuns() ?? 1) > 0,
  };
}

/**
 * The `toolVersion` the host file pins, when it is a release tag (`latest` is no pin).
 * @param env the environment, which names the host file
 */
export function pinnedVersion(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const text = readOrNull(hostFilePath(env));
  if (text === null) return undefined;
  const pinned = attempt(() => (JSON.parse(text) as { toolVersion?: unknown }).toolVersion);
  if (!pinned.ok || pinned.value === undefined || pinned.value === LATEST) return undefined;
  const { value } = pinned;
  if (!isToolVersion(value)) throw new UpdateRefusal(`the host file's toolVersion is ${JSON.stringify(value)}, which is neither "latest" nor a release tag such as v0.3.0: fix it, and the update will not follow the newest release meanwhile`);
  return String(value);
}

/**
 * The production wiring of herdr's upkeep (A11-184): `herdr` is run as the person, the newest release tags are read with `git ls-remote`, the terminal's unit is rewritten and restarted through the
 * service manager, and the newest versions are written to `herdr-status.json` for `doctor`. `newestHerdr` is read before the update's lock, since it is an HTTP read. Exported so the wiring is tested
 * with stand-in services, a stand-in `herdr` and a stand-in git.
 * @param newestHerdr herdr's newest version, read before the lock
 * @param services the service manager, files and env the wiring runs on
 * @param seams a stand-in `herdr` or git for a test
 */
export function herdrWiring(newestHerdr: HerdrNewest, services: ServiceDeps, seams: HerdrSeams = {}): Pick<UpdateDeps, "herdr"> {
  const { env, home } = services;
  return {
    herdr: () => herdrUpkeep({
      ...herdrPluginWiring(services, seams),
      integrations: () => wantedIntegrations(services),
      lastStatus: () => readHerdrStatus(herdrStatusPath(env, home)),
      newestHerdr,
      writeStatus: (status) => writeHerdrStatus(herdrStatusPath(env, home), status),
    }),
  };
}

/** The stand-ins a test hands the herdr wiring: herdr itself, git's tag listing and a plugin's own step. */
type HerdrSeams = Readonly<{ herdr?: HerdrRun; remoteTags?: (repo: string) => string; pluginAction?: PluginActionRun }>;

/**
 * What moving or reinstalling a herdr plugin runs on this machine: `herdr` as the person, `git ls-remote`, the bun found now, and the terminal's unit rewritten and restarted through the service manager. The update's
 * upkeep and `doctor --fix`'s reinstall of a plugin whose build is gone (A11-500) both run it.
 * @param services the service manager, files and env the wiring runs on
 * @param seams a stand-in `herdr` or git for a test
 */
export function herdrPluginWiring(services: ServiceDeps, seams: HerdrSeams = {}): PluginReinstallDeps {
  const { env, home } = services;
  return {
    herdr: seams.herdr ?? runHerdr,
    pluginsJson: () => services.read(join(herdrConfigDir(env, home), "plugins.json")),
    remoteTags: seams.remoteTags ?? gitRemoteTags,
    pluginAction: seams.pluginAction ?? runPluginAction,
    bunDir: () => {
      const bun = findBun(home, env.PATH, services.exists);
      return bun === null ? null : dirname(bun);
    },
    path: env.PATH ?? "/usr/bin:/bin",
    exists: services.exists,
    terminalState: () => serviceState("terminal", services),
    restartTerminal: () => reloadService("terminal", services),
    now: () => Date.now(),
  };
}

/**
 * The production wiring of the watchdog's upkeep (A11-363): a machine whose instance service is registered and whose watchdog service is not, gets the watchdog registered and started. A watchdog that is registered and stopped
 * is a person's `atomaut stop watchdog`, and is left stopped. Exported so the wiring is tested with stand-in services.
 * @param services the service manager, files and env the wiring runs on
 */
export function watchdogWiring(services: ServiceDeps): Pick<UpdateDeps, "watchdog"> {
  return {
    watchdog: () => keepWatchdog(services),
  };
}

function keepWatchdog(services: ServiceDeps): ConventionsUpdate {
  try {
    if (serviceState("instance", services) === "not-registered" || serviceState("watchdog", services) !== "not-registered") return { said: [], failed: [] };
    return registerWatchdog(services);
  } catch (err) {
    return { said: [], failed: [`the watchdog service could not be registered: ${String((err as Error)?.message ?? err).split("\n")[0]}. Run \`atomaut start watchdog\``] };
  }
}

function registerWatchdog(services: ServiceDeps): ConventionsUpdate {
  registerService("watchdog", services);
  return { said: ["registered the watchdog service, which restarts the instance when it stalls: `atomaut stop watchdog` turns it off"], failed: [] };
}

/** The production wiring of the runs slice's upkeep (HEY-141) over `services`, so the slice reaches a host that is already installed. Exported so the wiring is tested with stand-in services. */
export function runsSliceWiring(services: ServiceDeps): Pick<UpdateDeps, "runsSlice"> {
  return { runsSlice: () => runsSliceUpkeep(services) };
}

/** The upkeep of the runs' slice over `services`: what it wrote and the io warning, or why it could not be set up. */
function runsSliceUpkeep(services: ServiceDeps): ConventionsUpdate {
  const done = attempt(() => keepRunsSlice(services));
  if (!done.ok) return { said: [], failed: [`the runs' slice could not be set up: ${messageOf(done.error).split("\n")[0]}`] };
  const wrote = done.value.length === 0 ? [] : [`wrote the slice the runs are accounted in: ${done.value.join(", ")}`];
  return { said: [...wrote, ...ioWeightWarning(services)], failed: [] };
}

/**
 * The production wiring of the conventions refresh (A11-145): the plugins of `settings` are refreshed through `claude`. It runs at every update (A11-169): a new run or round loads the new
 * copy, and a running session keeps the one it started with, since Claude Code keeps each version of a plugin in a folder of its own. Exported so the wiring is tested with a fake `claude`.
 * @param settings the plugins the ticket settings name, or null when there are none
 * @param home the user's home folder
 * @param run runs a program, `claude` by default
 */
export function conventionsWiring(settings: Pick<TicketSettings, "plugins"> | null, home: string, run: Run = runProgram): Pick<UpdateDeps, "conventions"> {
  return {
    conventions: () => (settings === null ? { said: [], failed: [] } : updateConventions(settings.plugins, { run, stateOf: stateOfRecord(home, { record: join(home, ".claude", "plugins", "installed_plugins.json") }) })),
  };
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
