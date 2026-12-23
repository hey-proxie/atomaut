// @ts-check
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir, userInfo, constants } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { COMMANDS } from "../commands.ts";
import { agentOrgHome, hostFilePath, hostGhConfigDir, readOrNull, TOOL_ROOT, type Env } from "./paths.ts";
import { findBun } from "./bun.ts";
import { herdrConfigDir, pluginRoot, terminalProgram, terminalTarget } from "./terminal.ts";
import { missingSourceBuild, pluginRelease, stagedReleaseDir, stageRelease, type PluginRelease } from "./terminal-release.ts";
import { loadActive, realPluginDeps } from "../plugins/active.ts";
import { readLiveRuns } from "./instance-queue.ts";
import { refuseUnderTests } from "../plugins/real-seams.ts";
import type { Exposure } from "../plugins/contracts/exposure.ts";
import type { PluginDeps } from "../plugins/manifest.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { toolEntryOf, UPDATE_INTERVAL_SECONDS } from "./tool-versions.ts";
import { cgroupPath, HERDR_UNIT, hostHerdrPlace } from "./herdr-place.ts";
import { APPLY_WEIGHTS, IO_NOT_DELEGATED, memoryLines, RUNS_SLICE, RUNS_SLICE_TEXT, RUNS_WEIGHTS_DROPIN, RUNS_WEIGHTS_TEXT } from "./service-memory.ts";
import type { MoveDeps } from "./herdr-move.ts";
import { resolveProviders } from "../ticket-mode/providers.ts";
import { uiPortOf } from "../ticket-mode/settings.ts";
import { writeAtomic } from "./write-atomic.ts";
import { MS_PER_SECOND } from "./time-limit.ts";
import { TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { stableNode } from "./listener-service.ts";
import { unitEnvironment, type UnitEnvironment } from "./unit-environment.ts";
import { attempt } from "../lib/attempt.ts";
import { UPDATES_OFF_TEXT, updatesOffPath } from "./update-safety.ts";
import { REFUSED_EXIT, REFUSED_EXIT_ENV } from "./refused-exit.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import { freeTerminalPort, type PortHost } from "./terminal-holder/holder.ts";
import { procPortHost } from "./terminal-holder/proc-host.ts";

export { ServiceRefusal };

/** Service name -> the `atomaut` command it runs, and the arguments after it. */
export const SERVICE_COMMANDS = Object.freeze({
  instance: Object.freeze({ command: "ticket:serve", args: Object.freeze(["--no-open"]) }),
  ui: Object.freeze({ command: "ticket:ui", args: Object.freeze(["--no-open"]) }),
  watchdog: Object.freeze({ command: "ticket:watchdog", args: Object.freeze([] as string[])}),
});

export const SERVICE_NAMES = Object.freeze(["herdr", "instance", "ui", "terminal", "auto-update", "watchdog", "listener"] as const);
export type ServiceName = (typeof SERVICE_NAMES)[number];
/** The service that runs `atomaut update`, and so the one whose own units an update may be running in. */
export const UPDATER: ServiceName = "auto-update";
/** The services that run the tool's code, which `update` restarts once `current` has moved. herdr is never restarted by an update; the terminal runs the plugin's, and the updater is the one moving it. */
export const TOOL_SERVICES: readonly ServiceName[] = Object.freeze(["instance", "ui", "listener"]);
export { UPDATE_INTERVAL_SECONDS };
/** How often the `watchdog` service runs `atomaut ticket:watchdog` (A11-363): the longest a stall goes unseen is a minute past its limit. */
export const WATCHDOG_INTERVAL_SECONDS = 60;
/** The services the instance's unit and the terminal's `Want=` and start after: starting either starts herdr, and a restart of either leaves it alone. */
const NEEDS_HERDR: readonly ServiceName[] = ["instance", "terminal"];
export type UpdateChannel = "release" | "main";
/** The file that names the channel `auto-update` follows; absent or anything else is `release`.
 * @param env the environment, which may name the agent-org home
 * @param home the person's home folder, which the agent-org home is under when the environment names none
 */
export const updateChannelPath = (env: Env, home: string) => join(agentOrgHome(env, home), "update-channel");
export type ServiceState = "not-registered" | "stopped" | "running";

/** What a call to `launchctl` or `systemctl` returned. */
export type RunResult = { status: number | null; stdout: string; stderr: string };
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

/** A served service that started on loopback, and whose entry on the network was then refused: it runs, and the exposure does not reach it. */
export class TailnetRefusal extends ServiceRefusal {}

/** A service the exposure serves: `ui` or `terminal`, the port it is served on, the loopback port it listens on and the exposure proxies to, and the exposure that serves it. */
type Served = Readonly<{ name: "ui" | "terminal"; port: number; local: number; exposure: Exposure }>;

/** What `startService` returns: the unit, and the address it is served at, or null when it is served on loopback only. */
export type Started = Unit & Readonly<{ address: string | null }>;

/** The longest one `launchctl`, `systemctl` or `herdr` call may take: the limit `agent-tool-update.ts` gives herdr. A call that passes it is killed and answers a non-zero result that says so. */
const RUN_TIMEOUT_MS = 120_000;

const defaultRun: Run = (file, args) => runWithin(file, args, RUN_TIMEOUT_MS);

/**
 * `spawnSync` with a time limit (A11-225): a call that does not finish in `timeoutMs` is a failed result whose `stderr` names it, never a wait without an end.
 * The exposure's `tailscale` goes through here when the service runs it itself, so a test that reaches it is refused as `realExec` refuses it (A11-279).
 * @param file the program to run
 * @param args its arguments
 * @param timeoutMs the time limit in milliseconds
 */
export function runWithin(file: string, args: readonly string[], timeoutMs: number): RunResult {
  const refused = refuseUnderTests(file, process.env);
  if (refused !== null) return { status: null, stdout: "", stderr: refused };
  const result = spawnSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") return { status: null, stdout: "", stderr: `\`${[file, ...args].join(" ")}\` did not finish within ${timeoutMs / MS_PER_SECOND}s` };
  if (result.error) return { status: null, stdout: "", stderr: result.error.message };
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A systemd value in double quotes: `%` is a specifier, `$` a variable, and `\` and `"` are the quoting's own.
 * @param text the value to write in quotes
 */
const systemdQuoted = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
/** A systemd path with no quotes, as `WorkingDirectory=` takes it: systemd reads a quote as part of the path and refuses the unit. Only `%` is a specifier there.
 * @param text the path to write
 */
const systemdPath = (text: string) => text.replace(/%/g, "%%");

/**
 * The PATH a service runs with: the caller's, without a relative or empty entry and without a project's `node_modules/.bin`, which `pnpm run` and `pnpm exec`
 * put first and which would then answer for `git`, `gh` and `claude` in every run.
 * @param path the PATH the caller has, which may be unset
 */
export const servicePath = (path: string | undefined) =>
  (path ?? "").split(":").filter((dir) => dir.startsWith("/") && !/\/node_modules\/\.bin\/?$/.test(dir)).join(":") || "/usr/local/bin:/usr/bin:/bin";

/** A second file a unit needs: the oneshot service a systemd timer starts. */
export type Companion = { path: string; text: string };
export type Unit = BeforeWrite & { manager: "launchd" | "systemd"; id: string; path: string; text: string; log: string | null; companion: Companion | null; interval: boolean };

/** What must be so before a unit is written (`prepareUnit`): the release it runs is copied into place, and a unit with nothing to run is refused, though it can still be found, stopped and asked about. */
type BeforeWrite = { release?: PluginRelease; unrunnable?: string };

/** What a service runs, before it is written for a service manager. */
type Program = Readonly<BeforeWrite & {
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
type UnitSource = Program & { log: string };

/** The unit's place in the manager's namespace: `gui/<uid>/<label>` for launchd.
 * @param unit the unit, whose id names its label
 * @param deps the machine, whose uid names the user's domain
 */
const launchdTarget = (unit: Unit, deps: ServiceDeps) => `gui/${deps.uid}/${unit.id}`;

const BOOTOUT_WAIT_SECONDS = 25;
/** How long a bootout is waited for: launchd gives a job `ExitTimeOut` (20 s by default) to exit before it kills it, so a little longer than that. */
const BOOTOUT_WAIT_MS = BOOTOUT_WAIT_SECONDS * 1000;
const BOOTOUT_POLL_MS = 250;
/** `launchctl bootout` exits with these when the label is not loaded (3: no such process, 113: could not find service): the state it was asked for. */
const LABEL_NOT_LOADED: readonly (number | null)[] = [3, 113];
/** The line launchctl ends a failed bootstrap with, which sends a person to `sudo` for what a user agent never needs it for. */
const ROOT_ADVICE = /^Try re-running the command as root for richer errors\.?$/im;

const sleepSync = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** The service a launchctl step acts on: its name, its plist, and the machine's seams. */
type LaunchdAgent = Readonly<{ name: ServiceName; unit: Unit; deps: ServiceDeps }>;

/** What a launchd failure was doing, which picks the sentence that says what did not happen and the one command that undoes the failure. */
type LaunchdStep = "enable" | "disable" | "stop" | "restart" | "register";
const LAUNCHD_PROBLEM: Readonly<Record<LaunchdStep, string>> = { enable: "could not be enabled", disable: "could not be disabled", stop: "did not stop", restart: "did not restart", register: "did not load" };

/** A launchctl command that failed: the step it was part of, the command line, and what launchctl said. */
type LaunchdFailure = Readonly<{ step: LaunchdStep; command: string; said: string }>;

const isLoaded = ({ unit, deps }: LaunchdAgent) => deps.run("launchctl", ["print", launchdTarget(unit, deps)]).status === 0;

const bootstrap = (agent: LaunchdAgent) => launchctlMust(agent, "register", ["bootstrap", `gui/${agent.deps.uid}`, agent.unit.path]);

/** Runs `launchctl <args>`. REFUSES, in {@link launchdRefusal}'s words, any exit but 0.
 * @param agent the service the command acts on
 * @param step what the command was doing
 * @param args the launchctl arguments
 */
function launchctlMust(agent: LaunchdAgent, step: LaunchdStep, args: string[]): void {
  const result = agent.deps.run("launchctl", args);
  if (result.status !== 0) throw launchdRefusal(agent, failureOf(step, args, result));
}

/** What launchctl said to a command that failed, without the advice to run as root, or its exit status when it said nothing.
 * @param step the step the command was part of
 * @param args the arguments the command ran with
 * @param result what the command returned
 */
function failureOf(step: LaunchdStep, args: string[], result: RunResult): LaunchdFailure {
  const said = (result.stderr || result.stdout).replace(ROOT_ADVICE, "").trim();
  return { step, command: `launchctl ${args.join(" ")} failed`, said: said || `exit ${result.status}` };
}

/** The refusal for a failed launchctl step: which service, what launchctl said, and the one line that fixes it by hand. Never "re-run as root". PURE.
 * @param agent the service: its name, its unit and the machine
 * @param agent.name the service's name, such as `herdr`
 * @param agent.unit the unit the service runs under
 * @param agent.deps the machine
 * @param failure the launchctl command that failed
 * @param failure.step the step that failed
 * @param failure.command the launchctl command line that failed
 * @param failure.said what launchctl said about it
 */
function launchdRefusal({ name, unit, deps }: LaunchdAgent, { step, command, said }: LaunchdFailure): ServiceRefusal {
  const target = launchdTarget(unit, deps);
  const byHand = `launchctl bootout ${target}; launchctl bootstrap gui/${deps.uid} ${unit.path}`;
  const fix = {
    enable: `launchctl enable ${target}`,
    disable: `launchctl disable ${target}`,
    stop: `launchctl bootout ${target}`,
    restart: byHand,
    register: byHand,
  }[step];
  return new ServiceRefusal(`the ${name} service (${unit.id}) ${LAUNCHD_PROBLEM[step]}: ${command}: ${said.replace(/\.$/, "")}. To fix it by hand, run: ${fix}`);
}

/**
 * Load the plist just written for a job that is running (an interval job: loaded), since a loaded job keeps the plist it was loaded with (A11-266): booted out, waited for, and bootstrapped. A job that is not loaded is left as it is,
 * for `atomaut start`, and herdr is never booted out, because that ends every worker's pane. REFUSES, as `bootoutAndWait` and `bootstrap` do, when launchctl does.
 * `serviceState` counts an interval job as running while it is loaded, and a daemon only while it runs, so a daemon left loaded after it exited is not started here.
 * @param name the service
 * @param unit the unit, whose plist was just written
 * @param deps the machine
 * @returns whether the job was loaded again
 */
export function reloadRewrittenLaunchd(name: ServiceName, unit: Unit, deps: ServiceDeps): boolean {
  const agent = { name, unit, deps };
  if (name === "herdr" || serviceState(name, deps) !== "running") return false;
  bootoutAndWait(agent);
  bootstrap(agent);
  return true;
}

/** Boots the label out and waits until launchd no longer lists it, because a bootstrap sent while it is listed fails with `Bootstrap failed: 5`. REFUSES a label still listed after the wait.
 * @param agent the service, its unit and the machine
 */
function bootoutAndWait(agent: LaunchdAgent): void {
  const { unit, deps } = agent;
  const target = launchdTarget(unit, deps);
  const args = ["bootout", target];
  const booted = deps.run("launchctl", args);
  if (booted.status !== 0 && !LABEL_NOT_LOADED.includes(booted.status)) throw launchdRefusal(agent, failureOf("register", args, booted));
  const pause = deps.pause ?? sleepSync;
  for (let waited = 0; isLoaded(agent); waited += BOOTOUT_POLL_MS) {
    if (waited >= BOOTOUT_WAIT_MS) throw launchdRefusal(agent, { step: "register", command: `launchctl bootout ${target} did not finish`, said: `the service is still loaded after ${BOOTOUT_WAIT_SECONDS} s` });
    pause(BOOTOUT_POLL_MS);
  }
}

/** The one call that says whether a registered service runs, and how its result is read; `not-registered` when no call is needed (A11-478: shared by the synchronous and asynchronous reads). */
type StateProbe = "not-registered" | Readonly<{ file: "launchctl" | "systemctl"; args: string[]; stateOf: (result: RunResult) => ServiceState }>;

/** Whether `name` is registered, and if so whether it runs. A service this version or this platform cannot run is not registered.
 * @param name the service
 * @param deps the machine
 */
export function serviceState(name: ServiceName, deps: ServiceDeps): ServiceState {
  const probe = stateProbe(name, deps);
  return probe === "not-registered" ? probe : probe.stateOf(deps.run(probe.file, probe.args));
}

/** How to tell whether `name` runs. A service this version or this platform cannot run is not registered.
 * An interval job is between runs nearly always, so loaded counts as running for it.
 * @param name the service
 * @param deps the machine
 */
function stateProbe(name: ServiceName, deps: ServiceDeps): StateProbe {
  const unit = unitOrNull(name, deps);
  if (unit === null || !deps.exists(unit.path)) return "not-registered";
  if (unit.manager === "launchd") {
    return { file: "launchctl", args: ["print", launchdTarget(unit, deps)],
      stateOf: (printed) => {
        const running = printed.status === 0 && (unit.interval || /^\s*state = running\s*$/m.test(printed.stdout));
        return running ? "running" : "stopped";
      } };
  }
  return { file: "systemctl", args: ["--user", "is-active", unit.id], stateOf: (result) => (result.stdout.trim() === "active" ? "running" : "stopped") };
}

/**
 * Whether automatic updates are off on purpose: nothing runs them, and they are marked so or registered with a timer that a person disabled. A disabled timer beside an old-named unit is an unfinished rename, not a choice.
 * @param deps the machine
 */
export function areUpdatesOff(deps: ServiceDeps): boolean {
  if (serviceState(UPDATER, deps) === "running" || isOldScheduleActive(deps)) return false;
  if (areUpdatesMarkedOff(deps)) return true;
  const unit = unitOrNull(UPDATER, deps);
  if (unit === null || !deps.exists(unit.path) || hasOldUnit(UPDATER, deps)) return false;
  const { file, args, isDisabled } = disabledProbe(UPDATER_NAMES, deps);
  return isDisabled(deps.run(file, args));
}

/**
 * Whether the auto-update still runs on its schedule under its old name.
 * @param deps the machine
 */
function isOldScheduleActive(deps: ServiceDeps): boolean {
  if (!hasOldUnit(UPDATER, deps)) return false;
  const { timer, launchd } = oldUnitNames(UPDATER);
  if (deps.platform === "darwin") return deps.run("launchctl", ["print", `gui/${deps.uid}/${launchd}`]).status === 0;
  return deps.run("systemctl", ["--user", "is-active", timer]).stdout.trim() === "active";
}

/**
 * Whether a person's `atomaut stop auto-update` or `onboard --no-auto-update` is on record: the file that says so stands.
 * @param deps the machine
 */
export const areUpdatesMarkedOff = (deps: Pick<ServiceDeps, "env" | "home" | "exists">): boolean => deps.exists(updatesOffPath(deps.env, deps.home));

/** What schedules a service: its timer under systemd, and its job's label under launchd. */
export type ScheduleNames = Readonly<{ timer: string; launchd: string }>;

/** What schedules the auto-update, as it is named now. */
export const UPDATER_NAMES: ScheduleNames = Object.freeze({ timer: `atomaut-${UPDATER}.timer`, launchd: `io.github.atomaut.${UPDATER}` });

/** A call, and whether its result says that the schedule is disabled. */
export type DisabledProbe = Readonly<{ file: "launchctl" | "systemctl"; args: string[]; isDisabled: (result: RunResult) => boolean }>;

/**
 * The one call that says whether a timer or an interval job is kept from starting, and how its answer is read (HEY-280).
 * @param names the timer and the label
 * @param deps the machine
 */
export function disabledProbe(names: ScheduleNames, deps: Pick<ServiceDeps, "platform" | "uid">): DisabledProbe {
  if (deps.platform !== "darwin") return { file: "systemctl", args: ["--user", "is-enabled", names.timer], isDisabled: ({ stdout }) => stdout.trim() === "disabled" };
  const said = ["disabled", "true"].map((word) => `"${names.launchd}" => ${word}`);
  return { file: "launchctl", args: ["print-disabled", `gui/${deps.uid}`], isDisabled: ({ stdout }) => said.some((words) => stdout.includes(words)) };
}

/** The unit of `name`, or null when `unitFor` refuses it over `deps`. */
function unitOrNull(name: ServiceName, deps: ServiceDeps): Unit | null {
  try {
    return unitFor(name, deps);
  } catch (err) {
    if (err instanceof ServiceRefusal) return null;
    throw err;
  }
}

/**
 * The unit file that runs `name`. PURE over `deps`. REFUSES a platform with neither launchd nor systemd, and a service `programFor` refuses.
 * It is written here and not in `host-units.ts`, whose templates need a project's declaration and are all installed by `host:install`: a laptop has no project, and an org host must not start a board because a template appeared.
 */
export function unitFor(name: ServiceName, deps: ServiceDeps): Unit {
  if (deps.platform !== "darwin" && deps.platform !== "linux") {
    throw new ServiceRefusal(`atomaut runs its services under launchd (macOS) or systemd (Linux), and this machine is ${deps.platform}`);
  }
  const { description, argv, environment, workingDirectory, tool, everySeconds, ...beforeWrite } = programFor(name, deps);
  const log = join(agentOrgHome(deps.env, deps.home), "logs", `${name}.log`);
  if ([...argv, ...Object.values(environment), workingDirectory, log].some((value) => /[\n\r]/.test(value))) {
    throw new ServiceRefusal("a path holds a line break, which no unit file can carry");
  }
  const source: UnitSource = { description, argv, environment, workingDirectory, tool, everySeconds, log };
  return { ...(deps.platform === "darwin" ? launchdUnit(name, deps, source) : systemdUnit(name, deps, source)), ...beforeWrite };
}

/** What `name` runs. PURE over `deps`, but for the real path of a terminal's release. REFUSES a service the command table lacks, and a terminal with no plugin installed, or with neither a release nor bun. */
function programFor(name: ServiceName, deps: ServiceDeps): Program {
  if (name === "herdr") return herdrProgram(deps);
  if (name === "instance" || name === "ui") return commandProgram(name, deps);
  if (name === "auto-update") return autoUpdateProgram(deps);
  if (name === "watchdog") return watchdogProgram(deps);
  if (name === "listener") return listenerProgram(deps);
  return terminalServiceProgram(deps);
}

/** The herdr server over `deps`. The workers' panes inherit its environment (they inherited the instance's), and its working directory is the home: a version folder can be pruned under a server that sat in it. */
function herdrProgram(deps: ServiceDeps): Program {
  const herdr = herdrBinary(servicePath(deps.env.PATH), deps.exists);
  if (herdr === null) throw new ServiceRefusal(`the herdr service runs \`herdr\`, and this machine has none on PATH. Run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, then start the herdr service again.`);
  const session = herdrSessionOfHost(deps);
  return { description: `herdr server for the ${session} herdr session (the workers' terminals)`, argv: [herdr, "--session", session, "server"], environment: toolEnvironment(deps),
    workingDirectory: agentOrgHome(deps.env, deps.home), tool: false, everySeconds: null };
}

/**
 * The `atomaut` command the service `name` runs, over `deps`. A command the table lacks is refused by name, so a checkout older than the split says so and starts nothing.
 */
function commandProgram(name: "instance" | "ui", deps: ServiceDeps): Program {
  const { command, args } = SERVICE_COMMANDS[name];
  if (!Object.hasOwn(deps.commands, command)) {
    throw new ServiceRefusal(`the ${name} service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  }
  return { description: `atomaut ${name} service (atomaut ${command})`, argv: toolArgv(deps, [command, ...args]), environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: null };
}

/**
 * On a ticket-mode machine nothing else moves the tool, so without this a merged fix never reached the running instance.
 * @param deps the machine
 */
function autoUpdateProgram(deps: ServiceDeps): Program {
  if (!Object.hasOwn(deps.commands, "update")) throw new ServiceRefusal("the auto-update service runs `atomaut update`, which this version of atomaut does not have");
  const channel = updateChannel(deps);
  return {
    description: `atomaut auto-update: atomaut update${channel === "main" ? " --channel main" : ""}, every ten minutes`,
    argv: toolArgv(deps, ["update", ...(channel === "main" ? ["--channel", "main"] : [])]),
    environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: UPDATE_INTERVAL_SECONDS,
  };
}

function watchdogProgram(deps: ServiceDeps): Program {
  const { command } = SERVICE_COMMANDS.watchdog;
  if (!Object.hasOwn(deps.commands, command)) throw new ServiceRefusal(`the watchdog service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: "atomaut watchdog: atomaut ticket:watchdog, every minute, restarts the instance when it is stalled", argv: toolArgv(deps, [command]), environment: toolEnvironment(deps),
    workingDirectory: deps.toolRoot, tool: true, everySeconds: WATCHDOG_INTERVAL_SECONDS };
}

/**
 * The voice listener over `deps`: `messaging:listen`, run by node itself so that node is the program macOS gives the microphone to, and no shell or wrapper stands between launchd and it. A refusal of it
 * is not restarted, as no tool daemon's is (`launchdUnit`). It is started by `atomaut start listener` and never by onboard: an
 * always-on microphone is switched on on purpose. REFUSES a machine that is not a Mac (on Linux the `chairman-listen` host unit is the listener, and a second one would fight it for the lock), and a tool with no `messaging:listen`.
 */
function listenerProgram(deps: ServiceDeps): Program {
  const command = "messaging:listen";
  if (deps.platform !== "darwin") throw new ServiceRefusal("the listener service runs on macOS; on Linux the chairman-listen host unit runs `messaging:listen`");
  if (!Object.hasOwn(deps.commands, command)) throw new ServiceRefusal(`the listener service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: `atomaut listener service (atomaut ${command}): the voice microphone loop`, argv: toolArgv({ ...deps, node: stableNode(deps.node, deps.exists) }, [command]),
    environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: null };
}

/**
 * The terminal runs herdr web ui against ticket mode's herdr session (`terminal.ts`), so the board can link each run to its live worker.
 * @param deps the machine
 */
function terminalServiceProgram(deps: ServiceDeps): Program {
  const root = pluginRoot(deps.read(join(herdrConfigDir(deps.env, deps.home), "plugins.json")));
  if (root === null) throw new ServiceRefusal(`the terminal service runs herdr web ui, which herdr has not installed. Run \`atomaut onboard\`, which installs it at its newest release tag.`);
  const path = servicePath(deps.env.PATH);
  const release = pluginRelease(root, deps);
  const { session, port } = terminalTarget(hostJson(deps));
  const service = { description: `herdr web terminal for the ${session} herdr session, on 127.0.0.1:${port}`, tool: false, everySeconds: null };
  const place = { machine: { env: deps.env, home: deps.home, session, port, root, path }, bun: findBun(deps.home, path, deps.exists) };
  return { ...service, ...(release === null ? sourceProgram(place, deps.exists) : releaseProgram(place, release)) };
}

/** Where a terminal program runs: everything it is built from but the release, and the machine's bun, or null when it has none. */
type TerminalPlace = Readonly<{ machine: Readonly<{ env: Env; home: string; session: string; port: number; root: string; path: string }>; bun: string | null }>;

/** The program of a plugin with a prebuilt release, at `place`: the copy of `release` under the agent-org home, which `prepareUnit` makes. */
function releaseProgram(place: TerminalPlace, release: PluginRelease) {
  const { machine, bun } = place;
  return { ...terminalProgram({ ...machine, bun, release: stagedReleaseDir(machine.env, machine.home, release.name), launcher: release.launcher }), release };
}

/** The program of a plugin with no release, at `place`, built from its source: with no build either, asked of `exists`, it has nothing to run. REFUSES a machine with no bun. */
function sourceProgram(place: TerminalPlace, exists: (path: string) => boolean) {
  const { machine, bun } = place;
  if (bun === null) throw new ServiceRefusal("the terminal service runs on bun, and this machine has none in ~/.bun/bin or on PATH. Run `atomaut onboard`, which installs it.");
  const program = terminalProgram({ ...machine, bun });
  if (missingSourceBuild(machine.root, exists).length === 0) return program;
  return { ...program, unrunnable: `herdr web ui at ${machine.root} has no prebuilt release and no build, so the terminal service has nothing to run. Run \`atomaut doctor --fix\`` };
}

/** The command line that runs `atomaut` with `args`, on the node and the tool checkout `deps` names. */
function toolArgv(deps: ServiceDeps, args: readonly string[]): string[] {
  return [deps.node, join(deps.toolRoot, "src", "bin.ts"), ...args];
}

/**
 * The environment a service that runs for `deps` is given. `gh` is the workers' account the host file declares, else the one the person who started it named: an org host's `gh` wrapper refuses a
 * call that names none, and a service has no workspace id for it to route by. `herdr`, `claude`, `gh` and `git` are found on the PATH of the person who started it: a service gets no login shell's.
 * The unit names the host file and no secret: the board reads the tracker key from where the host file says.
 */
function toolEnvironment(deps: ServiceDeps): Record<string, string> {
  const host = hostFilePath(deps.env, deps.home, deps.read);
  const gh = hostGhConfigDir(deps.read(host)) ?? (deps.env.GH_CONFIG_DIR || null);
  return {
    ATOMAUT_HOST: host,
    ATOMAUT_HOME: agentOrgHome(deps.env, deps.home),
    ...(gh === null ? {} : { GH_CONFIG_DIR: gh }),
    PATH: servicePath(deps.env.PATH),
  };
}

/**
 * The host file's JSON, which names the terminal's session and port. REFUSES, naming the file, one that cannot be read or is not a JSON object:
 * a terminal started on the defaults would serve another herdr session and port than the host file means, and say nothing.
 * @param deps the machine
 * @param service the service that reads the file, `terminal` by default
 */
function hostJson(deps: ServiceDeps, service: "terminal" | "herdr" = "terminal"): Record<string, unknown> {
  const path = hostFilePath(deps.env, deps.home, deps.read);
  const text = deps.read(path);
  const reads = service === "herdr" ? "its herdr session" : "its herdr session and port";
  if (text === null) throw new ServiceRefusal(`the ${service} service reads ${reads} from the host file, and ${path} cannot be read. Run \`atomaut onboard\` first.`);
  return parseHostObject(text, `the ${service} service reads ${reads} from the host file, and ${path} is not valid JSON. Fix it, then start the ${service} service again.`,
    `${path} does not hold a JSON object, so the ${service} service has no herdr session${service === "terminal" ? " or port to serve" : ""}`);
}

/** The host file's text as a JSON object. `notJson` and `notObject` are the refusals for text that is not JSON and for JSON that is not an object.
 * @param text the host file's text
 * @param notJson the refusal for text that is not JSON
 * @param notObject the refusal for JSON that is not an object
 */
function parseHostObject(text: string, notJson: string, notObject: string): Record<string, unknown> {
  const parsed = parseJsonOrRefuse(text, notJson);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new ServiceRefusal(notObject);
  return parsed as Record<string, unknown>;
}

function parseJsonOrRefuse(text: string, refusal: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ServiceRefusal(refusal);
  }
}

/** The herdr session ticket mode runs in, from the host file: `tickets.herdrSession`, `tickets` when it names none. REFUSES a host file that cannot be read.
 * @param deps the machine
 */
export function herdrSessionOfHost(deps: ServiceDeps): string {
  return terminalTarget(hostJson(deps, "herdr")).session;
}

/** The first `herdr` in `path` that exists: a unit's `ExecStart` is an absolute path, and a service gets no login shell's PATH to find it by. Null when there is none.
 * @param path the `PATH` to search
 * @param exists whether a path exists
 */
function herdrBinary(path: string, exists: (path: string) => boolean): string | null {
  return path.split(":").map((dir) => join(dir, "herdr")).find((candidate) => exists(candidate)) ?? null;
}

/** The channel `auto-update` follows: `main` when `<home>/update-channel` says so, `release` otherwise.
 * @param deps the machine
 */
export function updateChannel(deps: Pick<ServiceDeps, "env" | "home" | "read">): UpdateChannel {
  return deps.read(updateChannelPath(deps.env, deps.home))?.trim() === "main" ? "main" : "release";
}

/** The launchd plist for `name`. PURE over `deps`. A `tool` daemon's asks `bin.ts` to exit 0 on a refusal, which is how launchd is told not to restart it (`refused-exit.ts`).
 * A daemon starts at load and again after a crash; an interval job runs every `everySeconds` and not at load, so a login is not an update.
 * @param name the service
 * @param deps the machine
 * @param source what the unit runs, and its log file
 * @param source.argv the command line
 * @param source.environment the variables it is given
 * @param source.workingDirectory the folder it starts in
 * @param source.tool whether it runs `atomaut`
 * @param source.everySeconds the interval in seconds, or null for a daemon
 * @param source.log the file its output is appended to
 */
function launchdUnit(name: ServiceName, deps: ServiceDeps, { argv, environment, workingDirectory, tool, everySeconds, log }: UnitSource): Unit {
  const id = `io.github.atomaut.${name}`;
  const strings = (values: string[]) => values.map((value) => `    <string>${escapeXml(value)}</string>`).join("\n");
  const variables = tool && everySeconds === null ? { ...environment, [REFUSED_EXIT_ENV]: "0" } : environment;
  const env = Object.entries(variables).map(([key, value]) => `    <key>${key}</key>\n    <string>${escapeXml(value)}</string>`).join("\n");
  const schedule = everySeconds === null
    ? `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>`
    : `  <key>StartInterval</key>
  <integer>${everySeconds}</integer>
  <key>RunAtLoad</key>
  <false/>`;
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${id}</string>
  <key>ProgramArguments</key>
  <array>
${strings(argv)}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>WorkingDirectory</key>
  <string>${escapeXml(workingDirectory)}</string>
${schedule}
  <key>StandardOutPath</key>
  <string>${escapeXml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(log)}</string>
</dict>
</plist>
`;
  return { manager: "launchd", id, path: join(deps.home, "Library", "LaunchAgents", `${id}.plist`), text, log, companion: null, interval: everySeconds !== null };
}

/**
 * The services whose systemd units read the host's Claude token (HEY-120): herdr, whose panes the workers' `claude` inherits, and the instance, whose own `claude auth status` and probe must see the same login. The file is optional
 * (the leading `-`), so a host with no token starts as it did; it is read by systemd as the user's, and its value is never an `Environment=` line, an argument or anything this file writes. launchd units are not changed.
 */
export const CLAUDE_ENV_UNITS: readonly ServiceName[] = ["herdr", "instance"];
export const CLAUDE_ENV_LINE = "EnvironmentFile=-%h/.config/agent-org/claude.env";

/** Where the systemd units of the person `deps` acts for are. */
const systemdUserDir = (deps: ServiceDeps): string => join(deps.home, ".config", "systemd", "user");

/**
 * A stopped instance or ui exits 128 + SIGTERM (`server.ts`), which systemd records as a failed unit, so that every update counted as one (HEY-289). The first line makes it a success; the second keeps
 * a stop that nobody asked systemd for restarted, as it was.
 */
const CLEAN_STOP_EXIT = 128 + constants.signals.SIGTERM;
const CLEAN_STOP_LINES = `SuccessExitStatus=${CLEAN_STOP_EXIT}\nRestartForceExitStatus=${CLEAN_STOP_EXIT}\n`;

/** The restart limit of a unit (HEY-296): 20 starts in an hour, then it stays failed. systemd's default, 5 in 10 s, is never reached at `RestartSec=10`. */
const RESTART_LIMIT_LINES = "StartLimitIntervalSec=3600\nStartLimitBurst=20\n";

/** The services that must never stop trying, each with the reason its unit states. */
const ENDLESS_RESTARTS: Readonly<Partial<Record<ServiceName, string>>> = {
  herdr: "it holds every worker's pane",
  instance: "it reports the other units' failures, and it already stops on a refusal",
};

/** The `[Unit]` lines that limit the restarts of `name`, or say why it has no limit. */
const restartLimitLines = (name: ServiceName): string =>
  Object.hasOwn(ENDLESS_RESTARTS, name) ? `# ENDLESS RESTARTS: ${ENDLESS_RESTARTS[name]}\nStartLimitIntervalSec=0\n` : RESTART_LIMIT_LINES;

/** The systemd units for `name`: a service that restarts on failure, or a oneshot service with the timer that starts it. PURE over `deps`.
 * The instance and the terminal only `Wants=` herdr and start after it, since systemd carries a restart only through `Requires=`, `BindsTo=` and `PartOf=`, so a restart of either leaves herdr running.
 * @param name the service
 * @param deps the machine
 * @param source what the unit runs
 * @param source.description the unit's description
 * @param source.argv the command line
 * @param source.environment the variables it is given
 * @param source.workingDirectory the folder it starts in
 * @param source.tool whether it runs `atomaut`
 * @param source.everySeconds the interval in seconds, or null for a daemon
 */
function systemdUnit(name: ServiceName, deps: ServiceDeps, { description, argv, environment, workingDirectory, tool, everySeconds }: UnitSource): Unit {
  const dir = systemdUserDir(deps);
  const service = `atomaut-${name}.service`;
  const memory = memoryLines(name);
  const body = `WorkingDirectory=${systemdPath(workingDirectory)}
ExecStart=${argv.map(systemdQuoted).join(" ")}
${Object.entries(environment).map(([key, value]) => `Environment=${systemdQuoted(`${key}=${value}`)}`).join("\n")}${CLAUDE_ENV_UNITS.includes(name) ? `\n${CLAUDE_ENV_LINE}` : ""}`;
  if (everySeconds !== null) return timerUnit({ name, dir, service, description, body });
  const herdr = NEEDS_HERDR.includes(name) ? `Wants=${HERDR_UNIT.systemd}\n` : "";
  const text = `[Unit]
Description=${description}
${herdr}After=network-online.target${herdr === "" ? "" : ` ${HERDR_UNIT.systemd}`}
${restartLimitLines(name)}
[Service]
Type=simple
${body}${memory === "" ? "" : `\n${memory}`}
${tool ? `# Exit ${REFUSED_EXIT} is a refusal (a host file that does not parse, a port in use), which a restart does not mend.\n` : ""}Restart=on-failure
RestartSec=10
${tool ? `RestartPreventExitStatus=${REFUSED_EXIT}\n${CLEAN_STOP_LINES}` : ""}
[Install]
WantedBy=default.target
`;
  return { manager: "systemd", id: service, path: join(dir, service), text, log: null, companion: null, interval: false };
}

/** What a systemd timer and the oneshot service it starts are written from: the unit directory, the service's file name, and the lines of its `[Service]` section that say what it runs. */
type TimerSource = Readonly<{ name: ServiceName; dir: string; service: string; description: string; body: string }>;

/** A timer and the oneshot service it starts, from `source`. `OnCalendar` with `Persistent` runs a missed run once the machine is up again. */
function timerUnit(source: TimerSource): Unit {
  const { name, dir, service } = source;
  const timer = `atomaut-${name}.timer`;
  const companion = { path: join(dir, service), text: oneshotText(source) };
  return { manager: "systemd", id: timer, path: join(dir, timer), text: timerText(source), log: null, companion, interval: true };
}

/**
 * The oneshot service of the timer for `name`, with its `description` and `body`. The watchdog runs every minute, on the minute, and a run that hangs is ended by systemd: a probe waits 30 s at most, so
 * ninety seconds is a run that is stuck. A missed minute is not made up (`Persistent` is off).
 */
function oneshotText({ name, description, body }: TimerSource): string {
  return `[Unit]
Description=${description}

[Service]
Type=oneshot
${name === "watchdog" ? "TimeoutStartSec=90\n" : ""}${body}
`;
}

function timerText({ name, description, service }: TimerSource): string {
  const schedule = name === "watchdog" ? "OnCalendar=minutely\nAccuracySec=1s\nRandomizedDelaySec=0\nPersistent=false" : "OnCalendar=*:0/10\nRandomizedDelaySec=60\nPersistent=true";
  return `[Unit]
Description=${description}

[Timer]
${schedule}
Unit=${service}

[Install]
WantedBy=timers.target
`;
}

/** {@link serviceState}, with its one `launchctl` or `systemctl` call made through `runAsync`, so a caller on the board thread holds no loop while it runs (A11-478).
 * @param name the service
 * @param deps the machine
 * @param runAsync the call, made asynchronously
 */
export async function serviceStateAsync(name: ServiceName, deps: ServiceDeps, runAsync: (file: "launchctl" | "systemctl", args: readonly string[]) => Promise<RunResult>): Promise<ServiceState> {
  const probe = stateProbe(name, deps);
  return probe === "not-registered" ? probe : probe.stateOf(await runAsync(probe.file, probe.args));
}

/**
 * Register a service the exposure never serves and start it, synchronously (A11-363): what `update` does for the `watchdog` on a machine that has the instance and not the watchdog.
 * {@link startService} does the same and is asynchronous only for the exposure.
 * @param name the service, which the exposure never serves
 * @param deps the machine
 */
export function registerService(name: Exclude<ServiceName, "ui" | "terminal">, deps: ServiceDeps): void {
  installUnit(name, { unit: unitFor(name, deps) }, deps);
}

/**
 * The rename migration an update runs: each service whose OLD-named unit is on this machine has it stopped, its new-named unit written, enabled
 * and started in its place, carrying the old unit's `PATH` and `GH_CONFIG_DIR` (HEY-179),
 * because the caller's environment — an updater's — may be a shell's.
 *
 * THE OLD FILE IS THE MARK OF AN UNFINISHED RENAME (HEY-280): it goes last, so a run that was killed anywhere before leaves it, and the next run
 * does that service again from the start, whatever stands beside it.
 *
 * HERDR IS MOVED ONLY WHEN NO RUN IS LIVE IN IT: a new unit started beside a running old server ends every pane, and while runs are live the
 * migration waits for the next quiet update. When the old unit is stopped and no server runs outside it either, there is no pane to lose, so its
 * rename is finished. A queue that cannot be read (null) is a machine with no org to hold, so herdr migrates. One service's refusal is said on `warn` and the others go on.
 *
 * AN UPDATE A PERSON RUNS INSIDE AN OLD UNIT, such as in a pane of herdr, does not rename that unit: stopping it would end the update.
 * @param deps the machine
 * @param opts the services to rename, the live-runs reader and where warnings go
 * @param opts.names the services to rename, or every one when none are given
 * @param opts.liveRuns the reader of the instance's live runs, or the queue's own when none is given
 * @param opts.warn where warnings go
 * @returns one line per migrated service; none when nothing carried an old name
 */
export function migrateRenamedUnits(deps: ServiceDeps, opts: { names?: readonly ServiceName[]; liveRuns?: () => number | null; warn?: (line: string) => void } = {}): string[] {
  const { names = SERVICE_NAMES, liveRuns = () => readLiveRuns(deps.env), warn = console.error } = opts;
  const lines: string[] = [];
  for (const name of names) {
    const moved = attempt(() => migrateOneRenamedUnit(name, deps, { liveRuns, warn }));
    if (!moved.ok) warn(`atomaut update: the unit rename for ${name} was not finished: ${(moved.error as Error).message}`);
    else lines.push(...moved.value);
  }
  return lines;
}

/**
 * One service's rename: the new-named unit takes the place of the old-named ones. Returns the line to say, or none when
 * the service carries no old name here, its old herdr server holds live runs, or it is the auto-update and a person turned that off.
 * @param name the service
 * @param deps the machine
 * @param seams the live-runs reader and where warnings go
 * @param seams.liveRuns the reader of the instance's live runs
 * @param seams.warn where warnings go
 */
function migrateOneRenamedUnit(name: ServiceName, deps: ServiceDeps, seams: { liveRuns: () => number | null; warn: (line: string) => void }): string[] {
  const old = oldUnitNames(name);
  if (!hasOldUnit(name, deps) || runsInsideOldUnit(name, deps, seams.warn)) return [];
  if (name === UPDATER && areUpdatesMarkedOff(deps) && !isOldScheduleActive(deps)) return [];
  if (name === "herdr" && mayHoldPanes(deps) && liveRunsHold(seams)) return [];
  const moved = unitFor(name, { ...deps, env: keepingOwnEnv(deps.env, oldUnitEnv(name, deps)) });
  if (isOwnUpdaterJob(old.launchd, deps) && isLoadedAsWritten({ name, unit: moved, deps })) return [];
  installUnit(name, { unit: moved, warn: seams.warn }, deps);
  return [`moved ${name} from its old unit (${old.systemd}, ${old.launchd}) to the new name, enabled and started`];
}

/**
 * The unit names each service carried before the units took the tool's name: frozen history, read by `migrateRenamedUnits` to tear the old
 * units down and by `board-log.ts` to label the journal's pre-rename history. What a service's unit is called NOW is what `unitFor` builds.
 * @param name the service
 */
export function oldUnitNames(name: ServiceName): { systemd: string; timer: string; launchd: string } {
  return { systemd: `agent-org-${name}.service`, timer: `agent-org-${name}.timer`, launchd: `io.github.agent-org.${name}` };
}

/**
 * Whether this process runs inside the old unit of `name`, which is said on `warn`. The auto-update's is left out: it is never stopped.
 * @param name the service
 * @param deps the machine
 * @param warn where a unit that keeps its old name is said
 */
function runsInsideOldUnit(name: ServiceName, deps: ServiceDeps, warn: (line: string) => void): boolean {
  const old = oldUnitNames(name);
  const isInside = deps.platform === "darwin"
    ? deps.env.XPC_SERVICE_NAME === old.launchd
    : (cgroupPath(deps.read("/proc/self/cgroup") ?? "") ?? "").split("/").includes(old.systemd);
  if (name === UPDATER || !isInside) return false;
  warn(`atomaut update: this update runs inside the old ${name} unit, and stopping that would end it, so the unit keeps its old name; the next update from outside it renames it`);
  return true;
}

/**
 * Whether a herdr server that a new unit would start beside may be running: in the old-named unit, or outside any unit, as one an older instance
 * started is.
 * @param deps the machine
 */
const mayHoldPanes = (deps: ServiceDeps): boolean => isOldHerdrUp(deps) || !["none", "unit"].includes(hostHerdrPlace(deps, herdrSessionOfHost(deps)).kind);

/**
 * Whether launchd has the agent's job loaded and its plist is the one it would be written with.
 * @param agent the service, its unit and the machine
 */
const isLoadedAsWritten = (agent: LaunchdAgent): boolean => agent.deps.read(agent.unit.path) === agent.unit.text && isLoaded(agent);

/**
 * Whether the old-named herdr unit may still hold panes: anything but an answer that says it is stopped.
 * @param deps the machine
 */
function isOldHerdrUp(deps: ServiceDeps): boolean {
  const old = oldUnitNames("herdr");
  if (deps.platform === "darwin") {
    const printed = deps.run("launchctl", ["print", `gui/${deps.uid}/${old.launchd}`]);
    return !LABEL_NOT_LOADED.includes(printed.status) && !/^\s*state = not running\s*$/m.test(printed.stdout);
  }
  return !["inactive", "failed", "unknown"].includes(deps.run("systemctl", ["--user", "is-active", old.systemd]).stdout.trim());
}

/**
 * Whether herdr's runs are live, saying on `warn` that its unit keeps its old name while they are. A queue that cannot be read holds no runs.
 * @param seams the live-runs reader and where warnings go
 * @param seams.liveRuns the reader of the instance's live runs
 * @param seams.warn where warnings go
 */
function liveRunsHold(seams: { liveRuns: () => number | null; warn: (line: string) => void }): boolean {
  const live = seams.liveRuns();
  if (live === null || live === 0) return false;
  seams.warn(`atomaut update: the herdr unit keeps its old name while ${live} ${live === 1 ? "run is" : "runs are"} live; it migrates on the next quiet update`);
  return true;
}

/**
 * Whether `name` still has an old-named unit on this machine, so its rename is not finished.
 * @param name the service
 * @param deps the machine
 */
export const hasOldUnit = (name: ServiceName, deps: ServiceDeps): boolean => oldUnitFiles(name, deps).length > 0;

/**
 * The old-named unit files `name` has on this machine: those the service manager's directory holds. None when the service never had an
 * old-named unit here.
 * @param name the service
 * @param deps the machine
 */
function oldUnitFiles(name: ServiceName, deps: ServiceDeps): readonly string[] {
  const old = oldUnitNames(name);
  const candidates = deps.platform === "darwin"
    ? [join(deps.home, "Library", "LaunchAgents", `${old.launchd}.plist`)]
    : [join(systemdUserDir(deps), old.systemd), join(systemdUserDir(deps), old.timer)];
  return candidates.filter((path) => deps.exists(path));
}

/**
 * The `PATH` and `GH_CONFIG_DIR` the old unit's file sets, read through `deps`: null when it cannot be read, and the migration then uses
 * the caller's environment as it is.
 * @param name the service
 * @param deps the machine
 */
export function oldUnitEnv(name: ServiceName, deps: ServiceDeps): UnitEnvironment | null {
  const old = oldUnitNames(name);
  const darwin = deps.platform === "darwin";
  const path = darwin ? join(deps.home, "Library", "LaunchAgents", `${old.launchd}.plist`) : join(systemdUserDir(deps), old.systemd);
  return unitEnvironment({ manager: darwin ? "launchd" : "systemd", path, companion: null, interval: false }, deps.read);
}

/**
 * The caller's `env` with the old unit's `PATH` and `GH_CONFIG_DIR` over it (HEY-179): what `atomaut start` gave the unit beats the shell
 * that runs the migration.
 * @param env the caller's environment
 * @param own the old unit's environment, or null when it cannot be read
 */
function keepingOwnEnv(env: Env, own: UnitEnvironment | null): Env {
  if (own === null) return env;
  return { ...env, PATH: own.PATH ?? env.PATH, GH_CONFIG_DIR: own.GH_CONFIG_DIR };
}

/**
 * Write the unit (and the oneshot service a timer starts), register it to start at login, and start it. herdr is STARTED, never restarted: a start leaves a running server alone, and a restart ends every worker's
 * pane and agent. An old-named unit of the same service is stopped first and deleted last, so a start on a machine that has not run the rename migration cannot leave the service registered twice.
 * The auto-update's old timer is stopped only once the new one runs, so a run that is killed between the two leaves a timer that starts the next.
 * @param name the service
 * @param install the unit to put in place, and where a warning goes
 * @param install.unit the unit
 * @param install.warn where a warning goes: stderr when it is not given
 * @param deps the machine
 */
function installUnit(name: ServiceName, { unit, warn = console.error }: { unit: Unit; warn?: (line: string) => void }, deps: ServiceDeps): void {
  prepareUnit(unit, deps);
  if (name !== UPDATER) stopOldUnits(name, deps);
  writeAndStart(name, unit, deps);
  if (name === UPDATER) stopOldUnits(name, deps);
  deleteOldUnits(name, deps, warn);
}

/**
 * Stops the old-named units of `name` and leaves their files. A stop that fails is a refusal: the old unit keeps running, and a second copy
 * beside it is worse than saying why.
 *
 * THE OLD AUTO-UPDATE SERVICE IS NEVER STOPPED (HEY-280): the update may be running in it, and on 2026-12-19 it killed itself that way. It is a
 * oneshot that ends by itself, and the update lock keeps a second update out. Its timer is stopped, so nothing starts it again.
 * @param name the service
 * @param deps the machine
 */
function stopOldUnits(name: ServiceName, deps: ServiceDeps): void {
  if (oldUnitFiles(name, deps).length === 0) return;
  const old = oldUnitNames(name);
  if (deps.platform === "darwin") {
    if (!isOwnUpdaterJob(old.launchd, deps)) bootOutOldJob(old.launchd, deps);
    return;
  }
  const stopped = name === UPDATER ? [old.timer] : [old.timer, old.systemd];
  for (const unitName of stopped.filter((candidate) => deps.exists(join(systemdUserDir(deps), candidate)))) {
    must(deps.run("systemctl", ["--user", "stop", unitName]), `systemctl --user stop ${unitName}`);
  }
}

/**
 * The old-named job is booted out. A bootout the manager answers with "not loaded" is the job that was never running, and goes on; any other
 * refusal is said.
 * @param label the old job's label
 * @param deps the machine
 */
function bootOutOldJob(label: string, deps: ServiceDeps): void {
  const target = `gui/${deps.uid}/${label}`;
  const booted = deps.run("launchctl", ["bootout", target]);
  if (booted.status !== 0 && !LABEL_NOT_LOADED.includes(booted.status)) {
    throw new ServiceRefusal(`launchctl bootout ${target} failed: ${(booted.stderr || booted.stdout).trim() || `exit ${booted.status}`}`);
  }
}

/**
 * Whether the launchd job `label` is the auto-update job this process runs in, under its old name or its new one. Booting it out would kill this
 * process. No other job is asked about: a job's children inherit the name, so a shell in a herdr pane has it too.
 * @param label the job's label
 * @param deps the machine, whose `env` holds the name launchd gives a job
 */
const isOwnUpdaterJob = (label: string, deps: ServiceDeps): boolean => label.endsWith(`.${UPDATER}`) && deps.env.XPC_SERVICE_NAME === label;

/**
 * Deletes the old-named unit files of `name`, once the new-named unit runs. The timer goes before the service, whose file holds the environment
 * a repeated rename reads. A launchd job this process runs in keeps its plist, which is said, and is kept from loading at the next login; the next
 * update the new job runs deletes it.
 * @param name the service
 * @param deps the machine
 * @param warn where a job that was kept is said
 */
function deleteOldUnits(name: ServiceName, deps: ServiceDeps, warn: (line: string) => void): void {
  const files = oldUnitFiles(name, deps);
  if (files.length === 0) return;
  const { launchd } = oldUnitNames(name);
  if (deps.platform === "linux") deleteSystemdUnits(files.toReversed(), deps);
  else if (isOwnUpdaterJob(launchd, deps)) keepOwnJob(launchd, deps, warn);
  else files.forEach((path) => rmSync(path, { force: true }));
}

/**
 * Leaves the job this process runs in as it is until it ends, and keeps it from loading at the next login.
 * @param label the job's label
 * @param deps the machine
 * @param warn where it is said
 */
function keepOwnJob(label: string, deps: ServiceDeps, warn: (line: string) => void): void {
  deps.run("launchctl", ["disable", `gui/${deps.uid}/${label}`]);
  warn(`atomaut update: ${label} is the job running this update, so it was not unloaded; the next update removes it`);
}

/**
 * Deletes the unit files at `paths`, in that order, and has systemd forget them. One that is gone was deleted by an update or an `atomaut start` that ran at the same time.
 * @param paths the unit files
 * @param deps the machine
 */
function deleteSystemdUnits(paths: readonly string[], deps: ServiceDeps): void {
  paths.forEach((path) => rmSync(path, { force: true }));
  deps.run("systemctl", ["--user", "daemon-reload"]);
}

/** Write the files of `unit`, which runs `name`, register it with the service manager of `deps` and start it. */
function writeAndStart(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  const previous = deps.read(unit.path);
  if (unit.companion !== null) deps.write(unit.companion.path, unit.companion.text);
  deps.write(unit.path, unit.text);
  if (unit.manager === "launchd") installLaunchd({ name, unit, deps }, previous);
  else installSystemd(name, unit, deps);
}

/**
 * Have systemd, through `deps`, read `unit`, which runs `name`, start it at login and start it now. The old-named units stop starting at login in the same breath: a start that is refused, or a reboot before the
 * rename is finished, must not leave both. A failing disable is carried past, because the files it is about are deleted next.
 */
function installSystemd(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  if (name === "herdr") { writeRunsSlice(deps); writeRunsWeights(deps); }
  must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  if (name === "herdr") { liftRunsSliceCaps(deps); deps.run("systemctl", [...APPLY_WEIGHTS]); }
  must(deps.run("systemctl", ["--user", "enable", unit.id]), `systemctl --user enable ${unit.id}`);
  for (const path of oldUnitFiles(name, deps).toReversed()) deps.run("systemctl", ["--user", "disable", basename(path)]);
  const verb = name === "herdr" ? "start" : "restart";
  freePort(name, unit, deps);
  resetFailed(unit.id, deps);
  must(deps.run("systemctl", ["--user", verb, unit.id]), `systemctl --user ${verb} ${unit.id}`);
}

/**
 * Forget `unit`'s failures through `deps`, before a start or a restart: systemd refuses both for a unit that has reached its restart limit, so without this an update could not repair one (HEY-296).
 * The answer is not read: a unit the manager has not loaded has nothing to forget, and the start that follows says what is wrong.
 */
export function resetFailed(unit: string, deps: Pick<ServiceDeps, "run">): void {
  deps.run("systemctl", ["--user", "reset-failed", unit]);
}

/**
 * Write the runs slice on a host whose herdr service was installed before it (HEY-141), and reload systemd. A unit's own settings reach such a host as any change to a unit does, through `update`'s migration;
 * the slice is no service's unit, so nothing else writes it. It reads and writes through `deps`, and reloads and lifts the slice's caps even when nothing was written, so a call that was refused is tried again.
 * Returns the files written.
 */
export function keepRunsSlice(deps: ServiceDeps): readonly string[] {
  const hasHerdrUnit = deps.exists(join(systemdUserDir(deps), HERDR_UNIT.systemd)) || hasOldUnit("herdr", deps);
  if (deps.platform !== "linux" || !hasHerdrUnit) return [];
  const written = [...writeRunsSlice(deps), ...writeRunsWeights(deps)];
  must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  must(liftRunsSliceCaps(deps), `systemctl ${LIFT_SLICE_CAPS.join(" ")}`);
  must(deps.run("systemctl", [...APPLY_WEIGHTS]), `systemctl ${APPLY_WEIGHTS.join(" ")}`);
  return written;
}

const LIFT_SLICE_CAPS = ["--user", "set-property", "--runtime", RUNS_SLICE, "MemoryMax=infinity", "MemorySwapMax=infinity"];

/**
 * An earlier release capped the runs' slice (HEY-141), and a slice that is running is told, through `deps`, to drop its limits now, until the next boot (HEY-143). Returns how the call ended: a refusal does not
 * stop herdr from starting, whose old server `start herdr --move` has already stopped, and the next update lifts again and says when it cannot.
 */
const liftRunsSliceCaps = (deps: ServiceDeps) => deps.run("systemctl", [...LIFT_SLICE_CAPS]);

/** The runs' weights go in a drop-in of `agent.slice`, through `deps` (HEY-159). Returns the files written. */
function writeRunsWeights(deps: ServiceDeps): readonly string[] {
  const path = join(systemdUserDir(deps), RUNS_WEIGHTS_DROPIN);
  if (deps.read(path) === RUNS_WEIGHTS_TEXT) return [];
  deps.write(path, RUNS_WEIGHTS_TEXT);
  return [path];
}

/** herdr's panes hold the runs, so the slice every run is in is written beside its unit, through `deps` (HEY-141). Returns the files written. */
function writeRunsSlice(deps: ServiceDeps): readonly string[] {
  const path = join(systemdUserDir(deps), RUNS_SLICE);
  if (deps.read(path) === RUNS_SLICE_TEXT) return [];
  deps.write(path, RUNS_SLICE_TEXT);
  return [path];
}

/** Registers the `agent`'s plist, just written over the `previous` text, with launchd and loads it. The auto-update job this process runs in is not loaded again, because that ends the process. */
function installLaunchd(agent: LaunchdAgent, previous: string | null): void {
  const { unit, deps } = agent;
  mkdirSync(dirname(unit.log as string), { recursive: true, mode: 0o700 });
  launchctlMust(agent, "enable", ["enable", launchdTarget(unit, deps)]);
  if (!(isOwnUpdaterJob(unit.id, deps) && isLoaded(agent))) loadLaunchd(agent, previous);
}

/** What every writer of a unit does first: REFUSES `unit` when it has nothing to run, and copies the release it names into place with `deps`. */
export function prepareUnit(unit: Unit, deps: ServiceDeps): void {
  if (unit.unrunnable !== undefined) throw new ServiceRefusal(unit.unrunnable);
  if (unit.release !== undefined) stageRelease(unit.release, deps.env, deps.home);
}

function must(result: RunResult, what: string) {
  if (result.status !== 0) throw new ServiceRefusal(`${what} failed: ${(result.stderr || result.stdout).trim() || `exit ${result.status}`}`);
}

/**
 * Loads the agent's plist into the user's launchd domain, whatever is there already (A11-224): `launchctl bootstrap` refuses a label that is loaded. A label not loaded is bootstrapped. A loaded
 * one is booted out, waited for, and bootstrapped when its plist differs from the `previous` text on disk (a loaded agent keeps the plist it was loaded with; a plist that was not there is
 * different), and kickstarted with `-k` when it does not. herdr is the exception: it is only kickstarted without `-k`, because a restart ends every worker's pane.
 * A herdr job that exited is started again, since a `server stop` is a successful exit that `KeepAlive` leaves alone.
 * @param agent the service, its unit and the machine
 * @param previous the plist's text on disk before it was written, or null when there was none
 */
function loadLaunchd(agent: LaunchdAgent, previous: string | null): void {
  const { name, unit, deps } = agent;
  const target = launchdTarget(unit, deps);
  if (isLoaded(agent)) {
    if (name === "herdr") launchctlMust(agent, "restart", ["kickstart", target]);
    else if (previous === unit.text) launchctlMust(agent, "restart", ["kickstart", "-k", target]);
    else {
      bootoutAndWait(agent);
      bootstrap(agent);
    }
  } else bootstrap(agent);
}

/** What {@link reapplyServes} found at one served service's port: this board's entry already there, put back, another's (left alone), or a port it could not read or serve. */
export type ServeCheck = Readonly<{ service: "ui" | "terminal"; state: "present" | "reapplied" | "foreign" | "refused"; port: number | null; why?: string }>;

/** The services the exposure serves, in the order they are checked. */
const SERVED_SERVICES = ["ui", "terminal"] as const;

/**
 * Put back the board's and the terminal's serves that are gone (A11-279). The exposure's serves were set only when `atomaut start` ran, so a host that restarted, a tailscaled that restarted, or a `tailscale serve` that removed them left
 * every terminal link dead until a person served them again (2026-10-25: twice). For each service the exposure serves that is REGISTERED AND RUNNING (a service `atomaut stop` stopped keeps its unit file, and its serve was removed on purpose): a port with this board's entry is left as it is, a free port is served again, and a
 * port another entry holds (or that is open to the internet) is reported and never touched. A host the readers refuse, an exposure that is not ready, and a serve that fails are each one `refused` check with the sentence to act on. NEVER
 * THROWS: it runs inside the instance's tick. A service that is not registered or not running, and a host on `local`, have no check.
 * @param deps the machine
 */
export async function reapplyServes(deps: ServiceDeps): Promise<readonly ServeCheck[]> {
  const checks: ServeCheck[] = [];
  for (const name of SERVED_SERVICES) {
    const check = await checkServe(name, deps);
    if (check !== null) checks.push(check);
  }
  return checks;
}

/** The serve check of `name`, or null when there is none to make. Whatever throws while `deps` are asked is a `refused` check. */
async function checkServe(name: "ui" | "terminal", deps: ServiceDeps): Promise<ServeCheck | null> {
  try {
    if (serviceState(name, deps) !== "running") return null;
    return await reapplyOne(name, deps);
  } catch (err) {
    return { service: name, state: "refused", port: null, why: err instanceof Error ? err.message : String(err) };
  }
}

/** The serve check of one running service that the exposure serves: its entry is looked at, and put back when the port is free. PRESENT is the answer for this board's own entry; a port another entry holds is `foreign` and is never touched.
 * @param name the service
 * @param deps the machine
 */
async function reapplyOne(name: "ui" | "terminal", deps: ServiceDeps): Promise<ServeCheck | null> {
  const served = await servedAt(name, deps);
  if (served === null) return null;
  const { exposure, port, local } = served;
  const not = (why: string): ServeCheck => ({ service: name, state: "refused", port, why });
  const unready = exposure.readiness();
  if (unready !== null) return not(unready);
  const state = exposure.portState(port, local);
  if (state.kind === "ours" && !state.funnel) return { service: name, state: "present", port };
  if (state.kind !== "free" || state.funnel) return { service: name, state: "foreign", port, why: exposure.claim(port, local, name) ?? `port ${port} serves ${state.proxy ?? "another entry"}` };
  const result = exposure.serve(port, local);
  return result.status === 0 ? { service: name, state: "reapplied", port } : not(result.refusal ?? result.stderr);
}

/**
 * Which port `name` is served on by the exposure, and the loopback port it listens on. Null when the service is not served: the instance and auto-update never are, and neither is a
 * host whose exposure serves nothing (`local`). A host file the readers refuse, or an exposure whose settings are not valid, is refused by name.
 * @param name the service
 * @param deps the machine
 */
async function servedAt(name: ServiceName, deps: ServiceDeps): Promise<Served | null> {
  if (name !== "ui" && name !== "terminal") return null;
  const host = hostObject(deps);
  if (host === null) return null;
  const block = host.tickets ?? {};
  if (typeof block !== "object" || block === null || Array.isArray(block)) {
    throw new ServiceRefusal(`the \`tickets\` block of ${hostFilePath(deps.env, deps.home, deps.read)} must be an object, so the exposure cannot be checked`);
  }
  const exposure = await exposureOf(host, deps);
  const ports = exposure.ports();
  if (ports === null) return null;
  return { name, port: ports[name], local: name === "ui" ? uiPortOf(block as Record<string, unknown>) : terminalTarget(host).port, exposure };
}

/**
 * The host file's JSON object, for the exposure's own reads. Null when the file is absent. A file that is there but cannot be read, or is not a JSON
 * object, REFUSES, naming it: a page or terminal must not start, or be left on loopback, on a host file that cannot say whether it is served.
 * @param deps the machine
 */
function hostObject(deps: ServiceDeps): Record<string, unknown> | null {
  const path = hostFilePath(deps.env, deps.home, deps.read);
  const text = deps.read(path);
  if (text === null) {
    if (deps.exists(path)) throw new ServiceRefusal(`${path} exists but cannot be read, so the exposure cannot be checked: make it readable, then run the command again`);
    return null;
  }
  return parseHostObject(text, `${path} is not valid JSON, so the exposure cannot be checked: fix it, then run the command again`,
    `${path} does not hold a JSON object, so the exposure cannot be checked: fix it, then run the command again`);
}

/** The exposure plugin a host file enables, loaded with every program it runs going through `deps.run`. REFUSES, naming it, a host file the readers refuse and a plugin the loader refuses.
 * @param host the host file's JSON object
 * @param deps the machine
 */
async function exposureOf(host: Record<string, unknown>, deps: ServiceDeps): Promise<Exposure> {
  return deps.exposure !== undefined ? deps.exposure(host) : bundledExposure(host, deps);
}

/** The bundled exposure plugin `host` enables, loaded over `deps`, with a refusal said as the service's own. */
async function bundledExposure(host: Record<string, unknown>, deps: ServiceDeps): Promise<Exposure> {
  try {
    const active = await loadExposurePlugin(host, deps);
    return active.exposure();
  } catch (err) {
    throw err instanceof Error ? new ServiceRefusal(err.message) : err;
  }
}

/** Loads the exposure concern of `host`'s plugins over `deps`. The person who started the service is the operator Tailscale's refusal names, so their name goes in the environment the plugin reads it from. */
function loadExposurePlugin(host: Record<string, unknown>, deps: ServiceDeps) {
  const stateDir = typeof host.stateDir === "string" ? host.stateDir : join(deps.home, ".local", "state", "atomaut");
  const exec: PluginDeps["exec"] = (file, args) => deps.run(file, [...args]);
  const env = { ...deps.env, USER: deps.user };
  return loadActive(resolveProviders(host), defaultCatalog(), { ...realPluginDeps({ reviewing: gateHelpers(), env, stateDir, pick: "assigned" }), exec }, undefined, ["exposure"]);
}

/**
 * How long `name`'s unit has been active, in ms, or null when it is not running (A11-363): the watchdog leaves an instance that is still starting alone, and one a person stopped. `uptimeMs` is how long the machine has been up,
 * which systemd's monotonic timestamp is measured against. A launchd job is not timed (its job restarts it by itself), so it reads as long active.
 * @param name the service
 * @param deps the machine
 * @param uptimeMs how long the machine has been up
 */
export function activeForMs(name: ServiceName, deps: ServiceDeps, uptimeMs: number): number | null {
  if (serviceState(name, deps) !== "running") return null;
  const unit = unitFor(name, deps);
  if (unit.manager !== "systemd") return Infinity;
  const since = Number(deps.run("systemctl", ["--user", "show", "--property=ActiveEnterTimestampMonotonic", "--value", unit.id]).stdout.trim());
  return Number.isFinite(since) && since > 0 ? Math.max(0, uptimeMs - since / 1000) : Infinity;
}

/**
 * Write a registered service's unit again from what is installed now, and restart it (A11-184). The terminal's unit names the `plugin_root` of herdr web ui, so a plugin that moved is run only
 * once the unit is rewritten; `restartService` alone would start the old folder again. Synchronous, as `update` is: it does not touch the exposure's entry, which is the service's port, not its process.
 * @param name the service
 * @param deps the machine
 */
export function reloadService(name: ServiceName, deps: ServiceDeps): void {
  const unit = unitFor(name, deps);
  prepareUnit(unit, deps);
  const previous = deps.read(unit.path);
  if (unit.companion !== null) deps.write(unit.companion.path, unit.companion.text);
  deps.write(unit.path, unit.text);
  if (unit.manager === "launchd") {
    loadLaunchd({ name, unit, deps }, previous);
  } else {
    must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
    freeAndRestart(name, unit, deps);
  }
}

/**
 * Before the terminal starts, ends an older copy of it that holds its port (HEY-296, `terminal-holder/`): the port of `unit`, on the machine of `deps`. Nothing on macOS, or when `name` is another service.
 * @returns whether a copy was ended
 */
function freePort(name: ServiceName, unit: Unit, deps: ServiceDeps): boolean {
  const { portHost: host, uid, run } = deps;
  if (name !== "terminal" || unit.manager !== "systemd" || host === undefined) return false;
  return freeTerminalPort({ id: unit.id, environment: unitEnvironment(unit, () => unit.text) ?? {} }, { host, uid, run });
}

/** Restarts the systemd unit of `name`, which is `unit`, on `deps`, its port freed first (`freePort`). REFUSES as `restartUnit` does. */
function freeAndRestart(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  freePort(name, unit, deps);
  restartUnit(unit.id, deps);
}

/** Restart the systemd unit `id` through `deps`, its failures forgotten first. REFUSES a restart the manager refuses. */
function restartUnit(id: string, deps: ServiceDeps): void {
  resetFailed(id, deps);
  must(deps.run("systemctl", ["--user", "restart", id]), `systemctl --user restart ${id}`);
}

/**
 * Restart a registered service, so it loads the tool's `current` version again. Writes no unit: the plist names `<tool>/current`, which an update does not change. On launchd a service that
 * is registered but not loaded is bootstrapped, and one that is not registered is refused.
 * @param name the service
 * @param deps the machine
 */
export function restartService(name: ServiceName, deps: ServiceDeps): void {
  const unit = unitFor(name, deps);
  if (unit.manager === "launchd") {
    const agent = { name, unit, deps };
    if (isLoaded(agent)) launchctlMust(agent, "restart", ["kickstart", "-k", launchdTarget(unit, deps)]);
    else if (deps.exists(unit.path)) bootstrap(agent);
    else throw new ServiceRefusal(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  } else freeAndRestart(name, unit, deps);
}

/** Restarts the terminal on `deps` only when an older copy that held its port was just ended (HEY-296). REFUSES as `restartService` does. */
export function restartFreedTerminal(deps: ServiceDeps): void {
  const unit = unitFor("terminal", deps);
  if (freePort("terminal", unit, deps)) restartUnit(unit.id, deps);
}

/**
 * Run the auto-update job now, rather than at its next timer (A11-169): a draining update applies the moment the last run has been stopped. Systemd starts the oneshot service the timer
 * starts, and launchd kickstarts the interval job. Throws a {@link ServiceRefusal} when the manager refuses.
 * @param deps the machine
 */
export function runAutoUpdateNow(deps: ServiceDeps): void {
  const unit = unitFor("auto-update", deps);
  if (unit.manager === "launchd") launchctlMust({ name: "auto-update", unit, deps }, "restart", ["kickstart", launchdTarget(unit, deps)]);
  else startJob(unit.companion?.path ? basename(unit.companion.path) : unit.id, deps);
}

/**
 * Start the oneshot service `job` through `deps`, its failures forgotten first. REFUSES a start the manager refuses.
 * It does not wait for the service: the oneshot runs `update`, which restarts the instance that asked for it, and waiting would hold that instance's loop while it is stopped.
 * @param job the oneshot service's unit name
 * @param deps the machine
 */
function startJob(job: string, deps: ServiceDeps): void {
  resetFailed(job, deps);
  must(deps.run("systemctl", ["--user", "start", "--no-block", job]), `systemctl --user start --no-block ${job}`);
}

const STATE_WORDS: Readonly<Record<ServiceState, string>> = { "not-registered": "not registered", stopped: "stopped", running: "running" };
/** `status`'s exit code when the service does not run, as an init script's `status` answers. */
const NOT_RUNNING = 3;

/**
 * `atomaut start|stop|status [herdr|instance|ui|terminal|auto-update]`, and `start herdr --move`.
 * It is called from `service-cli.ts`, never by a top-level `await` in this file: `herdr-move.ts` imports this file and is imported by `main`, so each would wait on the other and Node would exit 13 on `start herdr`.
 * @param argv the arguments after the program name
 * @param deps the machine
 * @param out where the lines go
 * @param moveDeps a test's seams for the move of herdr
 * @returns the exit code
 */
export async function main(argv: string[], deps: ServiceDeps = defaultServiceDeps(), out: Pick<Console, "log" | "error"> = console, moveDeps?: MoveDeps): Promise<number> {
  try {
    return await runAction(argv, { deps, out, moveDeps });
  } catch (err) {
    out.error(`atomaut: ${(err as Error).message}`);
    return REFUSED_EXIT;
  }
}

/** What an action runs with: the machine's seams, where its lines go, and a test's seams for the move of herdr. */
type Cli = Readonly<{ deps: ServiceDeps; out: Pick<Console, "log" | "error">; moveDeps?: MoveDeps }>;

/** Runs the action `argv` names with `cli`. @returns the exit code */
async function runAction(argv: string[], cli: Cli): Promise<number> {
  const { action, name, move } = commandLineOf(argv);
  if (action === "start" && name === "herdr") return startHerdrService({ move }, cli);
  if (action === "start") return startAndReport(name, cli);
  if (action === "stop") return stopAndReport(name, cli);
  if (action === "status") return reportStatus(name, cli);
  throw new ServiceRefusal(`\`${action ?? ""}\` is not start, stop or status`);
}

/** The action, the service and `--move` that `argv` gives. REFUSES a second service, an unknown one, and `--move` on anything but `start herdr`. */
function commandLineOf(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { move: { type: "boolean", default: false } } });
  const [action, word, ...extra] = positionals;
  if (extra.length > 0) throw new ServiceRefusal(`one service at a time, and \`${extra.join(" ")}\` is extra`);
  const name = serviceName(word);
  if (values.move && !(action === "start" && name === "herdr")) throw new ServiceRefusal("--move is for `atomaut start herdr`, which moves a herdr server that runs outside its unit");
  return { action, name, move: values.move };
}

/**
 * `start herdr` has its own path, over `deps`, saying to `out`: a server outside the unit is refused unless `move`, and a start never restarts the one in the unit. `moveDeps` are a test's.
 * `herdr-move.ts` is a DYNAMIC import, and it imports this file: this file must never be an entry module again (`service-cli.ts` is), or the import waits on the entry's own `await main()` and nothing settles (A11-225).
 * With `--move`, the result line is said by `startHerdr` after its four steps, so nothing more is printed here.
 */
async function startHerdrService({ move }: Readonly<{ move: boolean }>, { deps, out, moveDeps }: Cli): Promise<number> {
  const { defaultMoveDeps, startHerdr } = await import("./herdr-move.ts");
  const started = await startHerdr({ move }, moveDeps ?? defaultMoveDeps(deps), (line) => out.log(line));
  if (!move) out.log(`started the herdr service (${started.manager} ${started.id}), logging to ${started.log ?? "`journalctl --user -u atomaut-herdr`"}`);
  for (const line of ioWeightWarning(deps)) out.error(`atomaut: ${line}`);
  return 0;
}

/**
 * The warning `start` and `update` print on a Linux host whose user manager is not delegated the io controller (HEY-159), or none: there `IOWeight` is written and does nothing. Read through `deps`; a manager whose
 * delegation cannot be read is not warned about, since the file's absence says nothing.
 */
export function ioWeightWarning(deps: ServiceDeps): readonly string[] {
  if (deps.platform !== "linux") return [];
  const controllers = deps.read(`/sys/fs/cgroup/user.slice/user-${deps.uid}.slice/user@${deps.uid}.service/cgroup.subtree_control`);
  return controllers === null || controllers.split(/\s+/).includes("io") ? [] : [IO_NOT_DELEGATED];
}

async function startAndReport(name: ServiceName, { deps, out }: Cli): Promise<number> {
  const unit = await startService(name, deps);
  const journal = unit.companion === null ? unit.id : basename(unit.companion.path);
  const where = unit.address === null ? "" : `, served at ${unit.address}`;
  out.log(`started the ${name} service (${unit.manager} ${unit.id})${where}${unit.log ? `, logging to ${unit.log}` : `, logging to \`journalctl --user -u ${journal}\``}`);
  if (name === "instance") for (const line of ioWeightWarning(deps)) out.error(`atomaut: ${line}`);
  return 0;
}

async function stopAndReport(name: ServiceName, { deps, out }: Cli): Promise<number> {
  const isMarkedOnly = !deps.exists(unitFor(name, deps).path) && !hasOldUnit(name, deps);
  await stopService(name, deps);
  if (isMarkedOnly) {
    out.log(`the ${name} service is not registered; it is marked as off on purpose until \`atomaut start ${name}\``);
    return 0;
  }
  const panes = name === "herdr" ? "; every pane and agent it held ended" : "";
  out.log(`stopped the ${name} service${panes}; it will not start at login until \`atomaut start ${name}\``);
  return 0;
}

function reportStatus(name: ServiceName, { deps, out }: Cli): number {
  const state = serviceState(name, deps);
  const unit = unitFor(name, deps);
  const problem = unitProblem(name, deps);
  out.log(`${name}: ${STATE_WORDS[state]} (${unit.manager} ${unit.id})${problem === null ? "" : `. ${problem}. \`atomaut start ${name}\` writes the unit again`}`);
  return state === "running" ? 0 : NOT_RUNNING;
}

/**
 * Why systemd will not load `name`'s unit, or null when it loads (or the service is not registered, or runs under launchd). systemd's load state
 * says only `bad-setting`; the line it refused is `systemd-analyze verify`'s, such as `WorkingDirectory= path is not absolute`.
 * A unit systemd cannot read loads as `bad-setting` and never starts, and `systemctl is-active` says only `inactive`, so this asks for the load state.
 * @param name the service
 * @param deps the machine
 */
export function unitProblem(name: ServiceName, deps: ServiceDeps): string | null {
  const unit = unitOrNull(name, deps);
  if (unit === null) return null;
  if (unit.manager !== "systemd" || !deps.exists(unit.path)) return null;
  const state = deps.run("systemctl", ["--user", "show", "--property=LoadState", "--value", unit.id]).stdout.trim();
  if (state !== "bad-setting" && state !== "error") return null;
  const verify = deps.run("systemd-analyze", ["--user", "verify", unit.path]);
  const lines = `${verify.stderr}\n${verify.stdout}`.split("\n").map((line) => line.trim()).filter((line) => line.includes(unit.id) && line !== "");
  return `systemd reads ${unit.id} as ${state}${lines.length > 0 ? `: ${lines.join("; ")}` : ""}`;
}

/**
 * Stop the service and keep it from starting at login. The unit file stays, so `start` and `doctor` still find it. A page or terminal that
 * the exposure serves then loses its own entry, and nothing else. An auto-update is also marked as off on purpose, and one that is not registered is not refused (HEY-280).
 * @param name the service
 * @param deps the machine
 */
export async function stopService(name: ServiceName, deps: ServiceDeps): Promise<void> {
  const unit = unitFor(name, deps);
  const isRegistered = deps.exists(unit.path);
  if (!isRegistered && name !== UPDATER) throw new ServiceRefusal(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  if (isRegistered) stopUnit({ name, unit, deps });
  if (name === UPDATER) turnUpdatesOff(deps);
  const served = await servedAt(name, deps);
  if (served !== null) removeServe(served);
}

/**
 * Stops a registered unit and keeps it from starting at login.
 * @param agent the service, its unit and the machine
 */
function stopUnit(agent: LaunchdAgent): void {
  const { unit, deps } = agent;
  if (unit.manager === "launchd") stopLaunchd(agent);
  else must(deps.run("systemctl", ["--user", "disable", "--now", unit.id]), `systemctl --user disable --now ${unit.id}`);
}

/**
 * Stops an auto-update that is still scheduled under its old name, so that none is left running, and records that updates are off on purpose. The old unit files stay, for `atomaut start auto-update` to remove.
 * @param deps the machine
 */
function turnUpdatesOff(deps: ServiceDeps): void {
  const { timer, launchd } = oldUnitNames(UPDATER);
  if (deps.platform === "darwin" && hasOldUnit(UPDATER, deps)) {
    bootOutOldJob(launchd, deps);
    must(deps.run("launchctl", ["disable", `gui/${deps.uid}/${launchd}`]), `launchctl disable gui/${deps.uid}/${launchd}`);
  }
  if (deps.exists(join(systemdUserDir(deps), timer))) must(deps.run("systemctl", ["--user", "disable", "--now", timer]), `systemctl --user disable --now ${timer}`);
  deps.write(updatesOffPath(deps.env, deps.home), UPDATES_OFF_TEXT);
}

/** Boots the `agent` out when it is loaded, and disables it so a login does not load it. */
function stopLaunchd(agent: LaunchdAgent): void {
  const target = launchdTarget(agent.unit, agent.deps);
  if (isLoaded(agent)) launchctlMust(agent, "stop", ["bootout", target]);
  launchctlMust(agent, "disable", ["disable", target]);
}

/**
 * Removes this service's own entry from the exposure, once the service has stopped. Only that port's entry is removed, and only when it still proxies to this service.
 * @param served the service, its port, its loopback port and its exposure
 */
function removeServe(served: Served): void {
  const left = `the ${served.name} service is stopped, but its entry on port ${served.port} was not removed`;
  if (portStateOrRefuse(served, left).kind !== "ours") return;
  const removed = served.exposure.unserve(served.port, { local: served.local });
  if (removed.status !== 0) throw new ServiceRefusal(`${left}: ${removed.refusal ?? removed.stderr}`);
}

/** The state of the port `served` is on. REFUSES, after what was `left` undone, an exposure that cannot say. */
function portStateOrRefuse(served: Served, left: string) {
  try {
    return served.exposure.portState(served.port, served.local);
  } catch (err) {
    throw new ServiceRefusal(`${left}: ${(err as Error).message}`);
  }
}

/**
 * Write the unit, register it to start at login, and start it. Starting a service that runs already leaves it running. A page or terminal that
 * the exposure serves is checked first (nothing starts on a refusal), then started, then given its entry. An auto-update that starts is no longer marked as off.
 * The address it returns is the origin that names the served port, as a browser is given it, else the exposure's first origin.
 * @param name the service
 * @param deps the machine
 */
export async function startService(name: ServiceName, deps: ServiceDeps): Promise<Started> {
  const unit = unitFor(name, deps);
  const hostFile = hostFilePath(deps.env, deps.home, deps.read);
  if (!deps.exists(hostFile)) throw new ServiceRefusal(`there is no host file at ${hostFile}. Run \`atomaut onboard\` first.`);
  const served = await servedAt(name, deps);
  const dns = served === null ? null : await machineName(served);
  if (served !== null) {
    const taken = served.exposure.claim(served.port, served.local, served.name);
    if (taken !== null) throw new ServiceRefusal(taken);
  }
  installUnit(name, { unit }, deps);
  if (name === UPDATER) rmSync(updatesOffPath(deps.env, deps.home), { force: true });
  if (served === null || dns === null) return { ...unit, address: null };
  const result = served.exposure.serve(served.port, served.local);
  if (result.status !== 0) throw new TailnetRefusal(`the ${name} service started on 127.0.0.1, but the exposure does not reach it: ${result.refusal ?? result.stderr}`);
  const origins = served.exposure.origins({ name: dns, port: served.port });
  return { ...unit, address: `${origins.find((origin) => origin.endsWith(`:${served.port}`)) ?? origins[0]}/` };
}

/**
 * The name the exposure answers to: refuses before anything starts when this machine cannot be served, with the exposure's own sentence and its fix.
 * @param served the service, its port and its exposure
 */
async function machineName(served: Served): Promise<string> {
  const { exposure } = served;
  const why = exposure.readiness();
  if (why !== null) throw new ServiceRefusal(why);
  const name = await exposure.machineName();
  if (name === null) throw new ServiceRefusal("the exposure has no name for this machine, so there is no name for the board to answer to");
  return name;
}

/**
 * The service name a command line gives, `instance` when it gives none. REFUSES any other word.
 * @param word the word the command line gives, or none
 */
export function serviceName(word: string | undefined): ServiceName {
  if (word === undefined) return "instance";
  if ((SERVICE_NAMES as readonly string[]).includes(word)) return word as ServiceName;
  throw new ServiceRefusal(`\`${word}\` is not a service. Services: ${SERVICE_NAMES.join(", ")}`);
}

export function defaultServiceDeps(): ServiceDeps {
  return Object.freeze({
    platform: process.platform, env: process.env, home: homedir(), uid: userInfo().uid, node: process.execPath, toolRoot: toolEntryOf(TOOL_ROOT),
    run: defaultRun, exists: existsSync, read: readOrNull, write: (path, text) => writeAtomic(path, text, 0o644), commands: COMMANDS,
    user: userInfo().username,
    portHost: procPortHost(),
  });
}
