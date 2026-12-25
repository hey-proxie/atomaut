// @ts-check
/** The types, and the fixed service names, that the modules under `service/` share. */
import type { Exposure } from "../../plugins/contracts/exposure.ts";
import type { PortHost } from "../terminal-holder/holder.ts";
import type { Env } from "../paths.ts";
import type { PluginRelease } from "../terminal-holder/terminal-release.ts";

export const SERVICE_NAMES = Object.freeze(["herdr", "instance", "ui", "terminal", "auto-update", "watchdog", "listener"] as const);
export type ServiceName = (typeof SERVICE_NAMES)[number];

/** The service that runs `atomaut update`, and so the one whose own units an update may be running in. */
export const UPDATER: ServiceName = "auto-update";

/** The services that run the tool's code, which `update` restarts once `current` has moved. herdr is never restarted by an update; the terminal runs the plugin's, and the updater is the one moving it. */
export const TOOL_SERVICES: readonly ServiceName[] = Object.freeze(["instance", "ui", "listener"]);

export type UpdateChannel = "release" | "main";

export type ServiceState = "not-registered" | "stopped" | "running";

/** What a call to `launchctl` or `systemctl` returned. `signal` is the signal that ended the program, when one did and it was not the time limit; a result that exited has none. */
export type RunResult = { status: number | null; stdout: string; stderr: string; signal?: string | null };
export type Run = (file: string, args: string[]) => RunResult;

export type ServiceDeps = Readonly<{
  platform: NodeJS.Platform;
  env: Env;
  home: string;
  uid: number;
  /** The `node` the unit runs the tool with: this process's, so the service runs on the version that registered it. */
  node: string;
  /** The tool path a unit runs: `<tool>/current` for an install in version folders, else the checkout itself. */
  toolRoot: string;
  run: Run;
  exists: (path: string) => boolean;
  /** A file's text, or null when it cannot be read: the host file, herdr's plugin list and the update channel are read through it. */
  read: (path: string) => string | null;
  write: (path: string, text: string) => void;
  commands: Readonly<Record<string, string>>;
  /** The person who started the service, whose exposure program the serve step needs as the operator. */
  user: string;
  /**
   * The exposure plugin the host file enables (A11-162), loaded: it says which port a served service is served on and serves it. The default loads the bundled plugin, running its
   * programs through `run`; a test passes its own.
   */
  exposure?: (host: Record<string, unknown>) => Promise<Exposure>;
  /** Waits `ms` milliseconds, synchronously (`reloadService` and `restartService` are, as `update` is): the wait for launchd to finish a bootout. The default blocks the thread; a test passes a no-op. */
  pause?: (ms: number) => void;
  /** How the server holding the terminal's port is found and ended before the terminal starts (HEY-296). None is read or signalled without it. */
  portHost?: PortHost;
}>;

/** What `startService` returns: the unit, and the address it is served at, or null when it is served on loopback only. */
export type Started = Unit & Readonly<{ address: string | null }>;

/** A second file a unit needs: the oneshot service a systemd timer starts. */
export type Companion = { path: string; text: string };
export type Unit = BeforeWrite & { manager: "launchd" | "systemd"; id: string; path: string; text: string; log: string | null; companion: Companion | null; interval: boolean };

/** What must be so before a unit is written (`prepareUnit`): the release it runs is copied into place, and a unit with nothing to run is refused, though it can still be found, stopped and asked about. */
type BeforeWrite = { release?: PluginRelease; unrunnable?: string };

/** What a service runs, before it is written for a service manager. */
export type Program = Readonly<BeforeWrite & {
  description: string;
  argv: string[];
  environment: Record<string, string>;
  workingDirectory: string;
  /** Runs `atomaut`, whose exit 2 is a refusal a restart does not mend. */
  tool: boolean;
  /** Run every this many seconds, or null to run all the time. */
  everySeconds: number | null;
}>;

/** What a unit file is written from: the program, and the log file its output is appended to. */
export type UnitSource = Program & { log: string };

/** The service a launchctl step acts on: its name, its plist, and the machine's seams. */
export type LaunchdAgent = Readonly<{ name: ServiceName; unit: Unit; deps: ServiceDeps }>;

/** What schedules a service: its timer under systemd, and its job's label under launchd. */
export type ScheduleNames = Readonly<{ timer: string; launchd: string }>;

/** A call, and whether its result says that the schedule is disabled. */
export type DisabledProbe = Readonly<{ file: "launchctl" | "systemctl"; args: string[]; isDisabled: (result: RunResult) => boolean }>;
