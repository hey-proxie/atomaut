/**
 * Split out of `src/install/update.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: Channel, UpdateDeps, awaitsUiBuild, completeCurrentUi, conventionsWiring, doctorRepairWiring, finish, keepConventions, keepHerdr, keepHost, keepHostCheck, keepPlugins, keepRepaired, recordStatus, repairUnlessMoved, runUpkeep, sayUpkeep, versionsInUse. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { join } from "node:path";
import { type ServiceName, type ServiceState } from "./service.ts";
import { readLiveRuns } from "./instance-queue.ts";
import { toolRootsInUse } from "../ticket-mode/queue/queue-pins.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../ticket-mode/settings.ts";
import { declaresUiBuildIn, type UiAttached } from "./ui-asset.ts";
import {
  runProgram, stateOfRecord, updateConventions, type ConventionsUpdate, type Run,
} from "./plugin-install.ts";
import { type UpdateStatus } from "./update-safety.ts";
import { type Drain, type DrainRecord } from "./update-drain.ts";
import { type Build, type Git } from "./tool-install.ts";
import { listenerRelease } from "../messaging/release-watch.ts";
import type { StepResult } from "../plugins/manifest.ts";
import { type HerdrUpkeep } from "./herdr-upkeep.ts";
import { type Move } from "./host-check-history.ts";
import { messageOf, repairAll, type RepairableRow } from "./doctor-repair.ts";
import { attempt, attemptAsync } from "../lib/attempt.ts";

export type Channel = "release" | "main";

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

export function runUpkeep(deps: UpdateDeps): void {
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
 */
export async function keepRepaired(deps: UpdateDeps, before: string | null): Promise<void> {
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

/** What the plugins keep true, said as each says it: an error for one that failed, and nothing for one with nothing to say. */
function keepPlugins(deps: UpdateDeps): void {
  for (const { ok, detail } of deps.upkeep()) {
    if (detail === "") continue;
    (ok ? deps.out.log : deps.out.error)(`atomaut update: ${detail}`);
  }
}

/** The conventions plugins, refreshed from their repositories at every update: a plugin that moved is said with its versions, and a step that failed is said as an error. Neither fails the update. */
function keepConventions(deps: UpdateDeps): void {
  sayUpkeep(deps, deps.conventions());
}

/**
 * What the release ships to the agents host, installed from the release that is `current` after the move, or kept (A11-354). Whatever the move did, a refused or failed one included: the host runs
 * what `current` names, and a unit that release ships is on the host or it is a finding. What it changed is said, and a step that failed is an error line that fails nothing.
 */
function keepHost(deps: UpdateDeps): void {
  sayUpkeep(deps, deps.hostInstall());
}

/**
 * The reading of the host after a move of `current`, kept through `deps` (HEY-37). `from` is what `current` named before the move. Asked for only when `moveTool` answered that it moved: a move whose restart or status write then
 * threw answers nothing, so it keeps no reading, and the next move's entry shows the gap.
 */
export function keepHostCheck(deps: UpdateDeps, from: string | null): void {
  const to = deps.current();
  if (to !== null) sayUpkeep(deps, deps.hostCheckHistory({ from, to }));
}

/**
 * herdr's integrations and plugins, kept current at every update (A11-184): what it changed is said, and a step that failed is an error. It runs whatever the move did, a drain included: none
 * of it reaches a live run (ADR 0004), and only the terminal service restarts, when the web UI moved or was reinstalled, or a refused restart is owed. A failure is an error line and does not fail the move; `runUpdate` turns a plugin step that failed
 * for the first time into exit 1.
 */
function keepHerdr(deps: UpdateDeps): void {
  sayUpkeep(deps, deps.herdr());
}

/** What an upkeep step did, in the update's log: a line for each change, an error line for each step that failed. */
function sayUpkeep(deps: UpdateDeps, { said, failed }: ConventionsUpdate): void {
  for (const line of said) deps.out.log(`atomaut update: ${line}`);
  for (const line of failed) deps.out.error(`atomaut update: ${line}`);
}

/**
 * Whether the release `tag` is yet to be released (A11-284): it declares a UI build (`atomaut.shipsUiBuild` in its `package.json`) and CI has not attached it. A manifest that cannot be read and a probe that cannot tell are not "not yet": the tag is targeted and the build reports the real failure.
 */
export function awaitsUiBuild(deps: UpdateDeps, tag: string): boolean {
  const manifest = attempt(() => deps.git(["show", `refs/tags/${tag}:package.json`]));
  return manifest.ok && declaresUiBuildIn(manifest.value) && deps.released(tag) === "not-yet";
}

/**
 * The folder `current` names, given the UI build its release declares when it has none (A11-191). The release that first ships the build is installed by the previous version's update, which does not
 * know of it, so this version's own update completes it. @returns why the build could not be had, or null when the folder has it (A11-266): the caller finishes the update and then refuses, because
 * an update that leaves the board without its UI build must not exit as a success.
 */
export function completeCurrentUi(deps: UpdateDeps, name: string): string | null {
  const done = deps.completeUi(name);
  if (done.state === "failed") return done.reason;
  if (done.said !== undefined) deps.out.log(`atomaut update: ${done.said}`);
  return null;
}

/** The status file, and the folders no run uses any more. A queue that cannot be read prunes nothing. */
export function finish(deps: UpdateDeps, channel: Channel, { latest, installed }: { latest: string; installed: string | null }): void {
  const inUse = deps.inUse();
  if (inUse !== null) {
    const removed = deps.prune(inUse);
    if (removed.length > 0) deps.out.log(`atomaut update: removed ${removed.join(", ")}, which no run uses`);
  }
  recordStatus(deps, channel, { latest, installed: installed ?? latest });
}

/** Writes what this run saw: the install, and the newest release that is released. `doctor` reads it, so an unreleased tag is never a version to be behind. */
export function recordStatus(deps: UpdateDeps, channel: Channel, { latest, installed }: { latest: string; installed: string }): void {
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
 * The releases that must stay: those the runs on `queue` use, and the one a listener that restarts itself still runs, from its note in `state` (fresh at `now`,
 * its process `alive`). Null when the queue cannot be read, so nothing is pruned.
 */
export function versionsInUse(queue: Queue | null, { state, now, alive }: Readonly<{ state: string; now: number; alive: (pid: number) => boolean }>): string[] | null {
  if (queue === null) return null;
  const listener = listenerRelease(state, { now, alive });
  return [...toolRootsInUse(queue), ...(listener === null ? [] : [listener])];
}

/**
 * The production wiring of the update's repairs (A11-500): the doctor's own rows and repairs, read as `atomaut doctor` reads them. `doctor.ts` is loaded only when the repairs run, so the move is not slowed by
 * its imports. A queue that cannot be read is taken as live, as `doctor --fix` takes it, so a restart waits.
 */
export function doctorRepairWiring(): UpdateDeps["repair"] {
  return {
    diagnose: async () => {
      const { defaultDoctorDeps, diagnose } = await import("./doctor.ts");
      return diagnose(defaultDoctorDeps());
    },
    runsLive: () => (readLiveRuns() ?? 1) > 0,
  };
}

/**
 * The production wiring of the conventions refresh (A11-145): the plugins of `settings` are refreshed through `claude`. It runs at every update (A11-169): a new run or round loads the new
 * copy, and a running session keeps the one it started with, since Claude Code keeps each version of a plugin in a folder of its own. Exported so the wiring is tested with a fake `claude`.
 */
export function conventionsWiring(settings: Pick<TicketSettings, "plugins"> | null, home: string, run: Run = runProgram): Pick<UpdateDeps, "conventions"> {
  return {
    conventions: () => (settings === null ? { said: [], failed: [] } : updateConventions(settings.plugins, { run, stateOf: stateOfRecord(home, { record: join(home, ".claude", "plugins", "installed_plugins.json") }) })),
  };
}
