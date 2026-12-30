import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { LoadResult } from "../../plugins/activation/loader.types.ts";
import type { CurrentName } from "../../plugins/contracts/code-host/repository-access.types.ts";
import type { MessagingState } from "../../plugins/management/view.types.ts";
import type { PluginDependencies } from "../../plugins/manifest.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import type { ProbeRequest } from "../../plugins/manifest/dependencies.types.ts";
import type { DeclaredProject, HostPlaceReading } from "../../plugins/manifest/doctor.types.ts";
import type { ReviewerHelpers } from "../../plugins/manifest/reviewer.types.ts";
import type { DeclaredRepository } from "../../project/declared-clone.types.ts";
import type { LongWait } from "../../ticket-mode/board-view/waits/long-waits.types.ts";
import type { HealthFigures } from "../../ticket-mode/instance-health/health-figures.types.ts";
import type { WatchdogView } from "../../ticket-mode/instance-health/watchdog-record.types.ts";
import type { HostFacts } from "../../ticket-mode/plugin-settings/plugin-contract.types.ts";
import type { PluginProblems } from "../../ticket-mode/plugin-settings/plugins.types.ts";
import type { PreflightExec } from "../../ticket-mode/pool/preflight.types.ts";
import type { ProviderBlock } from "../../ticket-mode/providers/providers.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { FlakesView } from "../../ticket-mode/pull-reading/flakes.types.ts";
import type { PluginCopy, RunVersion } from "../../ticket-mode/queue/queue-pins.types.ts";
import type { Watch } from "../../ticket-mode/reliability/watch.types.ts";
import type { HerdrCopies } from "../herdr/herdr-copies.types.ts";
import type { HerdrPlace } from "../herdr/herdr-place.types.ts";
import type { HerdrStatusFile } from "../herdr-upkeep/herdr-upkeep.ts";
import type { FolderPaths } from "../migration/folder-move.types.ts";
import type { Environment } from "../paths.types.ts";
import type { ChromiumReport } from "../programs/chromium.types.ts";
import type { PnpmRunner } from "../programs/pnpm.types.ts";
import type { Restarting } from "../restart-watch/finding.types.ts";
import type { RunResult, ServiceName, ServiceState } from "../service.ts";
import type { ShellReading } from "../shell-command/shell-command.types.ts";
import type { PluginFiles } from "../terminal-holder/index.types.ts";
import type { InstalledSettings } from "../tool-copy/version-settings.types.ts";
import type { Drain } from "../update/update-drain.types.ts";
import type { StatusFile } from "../update/update-safety.types.ts";
import type { EventTunnelReading } from "./doctor-event-tunnel.types.ts";
import type { RepairSeams } from "./doctor-repair.types.ts";
import type { SpansRead } from "./doctor-spans.types.ts";
import type { WaitDaysRead } from "./doctor-wait-days.types.ts";
import type { Check } from "./rows/check-row.types.ts";
import type { GitRead } from "./settings-uncommitted.types.ts";

/** The board UI's build as this machine has it (A11-191): the folder `/` is served from, or null; whether the running version's release ships one; and where it is looked for. */
export type UiBuildReading = Readonly<{ found: string | null; declared: boolean; looked: string; version: string | null }>;

export type DoctorDependencies = Readonly<{
  /** Runs one `tickets.preflight` command; a shell when absent. A test injects one so no process runs. */
  preflight?: PreflightExec;
  /** Reads a project's settings folder with `git` (HEY-74); `git` itself when absent. */
  git?: GitRead;
  env: Environment;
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
  exec: PluginDependencies["exec"];
  /** Runs a program for a plugin's checks without holding the event loop (A11-376): the board reads the doctor's figures on its own thread, where a synchronous `gh` of half a second is a held loop. Absent, `exec` stands in for it (a test). */
  execAsync?: PluginDependencies["execAsync"];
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
  /** Whether a person turned automatic updates off (HEY-280). */
  updatesOff: () => boolean;
  /** The services that keep restarting (HEY-374), read without writing anything. Absent reads none, as in a test that gives none. */
  restartingServices?: () => readonly Restarting[];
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
  /** The folders that took the tool's name and stand at both their old and their new path. */
  standingFolders: () => readonly (FolderPaths & { what: string })[];
  /** The record of a breaking update that is draining: none, a drain, or a file that cannot be read (A11-169). */
  drain: () => Drain;
  /** Each live or parked run with the version of atomaut it started on, or null when the queue cannot be read (A11-169). */
  runs: () => readonly RunVersion[] | null;
  /** The installed versions newer than this one and what each knows of the host file (HEY-399). Absent, none is read. */
  newerVersions?: () => Promise<readonly InstalledSettings[]>;
  /** The queued runs that have waited more than two hours on the same ticket, read from the queue now, or null when the queue cannot be read (A11-298). */
  longWaits: () => readonly LongWait[] | null;
  /** The board's day record of queued waits (HEY-33), read from the state folder now. Absent: doctor says nothing of it. A test injects one, so no file is read. */
  waitDays?: () => WaitDaysRead;
  /** The records of the checks the board decides from spans (HEY-48), read from the state folder now, with no board key. Absent: doctor says nothing of them. A test injects them, so no file is read. */
  spans?: () => SpansRead;
  /** The rolling health figures the instance on `port` serves at `/api/health` (A11-363), or null when it does not answer or is a version from before them. */
  boardFigures: (port: number) => Promise<HealthFigures | null>;
  /** The reliability watches in `stateDirectory` (A11-366): the board-reliability tickets and the figures they name, or null when the board has none on record or the record cannot be read. */
  reliabilityWatches: (stateDirectory: string) => readonly Watch[] | null;
  /** The watchdog's record in `stateDirectory`, as `/api/health` serves it (A11-363): null when it has restarted nothing. */
  watchdog: (stateDirectory: string) => WatchdogView | null;
  /** The board UI's build, read now (A11-191). */
  uiBuild: () => UiBuildReading;
  /** The version this instance runs: its version folder's name, else its package's. */
  instanceVersion: () => string | null;
  /** The conventions plugins' installs now, as a session started now gets them (A11-169). */
  pluginCopies: (wanted: readonly string[]) => readonly PluginCopy[];
  /** The release tags this install holds, with no network (A11-90). */
  releaseTags: () => string[];
  /** atomaut's own release as the plugins' account says it (`toolVersionOf`); read off this install when absent. */
  toolVersion?: () => string;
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
  /** The starts of a reviewer herdr has refused, as the pool's reviewer memory in `stateDirectory` holds them (A11-241). A test injects them, so no file is read. */
  reviewerRefusals: (stateDirectory: string) => readonly RefusedStart[];
  /** The sentence the running board says of a reviewer it should have and has not (HEY-66), from its signals in `stateDirectory`, or null. THROWS where they cannot be read. A test injects it, so no file is read. */
  reviewerMissing: (stateDirectory: string) => string | null;
  /** The tests the flake log in `stateDirectory` lists as needing a fix (A11-300): flaked three times in seven days. A test injects them, so no file is read. */
  flakes: (stateDirectory: string) => FlakesView;
  /** The Chromium builds this machine has, read now: each build is a check, and `ticket:capture` needs both (A11-151). */
  chromium: () => ChromiumReport;
  /** Why the events tunnel the host asks for is not installed (HEY-340). Absent: doctor says nothing of it. A test injects one, so no host file is read. */
  eventTunnel?: () => Promise<EventTunnelReading | null>;
  /** Each plugin `tickets.plugins` names, as a session in `folder` gets it, and what is wrong with its contract (A11-140). A test injects one, so no install record, plugin file, version or `PATH` is read. */
  plugins: (input: { wanted: readonly string[]; folder: string; host: HostFacts }) => PluginProblems;
  /**
   * The atomaut plugins (A11-158): the registry's catalog, the loader (which imports only the bundled plugins the host enables), and what the project's `messaging` key says. A
   * test injects each, so no plugin module is imported and no `project.json` is read.
   */
  agentOrgPlugins: Readonly<{
    catalog: () => Catalog;
    load: (providers: Providers, catalog: Catalog, options: Readonly<{ deps: PluginDependencies; blocks?: readonly ProviderBlock[] }>) => Promise<LoadResult>;
    messaging: () => Promise<MessagingState>;
    /** The rows the enabled messaging plugin declares, for the files the project's `messaging` key resolves to (A11-162). THROWS the reader's or the loader's refusal. */
    messagingChecks: () => Promise<readonly Check[]>;
  }>;
  now: () => number;
  /** What a row's repair runs on this machine (A11-500). Absent, no row carries a repair but one that names an escalation item: a reader of the rows (the board, onboard's last report) is given none to run. */
  repairs?: RepairSeams;
  /**
   * The name (`owner/name`) the code host now knows a declared repository by (HEY-247): asked only for a declared repository that has no clone, so that a repository that has moved is not cloned again from its old name. Unreadable: the host
   * did not answer. `rateLimitedUntil`: a rate limit refused, and it says until when. `undefined`: the code host has no such operation (contract 4.9 or older). Absent, no one is asked and a missing clone is cloned as ever (a test).
   */
  currentRepositoryName?: (repository: string) => Promise<CurrentName | Unreadable | undefined>;
}>;

/** A pull request's reviewer that herdr refused to start for `count` starts in a row, with herdr's reason for the last (A11-241). */
export type RefusedStart = Readonly<{ url: string; head: string; count: number; reason: string }>;
