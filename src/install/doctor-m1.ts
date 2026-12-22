/**
 * Split out of `src/install/doctor.ts` so every part stays within 500 lines (max-lines burndown, module 27 declarations).,Moved: ANSWER_TIMEOUT_MS, Check, DoctorDeps, RUNNER_COMMAND, RefusedStart, UiBuildReading, WITHOUT_PLUGIN, answers, boardFiguresOf, boardHealthReaders, currentNameOf, declarationFor, defaultDoctorDeps, herdrInstallRepair, integrationsRepair, localReleaseTags, namedWriters, notClonedBecause, pinnedPnpmReading, pluginRepairsOf, pluginsOf, readDeclarationNow, refusedClone, reliabilityWatchesOf, versionPrintedBy, which, writingOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { type TicketSettings } from "../ticket-mode/settings.ts";
import { type ProviderBlock, type Providers } from "../ticket-mode/providers.ts";
import { type LoadResult, loadEnabled } from "../plugins/loader.ts";
import { messagingChecksOfFile, messagingStateOfFile } from "../plugins/messaging-state.ts";
import type {
  Catalog, DeclaredProject, HostPlaceReading, PluginDeps, PluginRepairs, ProbeRequest, Repair,
  RepairResult, ReviewerHelpers,
} from "../plugins/manifest.ts";
import { defaultCatalog, trackerWritingOf } from "../plugins/registry.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import {
  readReviewerMemory, reviewerMemoryPath, splitHeadKey, warmOrigins,
} from "../ticket-mode/reviewer-port.ts";
import { type FlakesView, flakesPath, flakesViewOf } from "../ticket-mode/flakes.ts";
import { longWaits, type LongWait } from "../ticket-mode/board-view/long-waits.ts";
import type { HealthFigures } from "../ticket-mode/health-figures.ts";
import { loadWatches, reliabilityWatchesPath } from "../ticket-mode/reliability/store.ts";
import type { Watch } from "../ticket-mode/reliability/watch.ts";
import { viewOfFile, watchdogPath, type WatchdogView } from "../ticket-mode/watchdog-record.ts";
import { type MessagingState } from "../plugins/view.ts";
import { type PreflightExec } from "../ticket-mode/preflight.ts";
import {
  hostFactsOf, type HostFacts, type SkillRef, skillRefs,
} from "../ticket-mode/plugin-contract.ts";
import {
  pluginProblems, type PluginContract, type PluginProblems,
} from "../ticket-mode/plugins.ts";
import { hostFilePath, readOrNull, TOOL_ROOT, type Env } from "./paths.ts";
import { type GitRead } from "./settings-uncommitted.ts";
import { existsSync as pathExists } from "node:fs";
import { ticketFolder } from "../ticket-mode/ticket-paths.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { isReleaseTag } from "../lib/release-tag.ts";
import { pinnedPnpm, type PnpmRunner, TOOL_PNPM_VERSION } from "./pnpm.ts";
import {
  defaultServiceDeps, serviceState, unitProblem, type RunResult, type ServiceName,
  type ServiceState,
} from "./service.ts";
import {
  type HerdrIntegration, herdrStatusPath, readHerdrStatus, runHerdr, type HerdrStatusFile,
} from "./herdr-upkeep.ts";
import { readUpdateStatus, updateStatusPath, type StatusFile } from "./update-safety.ts";
import { hostHerdrPlace, type HerdrPlace } from "./herdr-place.ts";
import { type HerdrCopies, readHerdrCopies } from "./herdr-copies.ts";
import type { PluginFiles } from "./terminal-release.ts";
import {
  agentOrgRepair, guardedRepair, programRepair, realRepairSeams, type RepairSeams,
} from "./doctor-repair.ts";
import { TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { drainPath, readDrain, type Drain } from "./update-drain.ts";
import { readShellCommand, realShellDeps, type ShellReading } from "./shell-command.ts";
import { runningToolVersion, toolDir, versionNameOf } from "./tool-versions.ts";
import { buildCandidates, findBuild, UI_BUILD_DIR } from "../ticket-mode/ui-build.ts";
import { declaresUiBuild } from "./ui-asset.ts";
import { mirrorGit, mirrorTags } from "./tool-install.ts";
import { readQueue } from "./instance-queue.ts";
import { pluginCopiesOf } from "../ticket-mode/pool-pin.ts";
import { runVersions, type PluginCopy, type RunVersion } from "../ticket-mode/queue/queue-pins.ts";
import { herdrConfigDir } from "./terminal.ts";
import { chromiumReport, type ChromiumReport } from "./chromium.ts";
import { realExec, realExecAsync, realPlace, realProbe } from "../plugins/active.ts";
import { loadedCodeHost } from "../plugins/code-host-slot.ts";
import { readOrganisation, unclonedOf } from "../ticket-mode/org-repos.ts";
import { readSpans, type SpansRead } from "./doctor-spans.ts";
import { readWaitDays, type WaitDaysRead } from "./doctor-wait-days.ts";
import { type DeclaredRepository } from "../declared-clone.ts";

/**
 * One row of the report. `section` heads the rows of one atomaut plugin (A11-163): consecutive rows with the same section are printed under it, indented, so each plugin has a
 * section of its own. A row with no section is a machine check. A `warning` row (A11-184) is `ok`, so the exit code and every reader of `ok` are unchanged; the report prints it as `WARN`
 * with its fix, for something to do at a person's moment that is not broken. A failing or warning row may carry its fix as a `repair` (A11-500), which `doctor --fix` and the update run, unless it names an item of the
 * escalation list. `at` is when the latest thing that failed a row ended, for a row that looks back over time (HEY-28). A row leaves this process only as `{ name, ok, detail }` or with its repair dropped (`host-doctor.ts`, `plugins-api.ts`).
 */
export type Check = Readonly<{ name: string; ok: boolean; detail: string; fix: string | null; section?: string; warning?: true; repair?: Repair; at?: number }>;

/** The board UI's build as this machine has it (A11-191): the folder `/` is served from, or null; whether the running version's release ships one; and where it is looked for. */
export type UiBuildReading = Readonly<{ found: string | null; declared: boolean; looked: string; version: string | null }>;

export type DoctorDeps = Readonly<{
  /** Runs one `tickets.preflight` command; a shell when absent. A test injects one so no process runs. */
  preflight?: PreflightExec;
  /** Reads a project's settings folder with `git` (HEY-74); `git` itself when absent. */
  git?: GitRead;
  env: Env;
  home: string;
  /** `node --version` of the `node` on PATH, or null when there is none. */
  nodeVersion: () => string | null;
  /** The first executable called `name` on PATH, or null. */
  which: (name: string) => string | null;
  readFile: (path: string) => string;
  /** A file's permission bits, or null when it cannot be read. */
  mode: (path: string) => number | null;
  /** Whether a file is owned by the user running the doctor, or null when it cannot be read (HEY-120: the `claude token` row). Absent: the owner is not checked, as in a test that gives none. */
  ownedByUser?: (path: string) => boolean | null;
  serviceState: (name: ServiceName) => ServiceState;
  /** Whether something answers HTTP on 127.0.0.1:`port`. */
  answers: (port: number) => Promise<boolean>;
  /** Whether 127.0.0.1:`port` answers `/api/health` with a 2xx: herdr web ui's own health route. */
  healthy: (port: number) => Promise<boolean>;
  /** Why the service manager will not load `name`'s unit, or null when it loads. */
  unitProblem: (name: ServiceName) => string | null;
  /** Runs a program for a plugin's checks (`security` for a key, `claude mcp list`): its exit status, and what it printed. */
  exec: PluginDeps["exec"];
  /** Runs a program for a plugin's checks without holding the event loop (A11-376): the board reads the doctor's figures on its own thread, where a synchronous `gh` of half a second is a held loop. Absent, `exec` stands in for it (a test). */
  execAsync?: PluginDeps["execAsync"];
  /** What `--version` the pinned pnpm prints, run as install and update run it, and the runner it went through: both null when no runner exists, the version null when the runner cannot start it. */
  pnpmVersion: () => { version: string | null; via: PnpmRunner | null };
  /** GETs `/` of a host and port for a plugin's checks (an exposure asks whether a served port answers): the status, or null when nothing answered. */
  probe: (request: ProbeRequest) => Promise<number | null>;
  /** What a plugin's checks call a service over HTTP with (the tracker's `ticket label` row asks Linear for the team's labels, A11-500). A test hands in one that answers, so no row reaches the network. */
  fetch: typeof fetch;
  /** Where the host file says the machine keeps what the code host's `gh` wrapper is rendered from, or why there is none (A11-160). Loaded by the caller, so this file stays import-light. */
  hostPlace: () => Promise<HostPlaceReading>;
  platform: NodeJS.Platform;
  /** Where the herdr server of `session` runs: its own service, the instance's cgroup, or elsewhere (A11-169). */
  herdrPlace: (session: string) => HerdrPlace;
  /** What the auto-update last saw: nothing yet, a status, or a file that cannot be read (A11-90). */
  updateStatus: () => StatusFile;
  /** `herdr integration status` run now (A11-184): its exit status and text. */
  herdrIntegrations: () => RunResult;
  /** What the person's login shell runs for `atomaut`: an alias, a function or a file, and the copy of the tool that ends in (A11-285). A test injects one, so no shell is started. */
  shellCommand: () => ShellReading;
  /** The CPU (`process.arch`): which herdr build the hand command downloads (A11-223). */
  arch: string;
  /** The text of `herdr --version` (`herdr 0.9.3`), or null when herdr cannot run. */
  herdrVersion: () => string | null;
  /** The text of herdr's `plugins.json`, or null. */
  herdrPlugins: () => string | null;
  /** The plugin copies herdr has not freed yet (HEY-87), or null when herdr keeps none by folder. Absent: doctor says nothing of them. A test injects them, so no folder is read. */
  herdrPluginCopies?: () => HerdrCopies | null;
  /** Whether a path exists: a herdr plugin's root is looked in for its release and the folders its build leaves (A11-500, A11-469, HEY-78). */
  exists: (path: string) => boolean;
  /** The real path of a path, which says what a plugin's `bin` link names; the default is this machine's. */
  realpath?: PluginFiles["realpath"];
  /** The newest herdr version and plugin tags the last `atomaut update` saw: nothing yet, a status, or a file that cannot be read (A11-184). */
  herdrStatus: () => HerdrStatusFile;
  /** The record of a breaking update that is draining: none, a drain, or a file that cannot be read (A11-169). */
  drain: () => Drain;
  /** Each live or parked run with the version of atomaut it started on, or null when the queue cannot be read (A11-169). */
  runs: () => readonly RunVersion[] | null;
  /** The queued runs that have waited more than two hours on the same ticket, read from the queue now, or null when the queue cannot be read (A11-298). */
  longWaits: () => readonly LongWait[] | null;
  /** The board's day record of queued waits (HEY-33), read from the state folder now. Absent: doctor says nothing of it. A test injects one, so no file is read. */
  waitDays?: () => WaitDaysRead;
  /** The records of the checks the board decides from spans (HEY-48), read from the state folder now, with no board key. Absent: doctor says nothing of them. A test injects them, so no file is read. */
  spans?: () => SpansRead;
  /** The rolling health figures the instance on `port` serves at `/api/health` (A11-363), or null when it does not answer or is a version from before them. */
  boardFigures: (port: number) => Promise<HealthFigures | null>;
  /** The reliability watches in `stateDir` (A11-366): the board-reliability tickets and the figures they name, or null when the board has none on record or the record cannot be read. */
  reliabilityWatches: (stateDir: string) => readonly Watch[] | null;
  /** The watchdog's record in `stateDir`, as `/api/health` serves it (A11-363): null when it has restarted nothing. */
  watchdog: (stateDir: string) => WatchdogView | null;
  /** The board UI's build, read now (A11-191). */
  uiBuild: () => UiBuildReading;
  /** The version this instance runs: its version folder's name, else its package's. */
  instanceVersion: () => string | null;
  /** The conventions plugins' installs now, as a session started now gets them (A11-169). */
  pluginCopies: (wanted: readonly string[]) => readonly PluginCopy[];
  /** The release tags this install holds, with no network (A11-90). */
  releaseTags: () => string[];
  /**
   * What a reviewer plugin's checks ask of core (A11-161): the gate's loader, and its refusal when its modules do not load (A11-144). Asked only of an enabled reviewer, so a machine with none
   * loads no gate. A test injects one, so no module is loaded.
   */
  reviewing: ReviewerHelpers;
  /** The code repositories the project declares (`code` in `project.json`). REJECTS with the reader's refusal when the declaration cannot be read, which a machine with no project does as it is imported (A11-292). */
  declaredRepositories: () => Promise<readonly DeclaredRepository[]>;
  /** The project's declaration, read now (HEY-8), which the code host's rows check the boards and the Apps' installations of. Absent: they check nothing of it. A test injects one, so no `project.json` is read. */
  declaredProject?: () => Promise<DeclaredProject>;
  /**
   * The live repositories of the organisation the host file holds no clone of, by `owner/name`, or why the organisation could not be listed (A11-355). Absent: doctor asks nothing of the organisation. A test injects one, so no `gh` runs.
   * The default asks the code host, as the account doctor runs as.
   */
  unclonedRepositories?: (clones: Readonly<Record<string, string>>) => Readonly<{ uncloned: readonly string[] }> | Readonly<{ unreadable: string }>;
  /**
   * Reads the `origin` of each of `clones` and answers the reader of a clone's `origin` URL, undefined for none (A11-360). When it is given, a `clones` entry that names no real repository is a failing row; a test that does not
   * give it is not asked. The default reads them together without holding the process still, as the board's sweeps do (A11-433).
   */
  cloneRemotes?: (clones: Readonly<Record<string, string>>) => Promise<(path: string) => string | undefined>;
  /** The starts of a reviewer herdr has refused, as the pool's reviewer memory in `stateDir` holds them (A11-241). A test injects them, so no file is read. */
  reviewerRefusals: (stateDir: string) => readonly RefusedStart[];
  /** The tests the flake log in `stateDir` lists as needing a fix (A11-300): flaked three times in seven days. A test injects them, so no file is read. */
  flakes: (stateDir: string) => FlakesView;
  /** The Chromium builds this machine has, read now: each build is a check, and `ticket:capture` needs both (A11-151). */
  chromium: () => ChromiumReport;
  /** Each plugin `tickets.plugins` names, as a session in `folder` gets it, and what is wrong with its contract (A11-140). A test injects one, so no install record, plugin file, version or `PATH` is read. */
  plugins: (input: { wanted: readonly string[]; folder: string; host: HostFacts }) => PluginProblems;
  /**
   * The atomaut plugins (A11-158): the registry's catalog, the loader (which imports only the bundled plugins the host enables), and what the project's `messaging` key says. A
   * test injects each, so no plugin module is imported and no `project.json` is read.
   */
  agentOrgPlugins: Readonly<{
    catalog: () => Catalog;
    load: (providers: Providers, catalog: Catalog, deps: PluginDeps, blocks?: readonly ProviderBlock[]) => Promise<LoadResult>;
    messaging: () => Promise<MessagingState>;
    /** The rows the enabled messaging plugin declares, for the files the project's `messaging` key resolves to (A11-162). THROWS the reader's or the loader's refusal. */
    messagingChecks: () => Promise<readonly Check[]>;
  }>;
  now: () => number;
  /** What a row's repair runs on this machine (A11-500). Absent, no row carries a repair but one that names an escalation item: a reader of the rows (the board, onboard's last report) is given none to run. */
  repairs?: RepairSeams;
  /**
   * The name (`owner/name`) the code host now knows a declared repository by (HEY-247): asked only for a declared repository that has no clone, so that a repository that has moved is not cloned again from its old name. `null`: the host
   * did not answer. `undefined`: the code host has no such operation (contract 4.9 or older). Absent, no one is asked and a missing clone is cloned as ever (a test).
   */
  currentRepositoryName?: (repository: string) => Promise<string | null | undefined>;
}>;

/** The command that shows why a runner cannot start the pinned pnpm, as a person types it. */
export const RUNNER_COMMAND: Record<PnpmRunner, string> = {
  "corepack beside node": `corepack pnpm@${TOOL_PNPM_VERSION} --version`,
  "corepack on PATH": `corepack pnpm@${TOOL_PNPM_VERSION} --version`,
  "npm exec": `npm exec --yes pnpm@${TOOL_PNPM_VERSION} -- --version`,
};

/** What a concern does with its plugin disabled, in the words of a row's detail. */
export const WITHOUT_PLUGIN: Readonly<Record<ProviderBlock, string>> = {
  tracker: "reads no tickets",
  codeHost: "reads no pull requests",
  publish: "publishes nothing",
  reviewer: "starts no reviewer",
  exposure: "serves the board on loopback only",
};

/** A pull request's reviewer that herdr refused to start for `count` starts in a row, with herdr's reason for the last (A11-241). */
export type RefusedStart = Readonly<{ url: string; head: string; count: number; reason: string }>;

/** What a plugin's rows repair with (A11-500): core's repairs, over this machine's seams, so a plugin's repair runs as a core row's does. */
export const pluginRepairsOf = (seams: RepairSeams): PluginRepairs => ({
  agentOrg: (args, runs) => agentOrgRepair(seams, args, runs),
  guarded: guardedRepair,
  moveAside: seams.moveAside,
  editHostFile: seams.editHostFile,
  editProjectFile: seams.editProjectFile,
});

/**
 * Why `repo` is not cloned when the code host names it `answer`, or `null` when it is to be: the same name in other letters is the transfer check's own comparison.
 * @param repo the declared repository
 * @param answer what the code host calls it now, or `null` when it did not answer
 * @returns the reason, or `null`
 */
export function notClonedBecause(repo: string, answer: string | null): string | null {
  if (answer === null) return `the code host did not answer about ${repo} (it may be unreachable, or closed to this account), so it is not cloned on this pass and the next pass asks again`;
  return answer.toLowerCase() === repo.toLowerCase() ? null : `${repo} is now ${answer}, so it is not cloned from its old name (the transfer check would hold it again)`;
}

/**
 * A repair that runs nothing and answers `ok: false` with `why`, so that the update's log says `could not repair clone of <repo>: <reason>` and a row with no repair is not silent there.
 * @param repo the declared repository
 * @param why the reason it is not cloned
 * @returns the repair
 */
export function refusedClone(repo: string, why: string): Repair {
  return { says: `report that ${repo} was not cloned, and clone nothing`, run: async () => ({ ok: false, line: `${repo} was not cloned: ${why}` }) };
}

/**
 * The declaration a plugin's rows read (HEY-8), from `declaredProject`, for `settings` of a host file that was accepted and whose `place` says it declares a project: any other host has none to check, and one
 * that cannot be read has its own row.
 */
export function declarationFor(settings: TicketSettings | null, place: HostPlaceReading, { declaredProject }: DoctorDeps): Pick<PluginDeps, "declaredProject"> {
  if (settings === null || place.kind === "no-project" || declaredProject === undefined) return {};
  return { declaredProject: () => declaredProject().catch(() => null) };
}

/**
 * The plugins as a worker's session gets them, asked once a run for both the plugin checks and the ticket writer's (A11-139). Null when the host file did not
 * parse or names no plugin, so the install record is not asked of a host with none to check.
 */
export function pluginsOf(settings: TicketSettings | null, deps: DoctorDeps): PluginProblems | null {
  if (settings === null || settings.plugins.length === 0) return null;
  return deps.plugins({ wanted: settings.plugins, folder: ticketFolder(settings, "<ticket>"), host: hostFactsOf(settings) });
}

/**
 * Each `plugin:skill` the writer's run names, of a plugin the session loads with a contract, with that contract (A11-139). Empty when the run names no such
 * skill, since a plugin that declares nothing is not checked.
 */
export function namedWriters(settings: TicketSettings, plugins: PluginProblems | null): (PluginContract & { ref: SkillRef })[] {
  const contracts = plugins?.contracts ?? [];
  const named = skillRefs(hostFactsOf(settings)).filter(({ key }) => key === "writer");
  return named.flatMap((ref) => contracts.filter(({ name }) => name === ref.plugin).map((contract) => ({ ...contract, ref })));
}

/** What the tracker plugin files a new-ticket run's tickets with, or the reason it declares none. */
export function writingOf(settings: TicketSettings): ReturnType<typeof trackerWritingOf> | string {
  try {
    return trackerWritingOf(settings.providers);
  } catch (error) {
    return (error as Error).message;
  }
}

/** herdr's repair when it is missing (A11-500): the herdr this release pins, put in place as onboard puts it. */
export function herdrInstallRepair(deps: Pick<DoctorDeps, "repairs">): Repair | undefined {
  const { repairs } = deps;
  if (repairs === undefined) return undefined;
  return guardedRepair(`install herdr ${TOOL_HERDR_VERSION}, the version this release pins`, async () => {
    const { path, version } = await repairs.installHerdr();
    return `installed herdr ${version} at ${path}`;
  });
}

/** The herdr integrations' repair (A11-500): `herdr integration install <name>` for each, one after the other, the call the update makes. */
export function integrationsRepair(names: readonly HerdrIntegration[], deps: DoctorDeps): Repair | undefined {
  const { repairs } = deps;
  if (repairs === undefined) return undefined;
  const installs = names.map((name) => programRepair(repairs, { file: "herdr", args: ["integration", "install", name] }));
  return {
    says: installs.map(({ says }) => says).join(" and "),
    run: async () => {
      const results: RepairResult[] = [];
      // One after the other: herdr writes each agent's hooks, and two installs at once would race on its config.
      for (const install of installs) results.push(await install.run());
      return { ok: results.every((result) => result.ok), line: results.map(({ line }) => line).join("; ") };
    },
  };
}

const ANSWER_TIMEOUT_MS = 2000;

/** The doctor's readings of this machine, each the real one: what `atomaut doctor` asks, and what onboard asks when it ends (A11-145). */
export function defaultDoctorDeps(): DoctorDeps {
  const services = defaultServiceDeps();
  return {
    env: process.env, home: homedir(),
    nodeVersion: () => {
      const result = spawnSync("node", ["--version"], { encoding: "utf8" });
      return result.status === 0 ? result.stdout.trim() : null;
    },
    which: (name) => which(name), readFile: (path) => readFileSync(path, "utf8"), exec: realExec, execAsync: realExecAsync,
    mode: (path) => { try { return statSync(path).mode & 0o777; } catch { return null; } },
    ownedByUser: (path) => { try { return statSync(path).uid === process.getuid?.(); } catch { return null; } },
    serviceState: (name) => serviceState(name, services), answers: (port) => answers(port),
    healthy: (port) => answers(port, "/api/health", { healthy: true }),
    unitProblem: (name) => unitProblem(name, services),
    pnpmVersion: pinnedPnpmReading,
    probe: realProbe, fetch: (input, init) => fetch(input, init),
    hostPlace: realPlace,
    platform: process.platform,
    arch: process.arch,
    herdrPlace: (session) => hostHerdrPlace(services, session),
    updateStatus: () => readUpdateStatus(updateStatusPath(process.env, homedir())),
    herdrIntegrations: () => runHerdr(["integration", "status"]),
    shellCommand: () => readShellCommand(realShellDeps(process.env, homedir(), toolDir(process.env, homedir()))),
    herdrVersion: () => {
      const result = runHerdr(["--version"]);
      return result.status === 0 ? result.stdout.trim() : null;
    },
    herdrPlugins: () => readOrNull(join(herdrConfigDir(process.env, homedir()), "plugins.json")),
    herdrPluginCopies: () => {
      const configDir = herdrConfigDir(process.env, homedir());
      return readHerdrCopies(configDir, readOrNull(join(configDir, "plugins.json")));
    },
    exists: existsSync,
    herdrStatus: () => readHerdrStatus(herdrStatusPath(process.env, homedir())),
    drain: () => readDrain(drainPath(process.env, homedir())),
    runs: () => {
      const queue = readQueue();
      return queue === null ? null : runVersions(queue);
    },
    longWaits: () => {
      const queue = readQueue();
      return queue === null ? null : longWaits(queue.entries, Date.now());
    },
    waitDays: () => readWaitDays(),
    spans: () => readSpans(),
    uiBuild: () => ({ found: findBuild(buildCandidates()), declared: declaresUiBuild(TOOL_ROOT), looked: join(TOOL_ROOT, UI_BUILD_DIR), version: versionNameOf(TOOL_ROOT) }),
    instanceVersion: () => runningToolVersion(),
    pluginCopies: (wanted) => pluginCopiesOf(wanted, homedir()),
    releaseTags: localReleaseTags,
    plugins: (input) => pluginProblems(input),
    reviewing: gateHelpers(),
    unclonedRepositories: (clones) => {
      const codeHost = loadedCodeHost();
      const organisation = readOrganisation(clones, codeHost);
      return "unreadable" in organisation ? organisation : { uncloned: unclonedOf(organisation.repositories, clones, codeHost).map(({ fullName }) => fullName) };
    },
    currentRepositoryName: (repository) => currentNameOf(repository),
    declaredRepositories: async () => (await import("../project-config.ts")).homeProjectDeclaration().code, cloneRemotes: (clones) => warmOrigins(clones),
    declaredProject: readDeclarationNow,
    reviewerRefusals: (stateDir) => [...readReviewerMemory(reviewerMemoryPath(stateDir)).memory.refusals].map(([key, { count, reason }]) => ({ ...splitHeadKey(key), count, reason })),
    flakes: (stateDir) => flakesViewOf(flakesPath(stateDir), Date.now()),
    chromium: () => chromiumReport(), ...boardHealthReaders(), reliabilityWatches: reliabilityWatchesOf,
    agentOrgPlugins: {
      catalog: defaultCatalog,
      load: (providers, catalog, pluginDeps, blocks) => loadEnabled(providers, catalog, pluginDeps, undefined, blocks),
      messaging: () => messagingStateOfFile(hostFilePath(process.env, homedir(), readOrNull)),
      messagingChecks: () => messagingChecksOfFile(hostFilePath(process.env, homedir(), readOrNull), { env: process.env, home: homedir() }),
    },
    now: () => Date.now(),
    repairs: realRepairSeams({ env: process.env, home: homedir(), platform: process.platform, arch: process.arch }),
  };
}

/** What the live code host calls `repository` now, or `undefined` when it cannot be asked (contract 4.9 or older). */
async function currentNameOf(repository: string): Promise<string | null | undefined> {
  const codeHost = loadedCodeHost();
  return codeHost.currentRepositoryName?.(repository);
}

/** The project's declaration, read now and not by `homeProjectDeclaration`, which reads it once: the diagnosis after a repair must see the board number it wrote (HEY-8). */
async function readDeclarationNow(): Promise<DeclaredProject> {
  const { HOME_SETTINGS, readProjectDeclaration } = await import("../project-config.ts");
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
