// @ts-check
/** The types that the modules under `service/` share: the machine they read, the programs and units they write, and the calls they make. */
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import type { PortHost } from "../terminal-holder/index.types.ts";
import type { Environment } from "../paths.types.ts";
import type { PluginRelease } from "../terminal-holder/index.types.ts";
import type { ServiceName } from "./service-types.ts";

/** Whether automatic updates run: `release` follows tagged releases, `main` follows the main branch. */
export type UpdateChannel = "release" | "main";

/** Whether a registered service is running, stopped, or not registered with its service manager. */
export type ServiceState = "not-registered" | "stopped" | "running";

/** What a call to `launchctl` or `systemctl` returned. `signal` is the signal that ended the program, when one did and it was not the time limit; a result that exited has none. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- Node's spawnSync gives signal null when no signal ended the program (spawnSync's own type); runGuarded (command-runs.ts:41) and its refusal and timeout returns leave the key out instead, and test fakes give it null the way spawnSync does
export type RunResult = { status: number | null; stdout: string; stderr: string; signal?: string | null };

/** A call to `launchctl` or `systemctl`, made synchronously. */
export type Run = (file: string, arguments_: string[]) => RunResult;

/** A check on a path: whether it exists, or whether it is a file. */
export type PathCheck = (path: string) => boolean;

/** A line of text a warning is printed with. */
export type WarnLine = (line: string) => void;

/** The machine a service is installed on: its seams, and the paths and identity it acts for. */
export type ServiceDependencies = Readonly<{
  platform: NodeJS.Platform;
  env: Environment;
  home: string;
  uid: number;
  /** The `node` the unit runs the tool with: this process's, so the service runs on the version that registered it. */
  node: string;
  /** The tool path a unit runs: `<tool>/current` for an install in version folders, else the checkout itself. */
  toolRoot: string;
  run: Run;
  exists: PathCheck;
  /** A file's text, or null when it cannot be read: the host file, herdr's plugin list and the update channel are read through it. */
  read: ReadText;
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

/** What must be so before a unit is written (`prepareUnit`): the release it runs is copied into place, and a unit with nothing to run is refused, though it can still be found, stopped and asked about. */
export type BeforeWrite = { release?: PluginRelease; unrunnable?: string };

/** A service's unit: how its manager runs it, the files it is written to, and the log it appends to. */
export type Unit = BeforeWrite & { manager: "launchd" | "systemd"; id: string; path: string; text: string; log: string | null; companion: Companion | null; interval: boolean };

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
export type LaunchdAgent = Readonly<{ name: ServiceName; unit: Unit; deps: ServiceDependencies }>;

/** What schedules a service: its timer under systemd, and its job's label under launchd. */
export type ScheduleNames = Readonly<{ timer: string; launchd: string }>;

/** A call, and whether its result says that the schedule is disabled. */
export type DisabledProbe = Readonly<{ file: "launchctl" | "systemctl"; args: string[]; isDisabled: (result: RunResult) => boolean }>;

/** The text of a file, read by path: null when the file cannot be read. */
export type ReadText = (path: string) => string | null;
