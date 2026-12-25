/**
 * The production wiring of `update`: the mirror, builds, services, queue, status, the doctor's repairs, herdr, the watchdog, the runs' slice and the conventions plugins, each read through the real modules. The `*Wiring` functions take stand-ins for the tests.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { isToolVersion, LATEST } from "../../lib/release-tag.ts";
import { keepListener } from "../listener-upkeep.ts";
import { liveRestartSeams, reportRestarts } from "../restart-watch/report.ts";
import { defaultServiceDependencies, ioWeightWarning, keepRunsSlice, registerService, reloadService, restartService, serviceState } from "../service.ts";
import { hostFilePath, readOrNull, TOOL_ROOT } from "../paths.ts";
import { hostSettings, readLiveRuns, readQueue, readStartingRuns } from "../instance-queue.ts";
import { toolRootsInUse } from "../../ticket-mode/queue/queue-pins.ts";
import type { Queue } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../../ticket-mode/settings/index.types.ts";
import { pinnedPnpm } from "../programs/pnpm.ts";
import { runProgram, stateOfRecord, updateConventions } from "../programs/plugin-install.ts";
import type { ConventionsUpdate, Run } from "../programs/plugin-install.types.ts";
import { updateStatusPath, writeUpdateStatus } from "./update-safety.ts";
import { clearDrain, drainPath, readDrain, writeDrain } from "./update-drain.ts";
import { buildVersion, completeUiBuild, currentVersionName, fetchMirror, mirrorGit, pruneVersions, swapCurrent, uiBuildReleased, didSeedMirror } from "../tool-copy/tool-install.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { migrateThroughCurrent } from "../update-units.ts";
import { isAlive, listenerRelease, restartsItself } from "../../messaging/watch/release-watch.ts";
import { defaultLedgerPath } from "../../messaging/ledger/state.ts";
import { findBun } from "../programs/bun.ts";
import { gitRemoteTags, herdrStatusPath, herdrUpkeep, readHerdrStatus, runHerdr, writeHerdrStatus } from "../herdr-upkeep.ts";
import type { PluginReinstallDependencies } from "../herdr-upkeep.ts";
import type { HerdrNewest } from "../herdr/herdr-program.types.ts";
import { standingFacts, standingFactsPath } from "../migration/standing-facts.ts";
import { wantedIntegrations } from "../herdr/herdr-integrations-wanted.ts";
import { runPluginAction } from "../herdr/herdr-program.ts";
import { herdrConfigDirectory } from "../terminal.ts";
import { hostInstallUpkeep } from "../host/host-install.ts";
import { hostCheckHistoryPath, recordHostCheck } from "../host/host-check-history.ts";
import { messageOf } from "../doctor/doctor-repair.ts";
import type { UpdateDependencies, Channel } from "./index.types.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../../lib/git-env.ts";
import type { ServiceDeps as ServiceDependencies } from "../service.ts";
import type { Env as Environment } from "../paths.types.ts";
import type { HerdrSeams, HostFilePin, ListenerNoteView, WiringFacts } from "./wiring.types.ts";
import { toolDirectory } from "../tool-copy/tool-versions.ts";
import type { Exec, Git } from "../tool-copy/tool-install.types.ts";
import { UpdateRefusal } from "./dependencies.ts";

/**
 * The production wiring of the update: the real mirror, builds, services, queue and status. Corepack fetches the pinned pnpm the first time, and with no person at a prompt it must not ask.
 * The first update from a checkout seeds the mirror from the checkout's own remote; an install made in version folders has its mirror already.
 * @param upkeep what each enabled plugin keeps true
 * @param newestHerdr herdr's newest version, read before the lock
 */
export function defaultUpdateDependencies(upkeep: UpdateDependencies["upkeep"], newestHerdr: HerdrNewest): UpdateDependencies {
  process.env.COREPACK_ENABLE_DOWNLOAD_PROMPT = "0";
  const wired: WiringFacts = { home: homedir(), services: defaultServiceDependencies(), settings: hostSettings() };
  return {
    ...mirrorDependencies(wired),
    ...serviceDependencies(wired),
    ...recordDependencies(wired),
    ...upkeepDependencies(wired, upkeep, newestHerdr),
  };
}

function mirrorDependencies(wired: WiringFacts): Pick<UpdateDependencies, "root" | "git" | "fetch" | "build" | "completeUi" | "released" | "swap" | "current" | "pinned"> {
  const tool = toolDirectory(process.env, wired.home);
  const git = mirrorGit(tool);
  return {
    root: TOOL_ROOT, git,
    fetch: (channel) => fetchTheMirror(tool, git, channel),
    ...buildDependencies(tool),
    ...versionDependencies(tool),
  };
}

function fetchTheMirror(tool: string, git: Git, channel: Channel): void {
  const exec: Exec = execFileSync;
  if (!existsSync(join(tool, "repo.git", "HEAD"))) didSeedMirror(tool, execFileSync("git", ["-C", TOOL_ROOT, "remote", "get-url", "origin"], { encoding: "utf8", env: sandboxGitEnvironment() }).trim(), exec);
  fetchMirror(git, channel);
}

function buildDependencies(tool: string): Pick<UpdateDependencies, "build" | "completeUi" | "released"> {
  const exec: Exec = execFileSync;
  return {
    build: (name, ref) => buildVersion({ tool, name, ref, exec, pnpm: pinnedPnpm }),
    completeUi: (name) => completeUiBuild({ tool, name }),
    released: (tag) => uiBuildReleased({ tool, tag }),
  };
}

function versionDependencies(tool: string): Pick<UpdateDependencies, "swap" | "current" | "pinned"> {
  return {
    swap: (name) => swapCurrent(tool, name),
    current: () => currentVersionName(tool),
    pinned: () => pinnedVersion(),
  };
}

function serviceDependencies(wired: WiringFacts): Pick<UpdateDependencies, "state" | "restart" | "restartsItself" | "liveRuns" | "startingRuns" | "pause" | "inUse" | "prune"> {
  const { home, services } = wired;
  return {
    state: (name) => serviceState(name, services),
    restart: (name) => restartService(name, services),
    restartsItself: (name) => name === "listener" && restartsItself(dirname(defaultLedgerPath(home)), { now: Date.now(), alive: isAlive }),
    ...queueDependencies(wired),
  };
}

function queueDependencies({ home }: WiringFacts): Pick<UpdateDependencies, "liveRuns" | "startingRuns" | "pause" | "inUse" | "prune"> {
  const tool = toolDirectory(process.env, home);
  return {
    liveRuns: () => readLiveRuns(),
    startingRuns: () => readStartingRuns(),
    pause: (ms) => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    },
    inUse: () => versionsInUse(readQueue(), { state: dirname(defaultLedgerPath(home)), now: Date.now(), alive: isAlive }),
    prune: (inUse) => pruneVersions({ tool, inUse, self: TOOL_ROOT }),
  };
}

function recordDependencies(wired: WiringFacts): Pick<UpdateDependencies, "migrate" | "drain" | "maxDeferHours" | "now" | "status"> {
  return {
    ...migrateDependencies(wired),
    ...drainDependencies(wired),
    now: () => Date.now(),
    ...statusDependencies(wired),
  };
}

function migrateDependencies({ home, services, settings }: WiringFacts): Pick<UpdateDependencies, "migrate"> {
  const tool = toolDirectory(process.env, home);
  return {
    migrate: () => migrateThroughCurrent({
      tool, oldRoot: TOOL_ROOT,
      inProcess: () => migrateInstall({ oldRoot: TOOL_ROOT, tool, home, env: process.env, services, hostPath: hostFilePath(process.env), binDir: settings?.binDir ?? join(home, ".local", "bin") }),
    }),
  };
}

function drainDependencies({ home, settings }: WiringFacts): Pick<UpdateDependencies, "drain" | "maxDeferHours"> {
  const drainFile = drainPath(process.env, home);
  return {
    drain: { read: () => readDrain(drainFile), write: (record) => writeDrain(drainFile, record), clear: () => clearDrain(drainFile) },
    maxDeferHours: settings?.updateMaxDeferHours ?? 2,
  };
}

function statusDependencies({ home }: WiringFacts): Pick<UpdateDependencies, "status"> {
  const statusPath = updateStatusPath(process.env, home);
  return { status: { write: (status) => writeUpdateStatus(statusPath, status) } };
}

function upkeepDependencies({ home, services, settings }: WiringFacts, upkeep: UpdateDependencies["upkeep"], newestHerdr: HerdrNewest): Pick<UpdateDependencies, "upkeep" | "conventions" | "herdr" | "watchdog" | "runsSlice" | "listener" | "restarts" | "hostInstall" | "hostCheckHistory" | "repair" | "out"> {
  return {
    upkeep,
    ...conventionsWiring(settings, home),
    ...herdrWiring(newestHerdr, services),
    ...watchdogWiring(services),
    ...runsSliceWiring(services),
    ...listenerWiring(services),
    ...hostDependencies(home),
  };
}

function hostDependencies(home: string): Pick<UpdateDependencies, "hostInstall" | "hostCheckHistory" | "repair" | "out"> {
  const tool = toolDirectory(process.env, home);
  return {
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
export function versionsInUse(queue: Queue | null, { state, now, alive }: ListenerNoteView): string[] | null {
  if (queue === null) return null;
  const listener = listenerRelease(state, { now, alive });
  return [...toolRootsInUse(queue), ...(listener === null ? [] : [listener])];
}

/**
 * The production wiring of the update's repairs (A11-500): the doctor's own rows and repairs, read as `atomaut doctor` reads them. The doctor's modules are loaded only when the repairs run, so the move is not slowed by
 * its imports. A queue that cannot be read is taken as live, as `doctor --fix` takes it, so a restart waits.
 */
function doctorRepairWiring(): UpdateDependencies["repair"] {
  return {
    diagnose: async () => {
      const { defaultDoctorDependencies } = await import("../doctor/machine-dependencies.ts");
      const { diagnose } = await import("../doctor/diagnose.ts");
      return diagnose(defaultDoctorDependencies());
    },
    runsLive: () => (readLiveRuns() ?? 1) > 0,
  };
}

/**
 * The `toolVersion` the host file pins, when it is a release tag (`latest` is no pin).
 * @param environment the environment, which names the host file
 */
export function pinnedVersion(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  const text = readOrNull(hostFilePath(environment));
  if (text === null) return undefined;
  const pinned = attempt(() => (JSON.parse(text) as HostFilePin).toolVersion);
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
export function herdrWiring(newestHerdr: HerdrNewest, services: ServiceDependencies, seams: HerdrSeams = {}): Pick<UpdateDependencies, "herdr"> {
  const { env: environment, home } = services;
  return {
    herdr: () => herdrUpkeep({
      ...herdrPluginWiring(services, seams),
      integrations: () => wantedIntegrations(services),
      ...herdrRecordWiring(environment, home),
      newestHerdr,
    }),
  };
}

/**
 * What herdr's upkeep keeps between updates under `home`: its status file, and what it has said once; `environment` may name the tool home.
 * @param environment the environment, which may name the tool home
 * @param home the user's home folder
 */
const herdrRecordWiring = (environment: Environment, home: string) => ({
  standing: standingFacts(standingFactsPath(home)),
  lastStatus: () => readHerdrStatus(herdrStatusPath(environment, home)),
  writeStatus: (status: Parameters<typeof writeHerdrStatus>[1]) => writeHerdrStatus(herdrStatusPath(environment, home), status),
});

/**
 * What moving or reinstalling a herdr plugin runs on this machine: `herdr` as the person, `git ls-remote`, the bun found now, and the terminal's unit rewritten and restarted through the service manager. The update's
 * upkeep and `doctor --fix`'s reinstall of a plugin whose build is gone (A11-500) both run it.
 * @param services the service manager, files and env the wiring runs on
 * @param seams a stand-in `herdr` or git for a test
 */
export function herdrPluginWiring(services: ServiceDependencies, seams: HerdrSeams = {}): PluginReinstallDependencies {
  return {
    ...herdrCommandWiring(seams),
    ...herdrMachineWiring(services),
  };
}

function herdrCommandWiring(seams: HerdrSeams): Pick<PluginReinstallDependencies, "herdr" | "remoteTags" | "pluginAction"> {
  return {
    herdr: seams.herdr ?? runHerdr,
    remoteTags: seams.remoteTags ?? gitRemoteTags,
    pluginAction: seams.pluginAction ?? runPluginAction,
  };
}

function herdrMachineWiring(services: ServiceDependencies): Pick<PluginReinstallDependencies, "pluginsJson" | "bunDir" | "path" | "exists" | "terminalState" | "restartTerminal" | "now"> {
  const { env: environment, home } = services;
  return {
    pluginsJson: () => services.read(join(herdrConfigDirectory(environment, home), "plugins.json")),
    bunDir: () => bunFolder(services),
    path: environment.PATH ?? "/usr/bin:/bin",
    exists: services.exists,
    terminalState: () => serviceState("terminal", services),
    restartTerminal: () => reloadService("terminal", services),
    now: () => Date.now(),
  };
}

function bunFolder(services: ServiceDependencies): string | null {
  const bun = findBun(services.home, services.env.PATH, services.exists);
  return bun === null ? null : dirname(bun);
}

/**
 * The production wiring of the watchdog's upkeep (A11-363): a machine whose instance service is registered and whose watchdog service is not, gets the watchdog registered and started. A watchdog that is registered and stopped
 * is a person's `atomaut stop watchdog`, and is left stopped. Exported so the wiring is tested with stand-in services.
 * @param services the service manager, files and env the wiring runs on
 */
export function watchdogWiring(services: ServiceDependencies): Pick<UpdateDependencies, "watchdog"> {
  return {
    watchdog: () => keepWatchdog(services),
  };
}

function keepWatchdog(services: ServiceDependencies): ConventionsUpdate {
  try {
    if (serviceState("instance", services) === "not-registered" || serviceState("watchdog", services) !== "not-registered") return { said: [], failed: [] };
    return registerWatchdog(services);
  } catch (error) {
    return { said: [], failed: [`the watchdog service could not be registered: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}. Run \`atomaut start watchdog\``] };
  }
}

function registerWatchdog(services: ServiceDependencies): ConventionsUpdate {
  registerService("watchdog", services);
  return { said: ["registered the watchdog service, which restarts the instance when it stalls: `atomaut stop watchdog` turns it off"], failed: [] };
}

/**
 * The production wiring of the listener's upkeep and the restart watch (HEY-374). Exported so the wiring is tested with stand-in services.
 * @param services the service manager, files and env the wiring runs on
 */
export function listenerWiring(services: ServiceDependencies): Pick<UpdateDependencies, "listener" | "restarts"> {
  return { listener: () => keepListener(services), restarts: () => reportRestarts(liveRestartSeams(services)) };
}

/** The production wiring of the runs slice's upkeep (HEY-141) over `services`, so the slice reaches a host that is already installed. Exported so the wiring is tested with stand-in services. */
export function runsSliceWiring(services: ServiceDependencies): Pick<UpdateDependencies, "runsSlice"> {
  return { runsSlice: () => runsSliceUpkeep(services) };
}

/** The upkeep of the runs' slice over `services`: what it wrote and the io warning, or why it could not be set up. */
function runsSliceUpkeep(services: ServiceDependencies): ConventionsUpdate {
  const done = attempt(() => keepRunsSlice(services));
  if (!done.ok) return { said: [], failed: [`the runs' slice could not be set up: ${messageOf(done.error).split("\n", 1)[0]}`] };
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
export function conventionsWiring(settings: Pick<TicketSettings, "plugins"> | null, home: string, run: Run = runProgram): Pick<UpdateDependencies, "conventions"> {
  return {
    conventions: () => (settings === null ? { said: [], failed: [] } : updateConventions(settings.plugins, { run, stateOf: stateOfRecord(home, { record: join(home, ".claude", "plugins", "installed_plugins.json") }) })),
  };
}
