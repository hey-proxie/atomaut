/**
 * Split out of `src/install/service.ts` so every part stays within 500 lines (max-lines burndown, module 49 declarations).,Moved: BOOTOUT_POLL_MS, BOOTOUT_WAIT_MS, BOOTOUT_WAIT_SECONDS, LABEL_NOT_LOADED, LAUNCHD_PROBLEM, LIFT_SLICE_CAPS, LaunchdAgent, LaunchdFailure, LaunchdStep, ROOT_ADVICE, Served, Started, TailnetRefusal, bootoutAndWait, bootstrap, bundledExposure, exposureOf, failureOf, installLaunchd, installUnit, isLoaded, keepRunsSlice, keepingOwnEnv, launchctlMust, launchdRefusal, launchdTarget, liftRunsSliceCaps, loadExposurePlugin, loadLaunchd, machineName, migrateOneRenamedUnit, migrateRenamedUnits, oldUnitEnv, oldUnitFiles, oldUnitNames, prepareUnit, reloadService, removeLaunchdOldUnit, removeOldUnits, removeOneOldSystemdUnit, removeSystemdOldUnits, restartService, runAutoUpdateNow, servedAt, sleepSync, startService, stopLaunchd, writeRunsSlice, writeRunsWeights. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { mkdirSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { hostFilePath, type Env } from "./paths.ts";
import { terminalTarget } from "./terminal.ts";
import { stageRelease } from "./terminal-release.ts";
import { loadActive, realPluginDeps } from "../plugins/active.ts";
import { readLiveRuns } from "./instance-queue.ts";
import type { Exposure } from "../plugins/contracts/exposure.ts";
import type { PluginDeps } from "../plugins/manifest.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { HERDR_UNIT } from "./herdr-place.ts";
import {
  APPLY_WEIGHTS, RUNS_SLICE, RUNS_SLICE_TEXT, RUNS_WEIGHTS_DROPIN, RUNS_WEIGHTS_TEXT,
} from "./service-memory.ts";
import { resolveProviders } from "../ticket-mode/providers.ts";
import { uiPortOf } from "../ticket-mode/settings.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { unitEnvironment, type UnitEnvironment } from "./unit-environment.ts";
import { attempt } from "../lib/attempt.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import {
  SERVICE_NAMES, hostObject, liveRunsHold, must, systemdUserDir, unitFor,
} from "./service-m1.ts";
import type { RunResult, ServiceDeps, ServiceName, Unit } from "./service-m1.ts";

/** A served service that started on loopback, and whose entry on the network was then refused: it runs, and the exposure does not reach it. */
export class TailnetRefusal extends ServiceRefusal {}

/** A service the exposure serves: `ui` or `terminal`, the port it is served on, the loopback port it listens on and the exposure proxies to, and the exposure that serves it. */
export type Served = Readonly<{ name: "ui" | "terminal"; port: number; local: number; exposure: Exposure }>;

/** What `startService` returns: the unit, and the address it is served at, or null when it is served on loopback only. */
export type Started = Unit & Readonly<{ address: string | null }>;

const BOOTOUT_WAIT_SECONDS = 25;

/** How long a bootout is waited for: launchd gives a job `ExitTimeOut` (20 s by default) to exit before it kills it, so a little longer than that. */
const BOOTOUT_WAIT_MS = BOOTOUT_WAIT_SECONDS * 1000;

const BOOTOUT_POLL_MS = 250;

/** `launchctl bootout` exits with these when the label is not loaded (3: no such process, 113: could not find service): the state it was asked for. */
const LABEL_NOT_LOADED: readonly (number | null)[] = [3, 113];

/** The line launchctl ends a failed bootstrap with, which sends a person to `sudo` for what a user agent never needs it for. */
const ROOT_ADVICE = /^Try re-running the command as root for richer errors\.?$/im;

/** The service a launchctl step acts on: its name, its plist, and the machine's seams. */
type LaunchdAgent = Readonly<{ name: ServiceName; unit: Unit; deps: ServiceDeps }>;

/** What a launchd failure was doing, which picks the sentence that says what did not happen and the one command that undoes the failure. */
type LaunchdStep = "enable" | "disable" | "stop" | "restart" | "register";

const LAUNCHD_PROBLEM: Readonly<Record<LaunchdStep, string>> = { enable: "could not be enabled", disable: "could not be disabled", stop: "did not stop", restart: "did not restart", register: "did not load" };

/** A launchctl command that failed: the step it was part of, the command line, and what launchctl said. */
type LaunchdFailure = Readonly<{ step: LaunchdStep; command: string; said: string }>;

/**
 * The one-time rename migration an update runs: each service whose OLD-named unit is on this machine has it torn down (stopped, disabled,
 * deleted) and its new-named unit written, enabled and started in its place, carrying the old unit's `PATH` and `GH_CONFIG_DIR` (HEY-179),
 * because the caller's environment — an updater's — may be a shell's.
 *
 * HERDR IS MOVED ONLY WHEN NO RUN IS LIVE: a new unit started beside a running old server ends every pane, and while runs are live the
 * migration waits for the next quiet update. A queue that cannot be read (null) is a machine with no org to hold, so herdr migrates. One
 * service's refusal is said on `warn` and the others go on.
 * @param deps the machine
 * @param opts the live-runs reader and where warnings go
 * @param opts.liveRuns the reader of the instance's live runs, or the queue's own when none is given
 * @param opts.warn where warnings go
 * @returns one line per migrated service; none when nothing carried an old name
 */
export function migrateRenamedUnits(deps: ServiceDeps, opts: { liveRuns?: () => number | null; warn?: (line: string) => void } = {}): string[] {
  const liveRuns = opts.liveRuns ?? (() => readLiveRuns(deps.env));
  const warn = opts.warn ?? console.error;
  const lines: string[] = [];
  for (const name of SERVICE_NAMES) {
    const moved = attempt(() => migrateOneRenamedUnit(name, deps, { liveRuns, warn }));
    if (!moved.ok) warn(`atomaut update: the unit rename for ${name} was not finished: ${(moved.error as Error).message}`);
    else lines.push(...moved.value);
  }
  return lines;
}

/**
 * One service's rename: the old-named units are torn down and the new-named unit takes their place. Returns the line to say, or none when
 * the service carries no old name here, or herdr's runs are live.
 * @param name the service
 * @param deps the machine
 * @param seams the live-runs reader and where warnings go
 * @param seams.liveRuns the reader of the instance's live runs
 * @param seams.warn where warnings go
 */
function migrateOneRenamedUnit(name: ServiceName, deps: ServiceDeps, seams: { liveRuns: () => number | null; warn: (line: string) => void }): string[] {
  const old = oldUnitNames(name);
  if (oldUnitFiles(name, deps).length === 0) return [];
  if (name === "herdr" && liveRunsHold(seams)) return [];
  const moved = unitFor(name, { ...deps, env: keepingOwnEnv(deps.env, oldUnitEnv(name, deps)) });
  removeOldUnits(name, deps);
  installUnit(name, moved, deps);
  return [`moved ${name} from its old unit (${old.systemd}, ${old.launchd}) to the new name, enabled and started`];
}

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
function oldUnitEnv(name: ServiceName, deps: ServiceDeps): UnitEnvironment | null {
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
 * Write the runs slice on a host whose herdr service was installed before it (HEY-141), and reload systemd. A unit's own settings reach such a host as any change to a unit does, through `update`'s migration;
 * the slice is no service's unit, so nothing else writes it. It reads and writes through `deps`, and reloads and lifts the slice's caps even when nothing was written, so a call that was refused is tried again.
 * Returns the files written.
 */
export function keepRunsSlice(deps: ServiceDeps): readonly string[] {
  if (deps.platform !== "linux" || !deps.exists(join(systemdUserDir(deps), HERDR_UNIT.systemd))) return [];
  const written = [...writeRunsSlice(deps), ...writeRunsWeights(deps)];
  must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  must(liftRunsSliceCaps(deps), `systemctl ${LIFT_SLICE_CAPS.join(" ")}`);
  must(deps.run("systemctl", [...APPLY_WEIGHTS]), `systemctl ${APPLY_WEIGHTS.join(" ")}`);
  return written;
}

const LIFT_SLICE_CAPS = ["--user", "set-property", "--runtime", RUNS_SLICE, "MemoryMax=infinity", "MemorySwapMax=infinity"];

/**
 * Write a registered service's unit again from what is installed now, and restart it (A11-184). The terminal's unit names the `plugin_root` of herdr web ui, so a plugin that moved is run only
 * once the unit is rewritten; `restartService` alone would start the old folder again. Synchronous, as `update` is: it does not touch the exposure's entry, which is the service's port, not its process.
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
    must(deps.run("systemctl", ["--user", "restart", unit.id]), `systemctl --user restart ${unit.id}`);
  }
}

/**
 * Restart a registered service, so it loads the tool's `current` version again. Writes no unit: the plist names `<tool>/current`, which an update does not change. On launchd a service that
 * is registered but not loaded is bootstrapped, and one that is not registered is refused.
 */
export function restartService(name: ServiceName, deps: ServiceDeps): void {
  const unit = unitFor(name, deps);
  if (unit.manager === "launchd") {
    const agent = { name, unit, deps };
    if (isLoaded(agent)) launchctlMust(agent, "restart", ["kickstart", "-k", launchdTarget(unit, deps)]);
    else if (deps.exists(unit.path)) bootstrap(agent);
    else throw new ServiceRefusal(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  } else must(deps.run("systemctl", ["--user", "restart", unit.id]), `systemctl --user restart ${unit.id}`);
}

/**
 * Run the auto-update job now, rather than at its next timer (A11-169): a draining update applies the moment the last run has been stopped. Systemd starts the oneshot service the timer
 * starts, and launchd kickstarts the interval job. Throws a {@link ServiceRefusal} when the manager refuses.
 */
export function runAutoUpdateNow(deps: ServiceDeps): void {
  const unit = unitFor("auto-update", deps);
  if (unit.manager === "launchd") launchctlMust({ name: "auto-update", unit, deps }, "restart", ["kickstart", launchdTarget(unit, deps)]);
  // `--no-block`: the oneshot service runs `update`, which restarts the instance that asked for it, so waiting for it would hold the instance's loop while it is stopped.
  else must(deps.run("systemctl", ["--user", "start", "--no-block", unit.companion?.path ? basename(unit.companion.path) : unit.id]), "systemctl --user start --no-block atomaut-auto-update.service");
}

/** Boots the `agent` out when it is loaded, and disables it so a login does not load it. */
export function stopLaunchd(agent: LaunchdAgent): void {
  const target = launchdTarget(agent.unit, agent.deps);
  if (isLoaded(agent)) launchctlMust(agent, "stop", ["bootout", target]);
  launchctlMust(agent, "disable", ["disable", target]);
}

/**
 * Write the unit, register it to start at login, and start it. Starting a service that runs already leaves it running. A page or terminal that
 * the exposure serves is checked first (nothing starts on a refusal), then started, then given its entry.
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
  installUnit(name, unit, deps);
  if (served === null || dns === null) return { ...unit, address: null };
  const result = served.exposure.serve(served.port, served.local);
  if (result.status !== 0) throw new TailnetRefusal(`the ${name} service started on 127.0.0.1, but the exposure does not reach it: ${result.refusal ?? result.stderr}`);
  // The address says the port it is served on, as a browser is given it: the origin that names it, else the first one the exposure gives.
  const origins = served.exposure.origins({ name: dns, port: served.port });
  return { ...unit, address: `${origins.find((origin) => origin.endsWith(`:${served.port}`)) ?? origins[0]}/` };
}

/**
 * Write the unit (and the oneshot service a timer starts), register it to start at login, and start it. herdr is STARTED, never restarted: a start leaves a running server alone, and a restart ends every worker's
 * pane and agent. An old-named unit of the same service is torn down first, so a start on a machine that has not run the rename migration
 * cannot leave the service registered twice.
 */
export function installUnit(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  prepareUnit(unit, deps);
  removeOldUnits(name, deps);
  const previous = deps.read(unit.path);
  if (unit.companion !== null) deps.write(unit.companion.path, unit.companion.text);
  deps.write(unit.path, unit.text);
  if (unit.manager === "launchd") {
    installLaunchd({ name, unit, deps }, previous);
    return;
  }
  if (name === "herdr") { writeRunsSlice(deps); writeRunsWeights(deps); }
  must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  if (name === "herdr") { liftRunsSliceCaps(deps); deps.run("systemctl", [...APPLY_WEIGHTS]); }
  must(deps.run("systemctl", ["--user", "enable", unit.id]), `systemctl --user enable ${unit.id}`);
  const verb = name === "herdr" ? "start" : "restart";
  must(deps.run("systemctl", ["--user", verb, unit.id]), `systemctl --user ${verb} ${unit.id}`);
}

/**
 * Stops, disables and deletes the old-named units of `name`, so the new-named unit that follows is the only one the service manager knows.
 * A stop that fails is a refusal and nothing is deleted: the old unit keeps running, and a second copy beside it is worse than saying why.
 * @param name the service
 * @param deps the machine
 */
function removeOldUnits(name: ServiceName, deps: ServiceDeps): void {
  if (deps.platform === "darwin") { removeLaunchdOldUnit(name, deps); return; }
  removeSystemdOldUnits(name, deps);
}

/**
 * The old-named timer before the old-named oneshot service it starts, so no tick runs from a unit about to be deleted.
 * @param name the service
 * @param deps the machine
 */
function removeSystemdOldUnits(name: ServiceName, deps: ServiceDeps): void {
  const old = oldUnitNames(name);
  removeOneOldSystemdUnit(old.timer, deps);
  removeOneOldSystemdUnit(old.systemd, deps);
}

/**
 * One old unit file: stopped, disabled and deleted when the service manager's directory holds it. A failing disable is said and carried
 * past — a dangling enable symlink is cosmetic — but a failing stop leaves the old unit running, and deleting under it would put a second
 * copy beside it, so it is a refusal.
 * @param unitName the old unit's name, timer or service
 * @param deps the machine
 */
function removeOneOldSystemdUnit(unitName: string, deps: ServiceDeps): void {
  const path = join(systemdUserDir(deps), unitName);
  if (!deps.exists(path)) return;
  must(deps.run("systemctl", ["--user", "stop", unitName]), `systemctl --user stop ${unitName}`);
  deps.run("systemctl", ["--user", "disable", unitName]);
  rmSync(path);
}

/**
 * The old-named plist is booted out and deleted. A bootout the manager answers with "not loaded" is the job that was never running, and
 * goes on; any other refusal is said and nothing is deleted.
 * @param name the service
 * @param deps the machine
 */
function removeLaunchdOldUnit(name: ServiceName, deps: ServiceDeps): void {
  const old = oldUnitNames(name);
  const path = join(deps.home, "Library", "LaunchAgents", `${old.launchd}.plist`);
  if (!deps.exists(path)) return;
  const target = `gui/${deps.uid}/${old.launchd}`;
  const booted = deps.run("launchctl", ["bootout", target]);
  if (booted.status !== 0 && !LABEL_NOT_LOADED.includes(booted.status)) {
    throw new ServiceRefusal(`launchctl bootout ${target} failed: ${(booted.stderr || booted.stdout).trim() || `exit ${booted.status}`}`);
  }
  rmSync(path);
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

/** Registers the `agent`'s plist, just written over the `previous` text, with launchd and loads it. */
function installLaunchd(agent: LaunchdAgent, previous: string | null): void {
  const { unit, deps } = agent;
  mkdirSync(dirname(unit.log as string), { recursive: true, mode: 0o700 });
  launchctlMust(agent, "enable", ["enable", launchdTarget(unit, deps)]);
  loadLaunchd(agent, previous);
}

/** What every writer of a unit does first: REFUSES `unit` when it has nothing to run, and copies the release it names into place with `deps`. */
export function prepareUnit(unit: Unit, deps: ServiceDeps): void {
  if (unit.unrunnable !== undefined) throw new ServiceRefusal(unit.unrunnable);
  if (unit.release !== undefined) stageRelease(unit.release, deps.env, deps.home);
}

/**
 * Loads the agent's plist into the user's launchd domain, whatever is there already (A11-224): `launchctl bootstrap` refuses a label that is loaded. A label not loaded is bootstrapped. A loaded
 * one is booted out, waited for, and bootstrapped when its plist differs from the `previous` text on disk (a loaded agent keeps the plist it was loaded with; a plist that was not there is
 * different), and kickstarted with `-k` when it does not. herdr is the exception: it is only kickstarted without `-k`, because a restart ends every worker's pane.
 */
function loadLaunchd(agent: LaunchdAgent, previous: string | null): void {
  const { name, unit, deps } = agent;
  const target = launchdTarget(unit, deps);
  if (isLoaded(agent)) {
    // A loaded herdr job that exited (a `server stop` is a successful exit, which `KeepAlive` leaves alone) is started again; one that runs is left running by a kickstart without `-k`.
    if (name === "herdr") launchctlMust(agent, "restart", ["kickstart", target]);
    else if (previous === unit.text) launchctlMust(agent, "restart", ["kickstart", "-k", target]);
    else {
      bootoutAndWait(agent);
      bootstrap(agent);
    }
  } else bootstrap(agent);
}

export const bootstrap = (agent: LaunchdAgent) => launchctlMust(agent, "register", ["bootstrap", `gui/${agent.deps.uid}`, agent.unit.path]);

/** Runs `launchctl <args>`. REFUSES, in {@link launchdRefusal}'s words, any exit but 0. */
function launchctlMust(agent: LaunchdAgent, step: LaunchdStep, args: string[]): void {
  const result = agent.deps.run("launchctl", args);
  if (result.status !== 0) throw launchdRefusal(agent, failureOf(step, args, result));
}

/** Boots the label out and waits until launchd no longer lists it, because a bootstrap sent while it is listed fails with `Bootstrap failed: 5`. REFUSES a label still listed after the wait. */
export function bootoutAndWait(agent: LaunchdAgent): void {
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

const sleepSync = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

const isLoaded = ({ unit, deps }: LaunchdAgent) => deps.run("launchctl", ["print", launchdTarget(unit, deps)]).status === 0;

/** What launchctl said to a command that failed, without the advice to run as root, or its exit status when it said nothing. */
function failureOf(step: LaunchdStep, args: string[], result: RunResult): LaunchdFailure {
  const said = (result.stderr || result.stdout).replace(ROOT_ADVICE, "").trim();
  return { step, command: `launchctl ${args.join(" ")} failed`, said: said || `exit ${result.status}` };
}

/** The refusal for a failed launchctl step: which service, what launchctl said, and the one line that fixes it by hand. Never "re-run as root". PURE. */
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

/** The unit's place in the manager's namespace: `gui/<uid>/<label>` for launchd. */
export const launchdTarget = (unit: Unit, deps: ServiceDeps) => `gui/${deps.uid}/${unit.id}`;

/**
 * Which port `name` is served on by the exposure, and the loopback port it listens on. Null when the service is not served: the instance and auto-update never are, and neither is a
 * host whose exposure serves nothing (`local`). A host file the readers refuse, or an exposure whose settings are not valid, is refused by name.
 */
export async function servedAt(name: ServiceName, deps: ServiceDeps): Promise<Served | null> {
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

/** The exposure plugin a host file enables, loaded with every program it runs going through `deps.run`. REFUSES, naming it, a host file the readers refuse and a plugin the loader refuses. */
async function exposureOf(host: Record<string, unknown>, deps: ServiceDeps): Promise<Exposure> {
  return deps.exposure !== undefined ? deps.exposure(host) : bundledExposure(host, deps);
}

/** The bundled exposure plugin `host` enables, loaded over `deps`, with a refusal said as the service's own. */
async function bundledExposure(host: Record<string, unknown>, deps: ServiceDeps): Promise<Exposure> {
  try {
    const active = await loadExposurePlugin(host, deps);
    return active.exposure();
  } catch (err) {
    // The readers' refusals and the loader's both name what is wrong; the service says them as its own.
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

/** The name the exposure answers to: refuses before anything starts when this machine cannot be served, with the exposure's own sentence and its fix. */
async function machineName(served: Served): Promise<string> {
  const { exposure } = served;
  const why = exposure.readiness();
  if (why !== null) throw new ServiceRefusal(why);
  const name = await exposure.machineName();
  if (name === null) throw new ServiceRefusal("the exposure has no name for this machine, so there is no name for the board to answer to");
  return name;
}
