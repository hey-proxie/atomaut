// @ts-check

import { createGate, shellPreflight } from "./preflight.ts";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type HookCommand } from "../worker-files/worker-files.ts";
import { type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { type TicketSettings, HOST_FILE_ENV, plansInBatches } from "../settings/settings.ts";
import { type TicketSource } from "../ticket-source/source.ts";
import type { CodeHost, MergeFlow } from "../../plugins/contracts/code-host.ts";
import { OwnLogin } from "./own-login.ts";
import { SweepGate } from "../operator/sweep-gate.ts";
import { type ReviewerState, reviewerStateOf, startsReviewers } from "../reviewer-port/concern-states.ts";
import type { Publisher } from "../../plugins/contracts/publisher.ts";
import { defaultHerdr, defaultHerdrAsync, defaultHerdrCall, defaultHerdrProbe, defaultWait, type Herdr, type HerdrAsync } from "./pool-herdr.ts";
import { log, type Miss } from "./pool-state.ts";
import { type Looks, looksOf } from "../herdr-events/looks.ts";
import { type FitState, newFitState } from "../host-pressure/pool-fit.ts";
import { newHostAlertState, type HostAlertState } from "../run-environment/host-alerts.ts";
import { newClaudeLoginState, type ClaudeLoginState } from "../claude-account/claude-login-hold.ts";
import { newLegacySweepState, type LegacySweepState } from "../run-environment/legacy-tmp.ts";
import { type Git } from "../worktree-ready/worktree.ts";
import { codexSessionsDir } from "../outcomes/reviewer-tokens.ts";
import { noReviewerMemory, reviewerMemoryPath, readReviewerMemory, type ReviewerMemory, type ReviewerPort, type ReviewerRef, reviewerLogin } from "../reviewer-port/reviewer-port.ts";
import { moveReviewerFile, moveReviewerMemory } from "../repo-moves/rewrite.ts";
import { attempt } from "../../lib/attempt.ts";
import { type PullRead } from "../board-view/pull-review-state.ts";
import { type StackMergeAsk } from "../stacked-pulls/stack-merge.ts";
import { type RestackDone } from "../stacked-pulls/stack-restack.ts";
import type { WaitPolls } from "../wait-on/wait-watch.ts";
import { type FleetReads, sharedFleetReads } from "../wait-on/fleet-reads.ts";
import { fleetJobStatusVia, fleetLeasesVia } from "../wait-on/wait-read.ts";
import type { WorkspaceCloses } from "./pool-close.ts";
import { livePaneClaudeStart, type PaneClaudeStart } from "../run-environment/claude-process-start.ts";
import { livePaneEnv, type PaneEnv } from "../run-environment/run-env.ts";
import type { ExposureState } from "./pool-exposure.ts";
import type { ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import type { BaseMerge } from "../pool-settle/pool-outcome.ts";
import type { WriteRetry } from "../outside-calls/result-write-retry.ts";
import { FillLog } from "../instance-health/fill-log.ts";
import { FirstPass } from "./first-pass.ts";
import { IdleReason } from "../background-work/idle-reason.ts";
import { type FlakeLog, flakesPath, flakesViewOf, recordFlakes } from "../pull-reading/flakes.ts";
import type { StartReadsState } from "../pool-start/pool-start-reads.ts";
import { READ_TIMEOUT_MS } from "../queue/start-reads.ts";
import { callOutcomes, type CallLedger } from "../outside-calls/call-outcomes.ts";
import { DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import { fixReadsOf, type FixReads } from "../main-red/fix-owners.ts";
import { defaultTrustDirs, trustRoots } from "../run-environment/claude-trust.ts";
import type { AttachRetry, PoolDeps } from "./pool-seams.ts";

export type { AttachRetry, PoolDeps, QueuedWritten } from "./pool-seams.ts";

/** A run the board will start again where it is, because its pane lacks the environment the board set at start (A11-279): by ticket key, with the resume note its card will carry. */
export type Reseat = Readonly<{ key: string; note: ResumeNote }>;

/** The pool holds the queue through these two, so the server stays its one writer. */
export type QueueStore = Readonly<{ get: () => Queue; set: (queue: Queue) => void;
  /** Saves again a change whose save failed, and throws when it fails again (HEY-274). Absent on a store that saves nothing. */
  retry?: () => void }>;

export { startsReviewers };

/** What the pool's parts share: its store, deps and seams, and the state it keeps between passes. Built once by {@link newPoolContext}. */
export type PoolContext = Readonly<{
  store: QueueStore;
  settings: TicketSettings;
  source: TicketSource;
  codeHost: CodeHost;
  hook: HookCommand;
  deps: PoolDeps;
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
  /** What the board last read of each repository's merge flow, by `owner/name` (A11-291), with when: kept for `MERGE_FLOW_TTL_MS` (`pool-watch.ts`), so a pull request that needs the reason is not a call to the host on every watch. Kept in memory: a restart asks once more. */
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
  /** The panes the log has said something was wrong with the run's scope of (HEY-141): a pane is tried again every minute, and said once. */
  capSaid: Set<string>;
  /** The panes being put in a scope now, by pane id (HEY-141): a second caller waits for the first. */
  capping: Map<string, Promise<void>>;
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
  paneEnv: PaneEnv;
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
  /** How far the sweep of the shared `/tmp` has got, and the trees it left half removed (A11-303). */
  legacySweep: LegacySweepState;
  /** The background reads of the queued runs' blockers, heads and plans, which a start is decided on (A11-364). */
  startReads: StartReadsState;
  /** The `herdr workspace close` calls that are out, which a start waits for (A11-282). */
  workspaceCloses: WorkspaceCloses;
  /** Asks for a pass now (A11-364): `createPool` sets it to its tick, and work that queues a run after the pass decided calls it (a plan attached, a run moved to the repository its worker named). Nothing until then, as in a context no pool made. */
  wake: { run: () => void };
  /**
   * Reads the board's fix tickets for checks red on main (A11-428): which fix owns a held check, and whether it merged. Undefined when the machine's `tickets.fixRedMain` is off, and in a context no pool made: a held pull
   * request then names only the owner its `Blocked-by:` line or the check's refusal names, as before A11-428.
   */
  fixes?: () => FixReads;
  /** Makes sure Claude Code's config trusts a run's folders before it starts, or throws (A11-468, A11-511): `deps.trustDirs`, else the real config's check, which does nothing in a test run. */
  trustDirs: (dirs: readonly string[]) => void;
}>;

/**
 * Build a pool's context from its store and deps: the seams it is given, the state it keeps, and what it remembers of its reviewers.
 * A pool that starts up holds no run it started, so a worker it adopts is never sent a key, whatever its pane shows.
 * Drafts are worked on before anyone reviews them, so a machine with `drafts` on starts no reviewer.
 * The feedback a worker answers is read without the reviewer's own reviews, so the reviewer's verdict never moves `feedbackAt`.
 * Herdr's session id for a run changes when herdr restarts its session, so it is read as herdr last reported it.
 * @param store the queue the pool holds
 * @param deps the pool's injected dependencies
 */
export function newPoolContext(store: QueueStore, deps: PoolDeps): PoolContext {
  const seams = seamsOf(deps, store);
  const reviewers = reviewersOf(deps, store, seams.settings);
  return {
    looks: looksOf(deps, log),
    ...seams,
    ...reviewers,
    ...stateOf(deps, seams),
    ...hostStateOf(deps),
    ...boardStateOf(deps, store, seams),
  };
}

function seamsOf(deps: PoolDeps, store: QueueStore) {
  const { settings } = deps;
  const { hostFile, transcripts, codexSessions, git, trustDirs } = poolPathsOf(deps, settings);
  const { herdr, herdrAsync, herdrCall, herdrProbe } = herdrSeamsOf(deps);
  const now = deps.now ?? Date.now;
  const gate = createGate(settings.preflight, deps.preflight ?? shellPreflight, now);
  return {
    store, deps, settings, source: deps.source, codeHost: deps.codeHost, hook: deps.hook,
    hostFile, transcripts, codexSessions, git, trustDirs,
    herdr, herdrAsync, herdrCall, herdrProbe, wait: deps.wait ?? defaultWait, now, gate,
  };
}

function reviewersOf(deps: PoolDeps, store: QueueStore, settings: TicketSettings) {
  const { reviewerFile, reviewerMemory, reviewerFileHeads } = reviewerMemoryOf(deps, store);
  const { reviewer, reviewerState } = reviewerGateOf(deps);
  const { started: reviewerStarted, resumed: reviewerResumed, reposts: reviewerReposts, rereviewed: reviewerRereviewed } = reviewerMemory;
  const feedbackIgnores = settings.reviewer === null ? [] : [reviewerLogin()];
  return {
    feedbackIgnores, reviewerFile, reviewerMemory, reviewerFileHeads, reviewer, reviewerState,
    reviewerStarted, reviewerResumed, reviewerReposts, reviewerRereviewed,
  };
}

function stateOf(deps: PoolDeps, seams: ReturnType<typeof seamsOf>) {
  return {
    stallMs: seams.settings.stallMinutes * 60_000, session: { session: seams.settings.herdrSession }, batches: plansInBatches(seams.settings.planner), reviewerOn: startsReviewers(seams.settings),
    misses: new Map<string, Miss>(), answered: new Map<string, number>(), rebasing: new Set<string>(), startedHere: new Set<string>(), attaching: new Set<string>(), cloning: new Map<string, Promise<string>>(),
    cloneSweep: new SweepGate(), attachRetries: new Map<string, AttachRetry>(), writeRetries: new Map<string, WriteRetry>(), telling: new Set<string>(), answering: new Set<string>(), pendingMoves: new Map<string, Promise<void>>(), removing: new Set<string>(),
    offPulls: new Set<string>(), publisher: deps.publisher, closing: new Map<string, ReviewerRef>(), pullReads: new Map<string, PullRead>(), refusedHeads: new Set<string>(), greenSeen: new Map<string, number>(), reviewerDropped: new Set<string>(),
    reviewerDialogRestarts: new Set<string>(), claudeSessions: new Map<string, string>(), finishing: new Set<string>(), tickState: { busy: false, again: false }, fillState: new FillLog(), ownLogin: new OwnLogin(), flakes: flakeLog(seams.settings.stateDir, seams.now),
    repliesRead: new Set<string>(), baseMerges: new Map<string, BaseMerge>(), mergeFlows: new Map(), settledPulls: new Set<string>(), listingMs: deps.listingMs ?? 60_000, readMs: deps.readMs ?? READ_TIMEOUT_MS, idleSaid: new IdleReason(), keptSweep: new SweepGate(),
  };
}

function hostStateOf(deps: PoolDeps) {
  return {
    stackMergeAsked: new Map<string, StackMergeAsk>(), restacked: new Map<string, RestackDone>(), restackSaid: new Set<string>(), waitPolls: new Map(), pullReadAt: new Map<string, number>(), namingReads: new Map<string, number>(), recordSaid: new Set<string>(), capSaid: new Set<string>(), capping: new Map<string, Promise<void>>(),
    fit: newFitState(), waitReading: new Set<string>(), restart: new FirstPass(), reseating: new Map<string, Reseat>(), envLost: new Map<string, readonly string[]>(), exposure: { at: null, checks: [], said: new Map<string, string>() }, hostAlerts: newHostAlertState(), claudeLogin: newClaudeLoginState(),
    runTmpBase: deps.privateTmpBase === undefined ? undefined : resolve(deps.privateTmpBase), legacySweep: newLegacySweepState(), startReads: { pending: new Set<Promise<void>>(), reading: new Set<string>() }, workspaceCloses: new Set<Promise<void>>(), wake: { run: () => {} },
  };
}

function boardStateOf(deps: PoolDeps, store: QueueStore, seams: ReturnType<typeof seamsOf>) {
  const { settings, herdrCall } = seams;
  return {
    calls: deps.calls ?? callOutcomes,
    fleetReads: fleetReadsOf(deps, settings),
    paneEnv: deps.paneEnv ?? livePaneEnv(herdrCall, settings.herdrSession),
    paneClaudeStart: deps.paneClaudeStart ?? livePaneClaudeStart(herdrCall, settings.herdrSession),
    fixes: settings.fixRedMain === true ? fixReadsOf(join(settings.stateDir, "tickets", DEPENDENCY_TICKETS_FILE), store.get, log) : undefined,
  };
}

/**
 * The one set of fleet reads the board shares: the client `tickets.fleetCommand` names, or the reads a test gave, so those go through the limit too.
 * @param deps the pool's injected dependencies
 * @param settings the project's settings, which name the client
 */
function fleetReadsOf(deps: PoolDeps, settings: TicketSettings): FleetReads {
  const { fleetJobStatus = fleetJobStatusVia({ command: settings.fleetCommand }), fleetLeases = fleetLeasesVia({ command: settings.fleetCommand }), fleetRetryPause } = deps.waitSeams ?? {};
  return sharedFleetReads({ fleetJobStatus, fleetLeases }, fleetRetryPause);
}

/**
 * The pool's file and command paths: where the host file, the Claude transcripts, the Codex sessions, git and the
 * trusted directories come from. Each is the caller's when it names one, and the machine's default otherwise. git has none: the caller always names it.
 * @param deps the pool's injected dependencies
 * @param settings the project's settings, which name the trusted-directory roots
 * @returns the host file, the transcripts and Codex roots, git, and the trusted directories
 */
function poolPathsOf(deps: PoolDeps, settings: TicketSettings) {
  const hostFile = deps.hostFile ?? (process.env[HOST_FILE_ENV] || undefined);
  const transcripts = deps.transcriptsRoot ?? join(homedir(), ".claude", "projects");
  const codexSessions = deps.codexSessionsRoot ?? codexSessionsDir();
  const { git } = deps;
  const trustDirs = deps.trustDirs ?? defaultTrustDirs(process.env, trustRoots(settings));
  return { hostFile, transcripts, codexSessions, git, trustDirs };
}

/**
 * The herdr seams: the synchronous caller, the async caller and the probe. When the caller injects `herdr`, the two
 * async seams wrap it; each falls to its own default otherwise, and `herdr` itself is the caller's or the default.
 * @param deps the pool's injected dependencies
 * @returns the herdr caller and the async and probe seams
 */
function herdrSeamsOf(deps: PoolDeps) {
  const herdr = deps.herdr ?? defaultHerdr;
  const injected = deps.herdr;
  const herdrAsync: HerdrAsync = deps.herdrAsync ?? (injected ? async (args, timeoutMs) => injected(args, timeoutMs) : defaultHerdrAsync);
  const herdrCall: HerdrAsync = deps.herdrAsync ?? (injected ? async (args, timeoutMs) => injected(args, timeoutMs) : defaultHerdrCall);
  const herdrProbe: HerdrAsync = deps.herdrAsync ?? (injected ? async (args, timeoutMs) => injected(args, timeoutMs) : defaultHerdrProbe);
  return { herdr, herdrAsync, herdrCall, herdrProbe };
}

/**
 * The reviewer's memory: read once at activation, moved under the repository names the queue records (HEY-152), and
 * filled from the plugin's own heads and instances when it hands them over (A11-172). An unreadable file is said, and
 * a moved one rewritten, so the reviewers a restart reads are the live ones.
 * The reviewer keeps the heads it was given at activation, and the pool fills them from its memory file, so a restart reads a reviewer as live.
 * The pool writes the instances the reviewer saw, so a restart within the lease still knows a second instance is there.
 * @param deps the pool's injected dependencies
 * @param store the queue, whose repository moves rewrite the memory under
 * @returns the memory file's path and the reviewer's memory
 */
function reviewerMemoryOf(deps: PoolDeps, store: QueueStore) {
  const settings = deps.settings;
  const reviewerOn = startsReviewers(settings);
  const reviewerFile = reviewerMemoryPath(settings.stateDir);
  const remembered = reviewerOn ? readReviewerMemory(reviewerFile) : undefined;
  if (remembered?.unreadable) log(`${reviewerFile} cannot be read, so the reviewers started before this restart are not remembered`);
  const reviewerMemory = moveReviewerMemory(remembered?.memory ?? noReviewerMemory(), store.get().repoMoves);
  if (remembered !== undefined && !remembered.unreadable && reviewerMemory !== remembered.memory) moveFileAtStart(reviewerFile, store.get().repoMoves);
  if (deps.reviewerHeads !== undefined) { for (const [label, head] of reviewerMemory.heads) deps.reviewerHeads.set(label, head); reviewerMemory.heads = deps.reviewerHeads; }
  if (deps.reviewerSeen !== undefined) { for (const [instance, at] of reviewerMemory.seen) deps.reviewerSeen.set(instance, at); reviewerMemory.seen = deps.reviewerSeen; }
  return { reviewerFile, reviewerMemory, reviewerFileHeads: new Map(reviewerMemory.heads) };
}

/**
 * The reviewer gate: a machine that starts no reviewer, or whose plugin refuses to load on a host with no `primary`,
 * starts none -- said once here, and no reviewer is ever read. Otherwise the plugin's reviewer, loaded before this
 * pool is made, starts for each settled head.
 * @param deps the pool's injected dependencies
 * @returns the reviewer port (or `undefined` when none starts) and the review state
 */
function reviewerGateOf(deps: PoolDeps) {
  const settings = deps.settings;
  const reviewerOn = startsReviewers(settings);
  const gateRefusal = reviewerOn ? deps.reviewer?.refusal() ?? null : null;
  if (gateRefusal !== null) log(`tickets.reviewer is set, but no reviewer starts: ${gateRefusal}`);
  const reviewer: ReviewerPort | undefined = !reviewerOn || gateRefusal !== null ? undefined : deps.reviewer;
  const reviewerState = reviewerStateOf(settings, gateRefusal);
  return { reviewer, reviewerState };
}

/** Rewrites the reviewer memory file at `file` under the repository names `moves` records (HEY-152), so `adoptRememberedReviewers` does not read the old spelling back before the first transfer check. A file that cannot be written is said, and the check says it again. */
function moveFileAtStart(file: string, moves: Queue["repoMoves"]): void {
  const written = attempt(() => moveReviewerFile(file, moves ?? {}));
  if (!written.ok) log(`${file} cannot be written, so it keeps the old name of a moved repository until the next transfer check`);
}

/** The flake log in `stateDir` (A11-300), read and written as the clock `now` says. */
function flakeLog(stateDir: string, now: () => number): FlakeLog {
  const path = flakesPath(stateDir);
  return { record: (found) => recordFlakes(path, found, now()), view: () => flakesViewOf(path, now()) };
}
