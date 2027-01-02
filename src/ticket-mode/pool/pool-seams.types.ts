/**
 * The pool's injected dependencies: the seams a host passes to `newPoolContext`, the machine's own and a test's, with the value types they name.
 */

import type { ServeCheck } from "../../install/service.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Publisher } from "../../plugins/contracts/publisher.types.ts";
import type { Reviewer } from "../../plugins/contracts/reviewer.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { AutoUpdateSeams } from "../auto-update-watch/reads.types.ts";
import type { BoardLoadView } from "../board-load/board-load.types.ts";
import type { DoctorRun } from "../board-routes/doctor-route.types.ts";
import type { ClaudeLoginReads } from "../claude-account/claude-login.types.ts";
import type { CompetitionSeams } from "../competition/board/board.types.ts";
import type { Answerer } from "../decisions/auto-answer.types.ts";
import type { FleetBoxReads } from "../fleet-boxes/sweep.types.ts";
import type { FleetTrial } from "../fleet-trial-waits/index.types.ts";
import type { LookTiming } from "../herdr-events/looks.types.ts";
import type { HerdrEvents } from "../herdr-events/subscription.types.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import type { HealthFigures } from "../instance-health/health-figures.types.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
import type { CallLedger } from "../outside-calls/call-outcomes.types.ts";
import type { PaperworkReader } from "../paperwork/command-read.types.ts";
import type { RestartReads } from "../pool-resume/restart-reading.types.ts";
import type { DrainStore } from "../pool-start/pool-drain.types.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import type { RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { HeadlessAsk } from "../readiness/headless-claude.types.ts";
import type { OriginRun } from "../reviewer-port/reviewer-port.types.ts";
import type { PaneClaudeStart } from "../run-environment/claude-process-start.types.ts";
import type { HostAlertReads } from "../run-environment/host-alerts.types.ts";
import type { LegacyTemporary } from "../run-environment/legacy-temporary.types.ts";
import type { PaneEnvironment } from "../run-environment/run-environment.types.ts";
import type { ProcessSeams } from "../run-scope/end-left-processes.types.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import type { ScopeFiguresReads } from "../scope-figures/write.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { UnitsDownSeams } from "../units-down/own-host.types.ts";
import type { WaitSeams } from "../wait-on/wait-read.types.ts";
import type { HookCommand } from "../worker-files/worker-files.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { Herdr, HerdrAsync, HerdrService } from "./pool-herdr.types.ts";
import type { PreflightExec } from "./preflight.types.ts";

/** What {@link PoolDependencies.queueWritten} answers (A11-420): how many tickets it queued, or the sentence its refusal gave. */
export type QueuedWritten = Readonly<{ queued: number } | { refused: string }>;

/** Where a planning run's plan attach stands after a failure worth trying again: the tries that failed, and the time (the pool's clock) the next may start. */
export type AttachRetry = Readonly<{ failures: number; nextAt: number }>;

/** The pool's injected dependencies: the seams a host passes to `newPoolContext`, with the value types they name. */
export type PoolDependencies = Readonly<{
  settings: TicketSettings;
  source: TicketSource;
  /** The code host: the enabled code host plugin's, which every read of a pull request goes through (A11-160). */
  codeHost: CodeHost;
  hook: HookCommand;
  /** Reads what a pull request's paperwork is missing before its reviewer starts (HEY-375). Absent, nothing is held back: only the live board is given one. */
  paperwork?: PaperworkReader;
  herdr?: Herdr;
  /** `agent start`; when absent it is `herdr` itself if that was given, so a test that injects one injects both. */
  herdrAsync?: HerdrAsync;
  /** herdr's events, which hint the pool to look at its runs (HEY-281). Absent, the session's socket is subscribed to, unless the pool was given a herdr of its own: then none is. */
  herdrEvents?: HerdrEvents;
  /** When a look those events cause starts; the board's own timing when absent. A test gives a short one where no wait is what it tests. */
  lookTiming?: LookTiming;
  /** The host file the worker's `ticket:worktree` reads; `$ATOMAUT_HOST` when absent. */
  hostFile?: string;
  /** Whether the run's host file can be read, asked before each start (HEY-258); the instance passes the machine's. Absent: no check, as in the tests whose host file does not exist. */
  hostFileReadable?: (path: string) => boolean;
  now?: () => number;
  /** The 1-minute load average and the cores it is compared with. */
  load?: () => Readonly<{ load: number; cores: number }>;
  /** Where Claude Code keeps each project's transcripts. */
  transcriptsRoot?: string;
  /** Where Codex keeps the reviewer's session rollouts (A11-430); `$CODEX_HOME/sessions`, else `~/.codex/sessions`, when absent. */
  codexSessionsRoot?: string;
  /** Claude Code's plugin install record, read to check each worker's plugins are installed where its session will find them. */
  pluginRecord?: string;
  /** The release the tool runs, which a plugin's contract is checked against. Absent: the tool's own, which asks `git` in its checkout. */
  agentOrgVersion?: () => string | null;
  /** Start the session's headless herdr server; called only when its listing does not answer, and the machine has no herdr service (a hand-run `ticket:serve`). */
  startServer?: (session: string) => void;
  /**
   * This machine's herdr service (A11-169): when it is registered, a listing that does not answer starts the unit, and the instance never spawns the server itself. Absent: the real service manager is asked,
   * lazily, the first time a server has to be started.
   */
  herdrService?: HerdrService;
  /** Wait between looks at a just-started server or agent. */
  wait?: (ms: number) => Promise<void>;
  /** `git` in a clone or worktree, for the heads of stacked blockers' branches and the rebase of a stacked run (A11-116). No default: a caller that named none would run the real git unseen. */
  git: Git;
  /** `git remote get-url origin` in a clone, for the sweeps that ask which repository each clone is of. No default, as `git` has none. */
  originRun: OriginRun;
  /** The fleet client's `status --json` (HEY-209), which the board lists boxes from. No default: it is a program. */
  fleetStatus: FleetBoxReads["fleetStatus"];
  /** The fleet client's `trial ...` (HEY-558), which registers who waits for a box and records who was told. No default: it is a program. */
  fleetTrial: FleetTrial;
  /**
   * The enabled publisher plugin (A11-161): what the publish run is told, which connectors it may call, what it runs on and how its outcome reads. Absent when the machine has none, which is
   * "none": the board starts no publish run.
   */
  publisher?: Publisher;
  /**
   * The enabled reviewer plugin, loaded (`load()` has run), which starts a reviewer for each ready head (A11-161). Absent when the machine has none, which is "none": no reviewer starts. It is
   * also ignored on a machine whose `drafts` is on, and one whose reviewer refuses to start here (`refusal()`).
   */
  reviewer?: Reviewer;
  /**
   * The head each seat's reviewer was started for, by seat label, which the reviewer plugin was given when it was built (`deps.reviewing`): the pool fills it from its memory file and the
   * reviewer keeps it. Absent: the pool's own, which no reviewer shares.
   */
  reviewerHeads?: Map<string, string>;
  /** When each other instance was last seen under the review claim's context, by instance name, which the reviewer plugin was given the same way as `reviewerHeads` (A11-172). Absent: the pool's own. */
  reviewerSeen?: Map<string, number>;
  /** Runs one `tickets.preflight` command; a shell by default. A test injects one so no process runs. */
  preflight?: PreflightExec;
  /** Asks the answerer's model (A11-438, `auto-answer.ts`): the `claude` command by default. A test injects one so no model is asked. */
  answerer?: Answerer;
  /** Asks the model that judges a plan's narrowed lines (HEY-452, `narrowing-check.ts`): the `claude` command by default. A test injects one so no model is asked. */
  narrowingJudge?: HeadlessAsk;
  /** What a competition of two builds is run with (HEY-641); the instance passes the machine's. Absent, as in every test that names none: no run competes. */
  competition?: CompetitionSeams;
  /** Where a draining update's record is read and written (A11-169): the agent-org home's `update-drain.json` by default. */
  drain?: DrainStore;
  /** Starts the auto-update service now, once a drain's runs have been stopped (A11-169). */
  startUpdate?: () => void;
  /** How the board reads a fleet job a worker declared it waits on (A11-245): `tickets.fleetCommand` followed by `job status <id> --json` for a job and `lease list --json` for a lease (a bare `fleet` by default), and how long the tracker may take to answer. A test injects both, and may give the pause before a dropped read is tried again. */
  waitSeams?: Partial<Pick<WaitSeams, "fleetJobStatus" | "fleetLeases" | "readTimeoutMs">> & { fleetRetryPause?: (ms: number) => Promise<void> };
  /** What the board reads a restart from (A11-279): this boot's id and when herdr's service last started. Absent: the kernel's and the service manager's, which are only read. */
  restartReads?: RestartReads;
  /** The environment of the Claude process in a pane (A11-279): `herdr pane process-info` and `/proc/<pid>/environ` by default, which only read. A test gives the panes' recorded environments. */
  paneEnv?: PaneEnvironment;
  /** When the Claude process in a pane started (HEY-182): `herdr pane process-info` and `/proc` by default, which only read. Background work launched before it is not live. A test gives the panes' start times, or none. */
  paneClaudeStart?: PaneClaudeStart;
  /** Checks, and puts back, the board's and the terminal's serves on the exposure (A11-279); the instance passes the machine's, which answers null when the board's stop cut it (HEY-410), and the last checks then stand. Absent: the pool checks nothing, as in every test. */
  serveCheck?: () => Promise<readonly ServeCheck[] | null>;
  /** Reads the host for the board's alerts (A11-279, `host-alerts.ts`): `/tmp`'s entries, this boot's kernel log, the hang settings. The instance passes the machine's. Absent: only the exposure's alerts are raised, as in every test. */
  hostAlertReads?: HostAlertReads;
  /** Reads the host's Claude login (HEY-120, `claude-login.ts`): `claude auth status --json`, and a one-turn probe. The instance passes the machine's. Absent: no login is read, as in every test that does not give one. */
  claudeLoginReads?: ClaudeLoginReads;
  /** The host's doctor, whose rows the board writes to its journal once a day (HEY-653, `doctor-rows/write.ts`). The instance passes the one `/api/doctor` shares. Absent: no row is written, as in every test that does not give one. */
  doctorRows?: DoctorRun;
  /** What the board writes its run scopes' CPU figures from, every 5 minutes (HEY-717, `scope-figures/write.ts`). The instance passes the machine's. Absent: no figure is written, as in every test that does not give them. */
  scopeFigures?: ScopeFiguresReads;
  /** The longest any one read of the host is waited for (A11-279, `host-alerts.ts`); five seconds when absent. A test gives a short one. */
  hostReadMs?: number;
  /** The directory each run's private `TMPDIR` is made under (A11-279, `run-isolation.ts`); the instance passes `privateBase()`. Absent: runs get no `TMPDIR` and nothing is swept, as in every test that does not give one. */
  privateTmpBase?: string;
  /** The memory folders' place (HEY-487, `memory-folder/`); the instance passes the machine's. Absent: no run gets one. */
  memory?: MemoryFolderPlace;
  /** The shared temporary directory whose legacy entries the sweep clears (A11-303, `legacy-temporary.ts`); the instance passes `/tmp`. Absent: nothing in it is touched, as in every test that does not give one. */
  legacyTmp?: LegacyTemporary;
  /** The longest the files of a conflict are given to be listed before its round starts without them (A11-286); a minute when absent. A test gives a short one. */
  listingMs?: number;
  /** The rolling health figures `/api/health` serves, as the board thread works them out now (A11-366): the reliability watches read their tickets' figures here. Absent: no figure is read, and no watch breaches. */
  healthFigures?: () => HealthFigures | null;
  /** The model and effort a run is queued on when the person has not chosen (A11-366): the saved choice, which the board's own queueing of a reopened ticket uses. Absent: the board queues no reopened ticket. */
  runChoice?: () => RunChoice;
  /** The longest one read of the tracker, a remote or a plan, or the host's preflight, is waited for (A11-359, A11-364); `READ_TIMEOUT_MS` (20 s) when absent. A test gives a short one. */
  readMs?: number;
  /**
   * Queues the tickets a new-ticket run filed, on the choice its request was stamped with (A11-420): the server's own `refuseTaken` and `queueTickets`, as `POST /api/queue` runs them.
   * Answers how many were queued, or the sentence a refusal gave; it may throw. `isStillWanted` is asked just before the add, after the tracker's reads: when it answers false (the run was
   * stopped meanwhile), nothing is queued. Absent: a run that asked for its tickets to be queued queues none, and says so.
   */
  queueWritten?: (keys: readonly string[], after: QueueAfter, isStillWanted: () => boolean) => Promise<QueuedWritten>;
  /** The ledger of the board's calls to Linear and GitHub, which a crashed run's recovery reads to tell the network is back (A11-399): this thread's `callOutcomes` when absent. A test gives its own. */
  calls?: CallLedger;
  /**
   * Makes sure Claude Code's config trusts a run's folders before it starts (A11-468, A11-511, `claude-trust.ts`), so `--add-dir` raises no trust dialog nobody answers. It throws when they
   * are not trusted, and the run is then not started. Absent: the real config Claude Code reads, with the board's two trust roots, except in a test run, where nothing is written or checked.
   */
  trustDirs?: (directories: readonly string[]) => void;
  /** Puts each run in a scope of its own (HEY-141, `run-scope/`); the instance passes the machine's. Absent: no run is scoped, as in every test that does not give one. */
  runScopes?: ScopeSeams;
  /** The machine's own processes, read and signalled to end what a finished run left (HEY-246, `run-scope/end-left-processes.ts`). Absent, as in every test that names none: none is looked at. */
  strayProcesses?: ProcessSeams;
  /** The host as the jobserver last looked at it (HEY-143), which each start is admitted on. Without it, as in every test that names none, nothing waits to fit; the instance gives the jobserver's. */
  hostView?: () => HostView;
  /** The commands that wait for a lease (HEY-496), sent with the board's figures; the instance gives the jobserver's. */
  budgetWaits?: () => readonly WaitingAsk[];
  /** The folder of the host's suite slots, whose figures and idle ends the board reports (HEY-506); absent, none are. */
  suiteSlotDirectory?: string;
  /** The board's own load (HEY-274), which the `board-load` item is judged from; the instance gives its own. Absent, as in every test that names none: nothing is judged. */
  boardLoad?: () => BoardLoadView;
  /** Reads how the auto-update stands, and starts it where a rename was cut short (HEY-280, `auto-update-watch/`); the instance passes the machine's. Absent, as in every test that names none: it is not watched. */
  autoUpdate?: AutoUpdateSeams;
  /** Reads the host's failed units for their items (HEY-330, `units-down/`); the instance passes the machine's. Absent, as in every test that names none: none is listed. */
  unitsDown?: UnitsDownSeams;
}>;
