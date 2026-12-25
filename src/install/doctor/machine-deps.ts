// @ts-check
/**
 * THE DOCTOR'S QUESTIONS ANSWERED ON THE REAL MACHINE.
 */

import type { CodeHost, CurrentName } from "../../plugins/contracts/code-host.ts";
import type { DoctorDeps } from "./doctor-deps.ts";
import { restartingServices } from "../restart-watch/finding.ts";
import { liveRestartSeams } from "../restart-watch/report.ts";
import { defaultServiceDeps, serviceState, unitProblem, areUpdatesOff, type ServiceDeps } from "../service.ts";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, existsSync, existsSync as pathExists } from "node:fs";
import { realExec, realExecAsync, realProbe, realPlace } from "../../plugins/active.ts";
import { hostHerdrPlace } from "../herdr/herdr-place.ts";
import { readUpdateStatus, updateStatusPath } from "../update/update-safety.ts";
import { isStandingPair } from "../migration/folder-move.ts";
import { stateFolders } from "../migration/state-dir-migration.ts";
import { toolHomeFolder } from "../tool-copy/tool-home-migration.ts";
import { runHerdr, readHerdrStatus, herdrStatusPath } from "../herdr-upkeep.ts";
import { readShellCommand, realShellDeps } from "../shell-command/shell-command.ts";
import { toolDir, versionNameOf, runningToolVersion } from "../tool-copy/tool-versions.ts";
import { newerVersionSettings } from "../tool-copy/version-settings.ts";
import { readOrNull, TOOL_ROOT, hostFilePath, type Env } from "../paths.ts";
import { join, delimiter } from "node:path";
import { herdrConfigDir } from "../terminal.ts";
import { readHerdrCopies } from "../herdr/herdr-copies.ts";
import { readDrain, drainPath } from "../update/update-drain.ts";
import { readQueue } from "../instance-queue.ts";
import { runVersions } from "../../ticket-mode/queue/queue-pins.ts";
import { longWaits } from "../../ticket-mode/board-view/long-waits.ts";
import { readWaitDays } from "./doctor-wait-days.ts";
import { readSpans } from "./doctor-spans.ts";
import { findBuild, buildCandidates, UI_BUILD_DIR } from "../../ticket-mode/ui-server/ui-build.ts";
import { declaresUiBuild } from "../update/ui-asset.ts";
import { pluginCopiesOf } from "../../ticket-mode/pool-prepare/pool-pin.ts";
import { pluginProblems } from "../../ticket-mode/plugin-settings/plugins.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";
import { loadedCodeHost } from "../../plugins/code-host-slot.ts";
import { readOrganisation, unclonedOf } from "../../ticket-mode/worktree-ready/org-repos.ts";
import { warmOrigins, readReviewerMemory, reviewerMemoryPath, splitHeadKey, realOriginRun } from "../../ticket-mode/reviewer-port/reviewer-port.ts";
import { flakesViewOf, flakesPath } from "../../ticket-mode/pull-reading/flakes.ts";
import { chromiumReport } from "../programs/chromium.ts";
import { readEventTunnel } from "./doctor-event-tunnel.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import { messagingStateOfFile, messagingChecksOfFile } from "../../plugins/messaging-state.ts";
import { realRepairSeams } from "./doctor-repair.ts";
import type { DeclaredProject } from "../../plugins/manifest.ts";
import { pinnedPnpm } from "../programs/pnpm.ts";
import { viewOfFile, watchdogPath } from "../../ticket-mode/instance-health/watchdog-record.ts";
import type { HealthFigures } from "../../ticket-mode/instance-health/health-figures.ts";
import type { Watch } from "../../ticket-mode/reliability/watch.ts";
import { loadWatches, reliabilityWatchesPath } from "../../ticket-mode/reliability/store.ts";
import { request } from "node:http";
import { mirrorTags, mirrorGit } from "../tool-copy/tool-install.ts";
import { isReleaseTag } from "../../lib/release-tag.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";

const ANSWER_TIMEOUT_MS = 2000;

/** The doctor's readings of this machine, each the real one: what `atomaut doctor` asks, and what onboard asks when it ends (A11-145). */
export function defaultDoctorDeps(): DoctorDeps {
  const services = defaultServiceDeps();
  return {
    ...machineReadings(), ...serviceReadings(services), ...terminalReadings(), ...folderReadings(), ...installReadings(),
    ...boardReadings(), ...repositoryReadings(), ...pluginReadings(), ...agentOrgPluginReadings(),
    repairs: realRepairSeams({ env: process.env, home: homedir(), platform: process.platform, arch: process.arch }),
  };
}

function machineReadings(): Pick<DoctorDeps, "env" | "home" | "platform" | "arch" | "now" | "nodeVersion" | "which" | "readFile" | "exists" | "exec" | "execAsync" | "probe" | "fetch" | "hostPlace" | "pnpmVersion" | "mode" | "ownedByUser"> {
  return {
    env: process.env, home: homedir(), platform: process.platform, arch: process.arch, now: () => Date.now(),
    nodeVersion: nodeVersionReading, which: (name) => which(name), readFile: (path) => readFileSync(path, "utf8"), exists: existsSync,
    exec: realExec, execAsync: realExecAsync, probe: realProbe, fetch: (input, init) => fetch(input, init), hostPlace: realPlace,
    pnpmVersion: pinnedPnpmReading, mode: fileModeOf, ownedByUser: fileOwnedByUser,
  };
}

function serviceReadings(services: ServiceDeps): Pick<DoctorDeps, "serviceState" | "answers" | "healthy" | "unitProblem" | "updatesOff" | "herdrPlace" | "restartingServices"> {
  return {
    serviceState: (name) => serviceState(name, services), answers: (port) => answers(port), healthy: (port) => answers(port, "/api/health", { healthy: true }),
    unitProblem: (name) => unitProblem(name, services), updatesOff: () => areUpdatesOff(services), restartingServices: () => restartingServices(liveRestartSeams(services)), herdrPlace: (session) => hostHerdrPlace(services, session),
  };
}

/** The pairs of folders under `home` that the host file at `hostPath` leaves both standing. */
const standingFoldersOf = (home: string, hostPath: string) => [...stateFolders({ home, hostPath }), toolHomeFolder(home)].filter(isStandingPair);

const folderReadings = (): Pick<DoctorDeps, "standingFolders"> => ({ standingFolders: () => standingFoldersOf(homedir(), hostFilePath(process.env, homedir(), readOrNull)) });

function terminalReadings(): Pick<DoctorDeps, "herdrIntegrations" | "herdrVersion" | "herdrPlugins" | "herdrPluginCopies" | "herdrStatus" | "shellCommand"> {
  return {
    herdrIntegrations: () => runHerdr(["integration", "status"]), herdrVersion: herdrVersionReading,
    herdrPlugins: () => readOrNull(join(herdrConfigDir(process.env, homedir()), "plugins.json")), herdrPluginCopies: herdrPluginCopiesReading,
    herdrStatus: () => readHerdrStatus(herdrStatusPath(process.env, homedir())),
    shellCommand: () => readShellCommand(realShellDeps(process.env, homedir(), toolDir(process.env, homedir()))),
  };
}

function installReadings(): Pick<DoctorDeps, "updateStatus" | "drain" | "uiBuild" | "instanceVersion" | "releaseTags"> {
  return {
    updateStatus: () => readUpdateStatus(updateStatusPath(process.env, homedir())), drain: () => readDrain(drainPath(process.env, homedir())),
    uiBuild: () => ({ found: findBuild(buildCandidates()), declared: declaresUiBuild(TOOL_ROOT), looked: join(TOOL_ROOT, UI_BUILD_DIR), version: versionNameOf(TOOL_ROOT) }),
    instanceVersion: () => runningToolVersion(), releaseTags: localReleaseTags,
  };
}

function boardReadings(): Pick<DoctorDeps, "runs" | "longWaits" | "waitDays" | "spans" | "flakes" | "reviewerRefusals" | "eventTunnel" | "chromium" | "reliabilityWatches" | "boardFigures" | "watchdog" | "newerVersions"> {
  return {
    runs: runsReading, newerVersions: () => newerVersionSettings(toolDir(process.env, homedir()), runningToolVersion()), longWaits: longWaitsReading, waitDays: () => readWaitDays(), spans: () => readSpans(),
    flakes: (stateDir) => flakesViewOf(flakesPath(stateDir), Date.now()),
    reviewerRefusals: (stateDir) => [...readReviewerMemory(reviewerMemoryPath(stateDir)).memory.refusals].map(([key, { count, reason }]) => ({ ...splitHeadKey(key), count, reason })),
    eventTunnel: readEventTunnel, chromium: () => chromiumReport(), reliabilityWatches: reliabilityWatchesOf,
    ...boardHealthReaders(),
  };
}

function repositoryReadings(): Pick<DoctorDeps, "unclonedRepositories" | "currentRepositoryName" | "declaredRepositories" | "cloneRemotes" | "declaredProject"> {
  return {
    unclonedRepositories: unclonedRepositoriesOf, currentRepositoryName: (repository) => currentNameOf(repository),
    declaredRepositories: async () => (await import("../../project/project-config.ts")).homeProjectDeclaration().code, cloneRemotes: (clones) => warmOrigins(clones, realOriginRun),
    declaredProject: readDeclarationNow,
  };
}

function pluginReadings(): Pick<DoctorDeps, "pluginCopies" | "plugins" | "reviewing"> {
  return {
    pluginCopies: (wanted) => pluginCopiesOf(wanted, homedir()), plugins: (input) => pluginProblems(input), reviewing: gateHelpers(),
  };
}

function agentOrgPluginReadings(): Pick<DoctorDeps, "agentOrgPlugins"> {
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
  const configDir = herdrConfigDir(process.env, homedir());
  return readHerdrCopies(configDir, readOrNull(join(configDir, "plugins.json")));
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
 * What `codeHost`, the live one, calls `repository` now, read with the operation that says a rate limit where it has one; `undefined` when it cannot be asked (contract 4.9 or older).
 * @param repository the `owner/name` asked about
 * @param codeHost the code host asked
 */
export async function currentNameOf(repository: string, codeHost: Pick<CodeHost, "currentRepositoryName" | "readRepositoryName"> = loadedCodeHost()): Promise<CurrentName | undefined> {
  if (codeHost.readRepositoryName !== undefined) return codeHost.readRepositoryName(repository);
  return codeHost.currentRepositoryName?.(repository);
}

/** The project's declaration, read now and not by `homeProjectDeclaration`, which reads it once: the diagnosis after a repair must see the board number it wrote (HEY-8). */
async function readDeclarationNow(): Promise<DeclaredProject> {
  const { HOME_SETTINGS, readProjectDeclaration } = await import("../../project/project-config.ts");
  return readProjectDeclaration(HOME_SETTINGS);
}

function pinnedPnpmReading(): ReturnType<DoctorDeps["pnpmVersion"]> {
  try {
    const { command, args, via } = pinnedPnpm(["--version"]);
    return { version: versionPrintedBy(command, args), via };
  } catch {
    return { version: null, via: null };
  }
}

function versionPrintedBy(command: string, args: readonly string[]): string | null {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 120_000, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" } });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** What doctor reads of the board's health (A11-363): the figures the instance serves, and the watchdog's record in the state directory. */
function boardHealthReaders(): Pick<DoctorDeps, "boardFigures" | "watchdog"> {
  return {
    boardFigures: boardFiguresOf,
    watchdog: (stateDir) => viewOfFile(watchdogPath(stateDir), Date.now()),
  };
}

/** The figures the instance on `port` serves at `/api/health`, or null when it does not answer in time or serves none. */
async function boardFiguresOf(port: number): Promise<HealthFigures | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    return response.ok ? ((await response.json()) as { figures?: HealthFigures | null }).figures ?? null : null;
  } catch {
    return null;
  }
}

/** The reliability watches the board keeps in `stateDir` (A11-366), or null when it keeps none or the file cannot be read: the instance's own rows say what is wrong with its state. */
function reliabilityWatchesOf(stateDir: string): readonly Watch[] | null {
  try {
    const { watches } = loadWatches(reliabilityWatchesPath(stateDir));
    return Object.keys(watches).length === 0 ? null : Object.values(watches);
  } catch {
    return null;
  }
}

/** Whether 127.0.0.1:`port` answers `path`: with anything, or with a 2xx when `healthy`. */
function answers(port: number, path = "/", { healthy = false }: { healthy?: boolean; } = {}): Promise<boolean> {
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

function which(name: string, env: Env = process.env): string | null {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (dir !== "" && existsSync(join(dir, name))) return join(dir, name);
  }
  return null;
}

/** The release tags this install holds, read with git and no network: the mirror's when the install is in version folders, else the checkout's. None when git cannot be run. */
function localReleaseTags(): string[] {
  const mirror = toolDir(process.env, homedir());
  const tags = pathExists(join(mirror, "repo.git", "HEAD")) ? (() => { try { return mirrorTags(mirrorGit(mirror)); } catch { return null; } })() : null;
  if (tags !== null) return tags.filter((name) => isReleaseTag(name));
  const result = spawnSync("git", ["-C", TOOL_ROOT, "tag", "--list"], { encoding: "utf8", env: sandboxGitEnv() });
  return result.status === 0 ? result.stdout.split("\n").filter((name) => isReleaseTag(name)) : [];
}
