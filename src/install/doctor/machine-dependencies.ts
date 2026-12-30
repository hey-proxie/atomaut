// @ts-check
/**
 * THE DOCTOR'S QUESTIONS ANSWERED ON THE REAL MACHINE.
 */

import { spawnSync } from "node:child_process";
import { existsSync, existsSync as pathExists, readFileSync, statSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { factOf } from "../../lib/unreadable.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import { isReleaseTag } from "../../lib/versions/release-tag.ts";
import { loadedCodeHost } from "../../plugins/activation/code-host-slot.ts";
import { loadEnabled } from "../../plugins/activation/loader.ts";
import { realExec, realExecAsync, realPlace, realProbe } from "../../plugins/active.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { CurrentName } from "../../plugins/contracts/code-host/repository-access.types.ts";
import { gateHelpers } from "../../plugins/handed-to-plugins/reviewing-gate.ts";
import { messagingChecksOfFile, messagingStateOfFile } from "../../plugins/management/messaging-state.ts";
import type { DeclaredProject } from "../../plugins/manifest/doctor.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { loadSignals } from "../../ticket-mode/board-signals/store.ts";
import { longWaits } from "../../ticket-mode/board-view/waits/long-waits.ts";
import type { HealthFigures } from "../../ticket-mode/instance-health/health-figures.types.ts";
import { viewOfFile, watchdogPath } from "../../ticket-mode/instance-health/watchdog-record.ts";
import { pluginProblems } from "../../ticket-mode/plugin-settings/plugins.ts";
import { pluginCopiesOf } from "../../ticket-mode/pool-prepare/pool-pin.ts";
import { flakesPath, flakesViewOf } from "../../ticket-mode/pull-reading/flakes.ts";
import { runVersions } from "../../ticket-mode/queue/queue-pins.ts";
import { loadWatches, reliabilityWatchesPath } from "../../ticket-mode/reliability/store.ts";
import type { Watch } from "../../ticket-mode/reliability/watch.types.ts";
import { readReviewerMemory, reviewerMemoryPath, splitHeadKey } from "../../ticket-mode/reviewer-port/reviewer-port.ts";
import { realOriginRun, warmOrigins } from "../../ticket-mode/reviewer-port/reviewer-port/clone-repositories.ts";
import { buildCandidates, findBuild, UI_BUILD_DIR } from "../../ticket-mode/ui-server/ui-build.ts";
import { readOrganisation, unclonedOf } from "../../ticket-mode/worktree-ready/org-repos.ts";
import { readHerdrCopies } from "../herdr/herdr-copies.ts";
import { hostHerdrPlace } from "../herdr/herdr-place.ts";
import { herdrStatusPath, readHerdrStatus, runHerdr } from "../herdr-upkeep/herdr-upkeep.ts";
import { readQueue } from "../instance-queue.ts";
import { isStandingPair } from "../migration/folder-move.ts";
import { stateFolders } from "../migration/state-directory-migration.ts";
import { hostFilePath, readOrNull, TOOL_ROOT } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import { chromiumReport } from "../programs/chromium.ts";
import { pinnedPnpm } from "../programs/pnpm.ts";
import { restartingServices } from "../restart-watch/finding.ts";
import { liveRestartSeams } from "../restart-watch/report.ts";
import type { ServiceDependencies } from "../service.ts";
import { areUpdatesOff, defaultServiceDependencies, serviceState, unitProblem } from "../service.ts";
import { readShellCommand, realShellDependencies } from "../shell-command/shell-command.ts";
import { herdrConfigDirectory } from "../terminal.ts";
import { toolHomeFolder } from "../tool-copy/tool-home-migration.ts";
import { mirrorGit, mirrorTags } from "../tool-copy/tool-install/git-mirror.ts";
import { runningToolVersion, toolDirectory, versionNameOf } from "../tool-copy/tool-versions.ts";
import { newerVersionSettings } from "../tool-copy/version-settings.ts";
import { doesDeclareUiBuild } from "../update/ui-asset.ts";
import { drainPath, readDrain } from "../update/update-drain.ts";
import { readUpdateStatus, updateStatusPath } from "../update/update-safety.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import { readEventTunnel } from "./doctor-event-tunnel.ts";
import { realRepairSeams } from "./doctor-repair/real-repair-seams.ts";
import { readSpans } from "./doctor-spans.ts";
import { readWaitDays } from "./doctor-wait-days.ts";
import type { AnsweringOptions, HealthAnswer } from "./machine-dependencies.types.ts";

const ANSWER_TIMEOUT_MS = 2000;

/** The doctor's readings of this machine, each the real one: what `atomaut doctor` asks, and what onboard asks when it ends (A11-145). */
export function defaultDoctorDependencies(): DoctorDependencies {
  const services = defaultServiceDependencies();
  return {
    ...machineReadings(), ...serviceReadings(services), ...terminalReadings(), ...folderReadings(), ...installReadings(),
    ...boardReadings(), ...repositoryReadings(), ...pluginReadings(), ...agentOrgPluginReadings(),
    repairs: realRepairSeams({ env: process.env, home: homedir(), platform: process.platform, arch: process.arch }),
  };
}

function machineReadings(): Pick<DoctorDependencies, "env" | "home" | "platform" | "arch" | "now" | "nodeVersion" | "which" | "readFile" | "exists" | "exec" | "execAsync" | "probe" | "fetch" | "hostPlace" | "pnpmVersion" | "mode" | "ownedByUser"> {
  return {
    env: process.env, home: homedir(), platform: process.platform, arch: process.arch, now: () => Date.now(),
    nodeVersion: nodeVersionReading, which: (name) => which(name), readFile: (path) => readFileSync(path, "utf8"), exists: existsSync,
    exec: realExec, execAsync: realExecAsync, probe: realProbe, fetch: (input, init) => fetch(input, init), hostPlace: realPlace,
    pnpmVersion: pinnedPnpmReading, mode: fileModeOf, ownedByUser: fileOwnedByUser,
  };
}

function serviceReadings(services: ServiceDependencies): Pick<DoctorDependencies, "serviceState" | "answers" | "healthy" | "unitProblem" | "updatesOff" | "herdrPlace" | "restartingServices"> {
  return {
    serviceState: (name) => serviceState(name, services), answers: (port) => isAnswering(port), healthy: (port) => isAnswering(port, { path: "/api/health", healthy: true }),
    unitProblem: (name) => unitProblem(name, services), updatesOff: () => areUpdatesOff(services), restartingServices: () => restartingServices(liveRestartSeams(services)), herdrPlace: (session) => hostHerdrPlace(services, session),
  };
}

/** The pairs of folders under `home` that the host file at `hostPath` leaves both standing. */
const standingFoldersOf = (home: string, hostPath: string) => [...stateFolders({ home, hostPath }), toolHomeFolder(home)].filter(isStandingPair);

const folderReadings = (): Pick<DoctorDependencies, "standingFolders"> => ({ standingFolders: () => standingFoldersOf(homedir(), hostFilePath(process.env, homedir(), readOrNull)) });

/** The herdr plugins file of this machine. */
const herdrPluginsPath = () => join(herdrConfigDirectory(process.env, homedir()), "plugins.json");

function terminalReadings(): Pick<DoctorDependencies, "herdrIntegrations" | "herdrVersion" | "herdrPlugins" | "herdrPluginCopies" | "herdrStatus" | "shellCommand"> {
  return {
    herdrIntegrations: () => runHerdr(["integration", "status"]), herdrVersion: herdrVersionReading,
    herdrPlugins: () => readOrNull(herdrPluginsPath()), herdrPluginCopies: herdrPluginCopiesReading,
    herdrStatus: () => readHerdrStatus(herdrStatusPath(process.env, homedir())),
    shellCommand: shellCommandReading,
  };
}

/** The shell command of this machine, read against the installed tool's directory. */
function shellCommandReading() {
  const home = homedir();
  return readShellCommand(realShellDependencies(process.env, home, toolDirectory(process.env, home)));
}

function installReadings(): Pick<DoctorDependencies, "updateStatus" | "drain" | "uiBuild" | "instanceVersion" | "releaseTags"> {
  return {
    updateStatus: () => readUpdateStatus(updateStatusPath(process.env, homedir())), drain: () => readDrain(drainPath(process.env, homedir())),
    uiBuild: () => ({ found: findBuild(buildCandidates()), declared: doesDeclareUiBuild(TOOL_ROOT), looked: join(TOOL_ROOT, UI_BUILD_DIR), version: versionNameOf(TOOL_ROOT) }),
    instanceVersion: () => runningToolVersion(), releaseTags: localReleaseTags,
  };
}

function boardReadings(): Pick<DoctorDependencies, "runs" | "longWaits" | "waitDays" | "spans" | "flakes" | "reviewerRefusals" | "reviewerMissing" | "eventTunnel" | "chromium" | "reliabilityWatches" | "boardFigures" | "watchdog" | "newerVersions"> {
  return {
    runs: runsReading, newerVersions: () => newerVersionSettings(toolDirectory(process.env, homedir()), runningToolVersion()), longWaits: longWaitsReading, waitDays: () => readWaitDays(), spans: () => readSpans(),
    flakes: (stateDirectory) => flakesViewOf(flakesPath(stateDirectory), Date.now()),
    reviewerMissing: (stateDirectory) => loadSignals(stateDirectory).find(({ kind }) => kind === "reviewer-missing")?.reason ?? null,
    reviewerRefusals: (stateDirectory) => [...readReviewerMemory(reviewerMemoryPath(stateDirectory)).memory.refusals].map(([key, { count, reason }]) => ({ ...splitHeadKey(key), count, reason })),
    eventTunnel: readEventTunnel, chromium: () => chromiumReport(), reliabilityWatches: reliabilityWatchesOf,
    ...boardHealthReaders(),
  };
}

function repositoryReadings(): Pick<DoctorDependencies, "unclonedRepositories" | "currentRepositoryName" | "declaredRepositories" | "cloneRemotes" | "declaredProject"> {
  return {
    unclonedRepositories: unclonedRepositoriesOf, currentRepositoryName: (repository) => currentNameOf(repository),
    declaredRepositories: async () => { const { homeProjectDeclaration } = await import("../../project/project-config.ts"); return homeProjectDeclaration().code; }, cloneRemotes: (clones) => warmOrigins(clones, realOriginRun),
    declaredProject: readDeclarationNow,
  };
}

function pluginReadings(): Pick<DoctorDependencies, "pluginCopies" | "plugins" | "reviewing"> {
  return {
    pluginCopies: (wanted) => pluginCopiesOf(wanted, homedir()), plugins: (input) => pluginProblems(input), reviewing: gateHelpers(),
  };
}

function agentOrgPluginReadings(): Pick<DoctorDependencies, "agentOrgPlugins"> {
  return {
    agentOrgPlugins: {
      catalog: defaultCatalog,
      load: loadEnabled,
      messaging: () => messagingStateOfFile(hostFilePath(process.env, homedir(), readOrNull)),
      messagingChecks: () => messagingChecksOfFile(hostFilePath(process.env, homedir(), readOrNull), { env: process.env, home: homedir() }),
    },
  };
}

function nodeVersionReading() {
  const result = spawnSync("node", ["--version"], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

function fileModeOf(path: string) {
  try {
    return statSync(path).mode & 0o777;
  } catch {
    return null;
  }
}

function fileOwnedByUser(path: string) {
  try {
    return statSync(path).uid === process.getuid?.();
  } catch {
    return null;
  }
}

function herdrVersionReading() {
  const result = runHerdr(["--version"]);
  return result.status === 0 ? result.stdout.trim() : null;
}

function herdrPluginCopiesReading() {
  const configDirectory = herdrConfigDirectory(process.env, homedir());
  return readHerdrCopies(configDirectory, readOrNull(join(configDirectory, "plugins.json")));
}

function runsReading() {
  const queue = readQueue();
  return queue === null ? null : runVersions(queue);
}

function longWaitsReading() {
  const queue = readQueue();
  return queue === null ? null : longWaits(queue.entries, Date.now());
}

function unclonedRepositoriesOf(clones: Readonly<Record<string, string>>) {
  const codeHost = loadedCodeHost();
  const organisation = readOrganisation(clones, codeHost);
  return "unreadable" in organisation ? organisation : { uncloned: unclonedOf(organisation.repositories, clones, codeHost).map(({ fullName }) => fullName) };
}

/**
 * What `codeHost`, the live one, calls `repository` now, read with the operation that says a rate limit where it has one; `undefined` when it cannot be asked (contract 4.9 or older), and Unreadable when it was asked and did not answer.
 * @param repository the `owner/name` asked about
 * @param codeHost the code host asked
 */
export async function currentNameOf(repository: string, codeHost: Pick<CodeHost, "currentRepositoryName" | "readRepositoryName"> = loadedCodeHost()): Promise<CurrentName | Unreadable | undefined> {
  const read = codeHost.readRepositoryName === undefined ? codeHost.currentRepositoryName?.(repository) : codeHost.readRepositoryName(repository);
  return factOf(await read, "the code host did not answer");
}

/** The project's declaration, read now and not by `homeProjectDeclaration`, which reads it once: the diagnosis after a repair must see the board number it wrote (HEY-8). */
async function readDeclarationNow(): Promise<DeclaredProject> {
  const { HOME_SETTINGS, readProjectDeclaration } = await import("../../project/project-config.ts");
  return readProjectDeclaration(HOME_SETTINGS);
}

function pinnedPnpmReading(): ReturnType<DoctorDependencies["pnpmVersion"]> {
  try {
    const { command, args, via } = pinnedPnpm(["--version"]);
    return { version: versionPrintedBy(command, args), via };
  } catch {
    return { version: null, via: null };
  }
}

function versionPrintedBy(command: string, arguments_: readonly string[]): string | null {
  const result = spawnSync(command, arguments_, { encoding: "utf8", timeout: 120_000, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" } });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** What doctor reads of the board's health (A11-363): the figures the instance serves, and the watchdog's record in the state directory. */
function boardHealthReaders(): Pick<DoctorDependencies, "boardFigures" | "watchdog"> {
  return {
    boardFigures: boardFiguresOf,
    watchdog: (stateDirectory) => viewOfFile(watchdogPath(stateDirectory), Date.now()),
  };
}

/** The figures the instance on `port` serves at `/api/health`, or null when it does not answer in time or serves none. */
async function boardFiguresOf(port: number): Promise<HealthFigures | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    return response.ok ? ((await response.json()) as HealthAnswer).figures ?? null : null;
  } catch {
    return null;
  }
}

/** The reliability watches the board keeps in `stateDirectory` (A11-366), or null when it keeps none or the file cannot be read: the instance's own rows say what is wrong with its state. */
function reliabilityWatchesOf(stateDirectory: string): readonly Watch[] | null {
  try {
    const { watches } = loadWatches(reliabilityWatchesPath(stateDirectory));
    return Object.keys(watches).length === 0 ? null : Object.values(watches);
  } catch {
    return null;
  }
}

/** Whether 127.0.0.1:`port` answers `path`: with anything, or with a 2xx when `healthy`. */
function isAnswering(port: number, { path = "/", healthy = false }: AnsweringOptions = {}): Promise<boolean> {
  return new Promise((done) => {
    const call = request({ host: "127.0.0.1", port, path, method: "GET", timeout: ANSWER_TIMEOUT_MS }, (response) => {
      response.resume();
      const status = response.statusCode ?? 0;
      done(!healthy || (status >= 200 && status < 300));
    });
    call.on("timeout", () => call.destroy());
    call.on("error", () => done(false));
    call.end();
  });
}

function which(name: string, environment: Environment = process.env): string | null {
  const directories = (environment.PATH ?? "").split(delimiter);
  for (const directory of directories) {
    if (directory !== "" && existsSync(join(directory, name))) return join(directory, name);
  }
  return null;
}

/** The release tags this install holds, read with git and no network: the mirror's when the install is in version folders, else the checkout's. None when git cannot be run. */
function localReleaseTags(): string[] {
  const mirror = toolDirectory(process.env, homedir());
  const tags = pathExists(join(mirror, "repo.git", "HEAD")) ? (() => { try { return mirrorTags(mirrorGit(mirror)); } catch { return null; } })() : null;
  if (tags !== null) return tags.filter((name) => isReleaseTag(name));
  const result = spawnSync("git", ["-C", TOOL_ROOT, "tag", "--list"], { encoding: "utf8", env: sandboxGitEnvironment() });
  return result.status === 0 ? result.stdout.split("\n").filter((name) => isReleaseTag(name)) : [];
}
