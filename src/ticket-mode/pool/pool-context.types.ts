import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { MergeFlow } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { Publisher } from "../../plugins/contracts/publisher.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { IdleReason } from "../background-work/idle-reason.ts";
import type { PullRead } from "../board-view/pull-reviews/pull-review-state.types.ts";
import type { ClaudeLoginState } from "../claude-account/claude-login-hold.types.ts";
import type { Looks } from "../herdr-events/looks.ts";
import type { FitState } from "../host-pressure/pool-fit.types.ts";
import type { FillLog } from "../instance-health/fill-log.ts";
import type { FixReads } from "../main-red/fix-owners.types.ts";
import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
import type { SweepGate } from "../operator/sweep-gate.ts";
import type { CallLedger } from "../outside-calls/call-outcomes.types.ts";
import type { WriteRetry } from "../outside-calls/result-write-retry.types.ts";
import type { BaseMerge } from "../pool-settle/pool-outcome.types.ts";
import type { StartReadsState } from "../pool-start/pool-start-reads.types.ts";
import type { FlakeLog } from "../pull-reading/flakes.types.ts";
import type { Queue, ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import type { MissingReviewer } from "../reviewer-missing/missing.ts";
import type { ReviewerState } from "../reviewer-port/concern-states.types.ts";
import type { ReviewerMemory } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewerRef } from "../reviewer-port/reviewer-port.ts";
import type { PaneClaudeStart } from "../run-environment/claude-process-start.types.ts";
import type { HostAlertState } from "../run-environment/host-alerts.types.ts";
import type { LegacySweepState } from "../run-environment/legacy-temporary.types.ts";
import type { PaneEnvironment } from "../run-environment/run-environment.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { StackMergeAsk } from "../stacked-pulls/stack-merge.types.ts";
import type { RestackDone } from "../stacked-pulls/stack-restack.types.ts";
import type { PidTerminals, Terminals } from "../terminals/index.types.ts";
import type { FleetReads } from "../wait-on/fleet-reads.types.ts";
import type { WaitPolls } from "../wait-on/wait-watch.types.ts";
import type { HookCommand } from "../worker-files/worker-files.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { FirstPass } from "./first-pass.ts";
import type { OwnLogin } from "./own-login.ts";
import type { WorkspaceCloses } from "./pool-close.types.ts";
import type { ExposureState } from "./pool-exposure.types.ts";
import type { Herdr, HerdrAsync } from "./pool-herdr.types.ts";
import type { AttachRetry, PoolDependencies } from "./pool-seams.types.ts";
import type { Miss } from "./pool-state.types.ts";
import type { createGate } from "./preflight.ts";
/** A run the board will start again where it is, because its pane lacks the environment the board set at start (A11-279): by ticket key, with the resume note its card will carry. */
export type Reseat = Readonly<{ key: string; note: ResumeNote }>;

/** The pool holds the queue through these two, so the server stays its one writer. */
export type QueueStore = Readonly<{ get: () => Queue; set: (queue: Queue) => void;
  /** Saves again a change whose save failed, and throws when it fails again (HEY-274). Absent on a store that saves nothing. */
  retry?: () => void }>;

/** What the pool's parts share: its store, deps and seams, and the state it keeps between passes. Built once by {@link newPoolContext}. */
export type PoolContext = Readonly<{
  store: QueueStore;
  settings: TicketSettings;
  source: TicketSource;
  codeHost: CodeHost;
  hook: HookCommand;
  deps: PoolDependencies;
  herdr: Herdr;
  herdrAsync: HerdrAsync;
  /** The async herdr calls whose refusal is read or said (a start's pane and listings, a workspace close): herdr's own reason on the error (A11-282). */
  herdrCall: HerdrAsync;
  /** The listing that says whether the session's server is up (`ensureSession`): asked directly, outside the board's client and its breaker (A11-436). */
  herdrProbe: HerdrAsync;
  /** The quick looks herdr's events cause, and what they remember (HEY-281). */
  looks: Looks;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  /** The board's calls to Linear and GitHub, as they went (A11-399). */
  calls: CallLedger;
  /** The `tickets.preflight` commands, asked before a run starts: a failure holds every start, and says why. */
  gate: ReturnType<typeof createGate>;
  transcripts: string;
  /** Where Codex keeps the reviewer's session rollouts, read for a review's tokens (A11-430). */
  codexSessions: string;
  git: Git;
  /** The accounts whose feedback a worker does not answer besides its own: the reviewer's, so its verdict never moves `feedbackAt`. None on a machine with no reviewer. */
  feedbackIgnores: readonly string[];
  hostFile: string | undefined;
  stallMs: number;
  session: { session: string };
  misses: Map<string, Miss>;
  answered: Map<string, number>;
  startedHere: Set<string>;
  attaching: Set<string>;
  /** The repositories of the organisation being cloned now, by `owner/name` (A11-355), so a plan and a worker that name one together wait on the same clone. */
  cloning: Map<string, Promise<string>>;
  /** Whether a sweep that clones the organisation's missing repositories is under way: sweeps never overlap (A11-355). */
  cloneSweep: SweepGate;
  /** The planning runs whose plan attach failed in a way worth trying again (A11-216), by herdr name: how many tries failed and the time the next one may start. Kept in memory: a restart tries again from the first. */
  attachRetries: Map<string, AttachRetry>;
  /** The runs whose result write to the tracker failed in a way worth trying again (A11-304), by herdr name: how many tries failed, when the first did, and the time the next may start. Kept in memory: a restart tries again from the first. */
  writeRetries: Map<string, WriteRetry>;
  /** The live runs whose ticket's change is being sent to their worker now, by ticket key, so a second refresh does not send it twice (A11-167). */
  telling: Set<string>;
  /** The tickets whose answer is being written into their description now, so two answers do not read the same text and lose one (A11-250). */
  answering: Set<string>;
  /** The runs whose worktree atomaut is rebasing onto a stacked branch now: no run of theirs starts until it is done (A11-116). */
  rebasing: Set<string>;
  pendingMoves: Map<string, Promise<void>>;
  removing: Set<string>;
  batches: boolean;
  reviewerOn: boolean;
  reviewerFile: string;
  reviewerMemory: ReviewerMemory;
  /** The seats' heads as the pool last read them from, or wrote them to, the reviewer memory file (HEY-341): one the file says otherwise, another process wrote. */
  reviewerFileHeads: Map<string, string>;
  reviewer: ReviewerPort | undefined;
  /** The reviewer plugin was asked about and is off, or on (A11-161): what the board says of reviews. */
  reviewerState: ReviewerState;
  /** Why a machine that starts reviewers has none, or null (HEY-66). */
  reviewerMissing: MissingReviewer | null;
  /** The open pull requests listed while the reviewer is off and reviews are required: each reads "waiting on the reviewer (off)", with no read of its review (A11-161). */
  offPulls: Set<string>;
  /** The enabled publisher plugin, or undefined when there is none (A11-161). */
  publisher: Publisher | undefined;
  reviewerStarted: Set<string>;
  reviewerResumed: ReviewerMemory["resumed"];
  reviewerReposts: ReviewerMemory["reposts"];
  /** The `url@head` keys a reply to a block earned a re-review of, once each (A11-156). */
  reviewerRereviewed: ReviewerMemory["rereviewed"];
  closing: Map<string, ReviewerRef>;
  /** What the pool last read of each open pull request's review, by its url (A11-119): what the board shows, and the sweep's own memory of a verdict not posted. */
  pullReads: Map<string, PullRead>;
  /** The `url@head` keys whose refusal to start a reviewer was said, so a sweep says each once (A11-119). */
  refusedHeads: Set<string>;
  /** The `url@head` keys whose reviewer stopped on a dialog it cannot answer and was replaced by a fresh one, once each (A11-496). Kept in memory: a restart of the board may replace one more. */
  reviewerDialogRestarts: Set<string>;
  /** When a look first read the checks of each `url@head` settled green with no review on it, until its reviewer starts: the green the gap to the reviewer's start is counted from (A11-306). */
  greenSeen: Map<string, number>;
  /** The `url@head` keys the pool forgot or un-recorded: a memory file that still holds one does not put it back (A11-119). */
  reviewerDropped: Set<string>;
  claudeSessions: Map<string, string>;
  finishing: Set<string>;
  /** The tick's pass: whether one is under way, and whether another was asked for while it was. */
  tickState: { busy: boolean; again: boolean };
  /** What the pool remembers of its `fill()` passes, for `/api/health` and the watchdog (A11-363). */
  fillState: FillLog;
  /** The head the board last asked the arm bot to stack-merge each pull request at, and when, by its url (A11-238). Kept in memory: a restart may ask once more, which is harmless, since the arm bot answers a pull request already queued with a done. */
  stackMergeAsked: Map<string, StackMergeAsk>;
  /** The member that merged below each pull request the board brought up to date with the default branch because of it, by the pull request's url (A11-248). Kept in memory and read back off the pull request's note after a restart, which at worst restacks once more: GitHub answers a branch that has its base with up-to-date. */
  restacked: Map<string, RestackDone>;
  /** The runs whose stack the restack could not look at, said once each in the log (A11-248): the blocker is not on the queue, or has no pull request in the stack's repository. */
  restackSaid: Set<string>;
  /** What the board did about each pull request's base at the head it was read at, by the pull request's address (A11-286): one try for each head. Kept in memory: a restart asks the host once more, which answers a branch that has its base with up-to-date. */
  baseMerges: Map<string, BaseMerge>;
  /** What the board last read of each repository's merge flow, by `owner/name` (A11-291), with when: kept for `MERGE_FLOW_TTL_MS` (`pool-watch/`), so a pull request that needs the reason is not a call to the host on every watch. Kept in memory: a restart asks once more. */
  mergeFlows: Map<string, Readonly<{ at: number; flow: MergeFlow | null }>>;
  /** The pull requests a read found merged or closed (A11-286), so a pull request the board opened and no entry holds any more is read once for a process and not again. */
  settledPulls: Set<string>;
  /** The longest the files of a conflict are given to be listed (A11-286). */
  listingMs: number;
  /** The longest one read of the tracker, a remote or a plan, or the host's preflight, is waited for (A11-359, A11-364). */
  readMs: number;
  /** The reason `fill` last said it started nothing (A11-359), so the same one is said once and not on every pass. Kept in memory: a restart says it again. */
  idleSaid: IdleReason;
  /** Whether a sweep of the kept pull requests is under way, and the one last started (A11-286): sweeps never overlap. */
  keptSweep: SweepGate;
  /** The account the workers act as on GitHub, read once: feedback it wrote is the worker's own, never a reason for another round. */
  ownLogin: OwnLogin;
  /** The flake log (A11-300): the checks that passed when the board reran them, recorded in the board's state, and the tests that flake often enough to need a fix. */
  flakes: FlakeLog;
  /** The `url@head` keys of a round whose worker's reply was read for "not my change's" (A11-300), so a watch reads each round's replies once. Kept in memory: a restart reads them once more, which reruns nothing the record has already rerun. */
  repliesRead: Set<string>;
  /** What the board last read of each run's declared wait, by herdr name (A11-245). Kept in memory: a restart reads afresh, and the note's own `woke` says the worker was already told. */
  waitPolls: WaitPolls;
  /** The fleet reads of every run's declared wait, behind one limit (HEY-401). */
  fleetReads: FleetReads;
  /** When the pull requests an idle run waits on or opened were last read, by herdr name (A11-358). Kept in memory: a restart reads them at once, and the note's `fed` says what the worker was told. */
  pullReadAt: Map<string, number>;
  /** When the code host was last asked which pull requests name a ticket's key, for a finished run that holds none (HEY-108), by key. Kept in memory: a restart asks at once, and asking again changes nothing already adopted. */
  namingReads: Map<string, number>;
  /** The problems with a run's record of the pull requests it opened that the log has said, as `KEY: problem` (A11-358): each is said once while it lasts. In memory, so a restart says it again. */
  recordSaid: Set<string>;
  /** What the log has said of a pane's run scope, as `PANE LEVEL` (HEY-141): a pane is tried again every minute, and said once for each level. */
  capSaid: Set<string>;
  /** What the pool keeps of admission by fit (HEY-143). */
  fit: FitState;
  /** The runs whose waited-on pull requests are being read now (A11-358): a read the host has not answered is not started again. */
  waitReading: Set<string>;
  /** Whether this instance's first watch pass has read the restart record (A11-279): that first pass is itself a restart, and only it. */
  restart: FirstPass;
  /** The panes that lack the run's environment and are to be started again, by herdr name (A11-279). Filled by the watch, emptied by `reseatRuns` in the same pass. */
  reseating: Map<string, Reseat>;
  /** The keys of the environment a restored pane lacked, by herdr name, for a run that was working when it was read: it is started again when its agent first sits at a prompt (A11-279). Kept in memory: an instance that starts reads every run afresh. */
  envLost: Map<string, readonly string[]>;
  /** The environment of the Claude process in a pane (A11-279). */
  paneEnv: PaneEnvironment;
  /** When the Claude process in a pane started (HEY-182). */
  paneClaudeStart: PaneClaudeStart;
  /** What the pool last read of the exposure's serves (A11-279). */
  exposure: ExposureState;
  /** What is wrong with the host, as the board shows it (A11-279). */
  hostAlerts: HostAlertState;
  /** What the pool last read of the host's Claude login (HEY-120). */
  claudeLogin: ClaudeLoginState;
  /** The directory each run's private `TMPDIR` is made under, or undefined when runs get none (A11-279). */
  runTmpBase: string | undefined;
  /** Where the runs' memory folders are and the preload that fills them (HEY-487); absent where `/dev/shm` cannot be used. */
  memory: MemoryFolderPlace | undefined;
  /** How far the sweep of the shared `/tmp` has got, and the trees it left half removed (A11-303). */
  legacySweep: LegacySweepState;
  /** The background reads of the queued runs' blockers, heads and plans, which a start is decided on (A11-364). */
  startReads: StartReadsState;
  /** The `herdr workspace close` calls that are out, which a start waits for (A11-282). */
  workspaceCloses: WorkspaceCloses;
  /** The runs' terminals when a pool brings its own (HEY-697). Absent, `terminalsOf` makes herdr's over this context's herdr calls; `newPoolContext` must not fill it, or a replaced call would not be asked. */
  terminals?: Terminals;
  /** Asks for a pass now (A11-364): `createPool` sets it to its tick, and work that queues a run after the pass decided calls it (a plan attached, a run moved to the repository its worker named). Nothing until then, as in a context no pool made. */
  wake: { run: () => void };
  /** Told when a run ends with pull requests the board has read as merged (HEY-530). */
  mergedEnd: { run: (key: string, urls: readonly string[]) => void };
  /** The tracker's refresh as the board asks for it, one at a time. */
  trackerRefresh: { run: () => Promise<void> };
  /**
   * Reads the board's fix tickets for checks red on main (A11-428): which fix owns a held check, and whether it merged. Undefined when the machine's `tickets.fixRedMain` is off, and in a context no pool made: a held pull
   * request then names only the owner its `Blocked-by:` line or the check's refusal names, as before A11-428.
   */
  fixes?: () => FixReads;
  /** Makes sure Claude Code's config trusts a run's folders before it starts, or throws (A11-468, A11-511): `deps.trustDirs`, else the real config's check, which does nothing in a test run. */
  trustDirs: (directories: readonly string[]) => void;
}>;

/** The time, in ms, the board reads from its clock. */
export type Clock = () => number;

/** What the board's own reads of a pane are made from. */
export type BoardSeams = Readonly<{ settings: TicketSettings; terminals: PidTerminals }>;

/** The pool's context once it is built. */
export type BuiltContext = () => PoolContext;
