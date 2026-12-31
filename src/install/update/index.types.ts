/**
 * What an update moves and repairs with: the dependencies its move and upkeep run on (`UpdateDependencies`), the lock it takes (`UpdateLock`), the release channel (`Channel`), and the refusal it throws when it cannot move (`UpdateRefusalError`).
 */
import type { StepResult } from "../../plugins/manifest/module.types.ts";
import type { RepairableRow } from "../doctor/doctor-repair.types.ts";
import type { HerdrUpkeep } from "../herdr-upkeep/herdr-upkeep.types.ts";
import type { Move } from "../host/host-check-history.types.ts";
import type { ConventionsUpdate } from "../programs/plugin-install.types.ts";
import type { ServiceName, ServiceState } from "../service.ts";
import type { Build, Git } from "../tool-copy/tool-install.types.ts";
import type { UiAttached } from "./ui-asset.types.ts";
import type { Drain, DrainRecord } from "./update-drain.types.ts";
import type { UpdateStatus } from "./update-safety.types.ts";

export type Channel = "release" | "main";

export type UpdateDependencies = Readonly<{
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
  /** The listener (HEY-374): unloaded on a Mac where no messaging is set. Run at every update, after the move's restarts. Never throws. */
  listener: () => ConventionsUpdate;
  /** The services that keep restarting (HEY-374): a sample of each is taken and each that restarted more than 10 times in the last hour is said as a failure. Never fails the update. Never throws. */
  restarts: () => ConventionsUpdate;
  /**
   * The doctor's rows read now, and whether a run is live (A11-500): after its keep steps the update runs the repair each failing row carries, as `doctor --fix` does, through the same runner. `diagnose` may
   * throw; the update says so and goes on.
   */
  repair: Readonly<{ diagnose: () => Promise<readonly RepairableRow[]>; runsLive: () => boolean }>;
  out: Pick<Console, "log" | "error">;
}>;

/** Runs `work` holding the update's lock, and THROWS without running it when another update holds it. The repairs run after it is released, since a repair may take the lock itself (the UI build's fetch). */
export type UpdateLock = (work: () => void) => void;

/** What a program that failed leaves on its error: its standard error, when it wrote one. */
export type ProgramFailure = { stderr?: unknown };

/** The run a unit is started in: the folder it runs from. */
export type RunDirectory = { cwd: string };
