// @ts-check

import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import { IdleReason } from "../background-work/idle-reason.ts";
import type { PullRead } from "../board-view/pull-reviews/pull-review-state.types.ts";
import { newClaudeLoginState } from "../claude-account/claude-login-hold.ts";
import { DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import { looksOf } from "../herdr-events/looks.ts";
import { newFitState } from "../host-pressure/pool-fit.ts";
import { FillLog } from "../instance-health/fill-log.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import { fixReadsOf } from "../main-red/fix-owners.ts";
import { SweepGate } from "../operator/sweep-gate.ts";
import { codexSessionsDirectory } from "../outcomes/reviewer-tokens.ts";
import { callOutcomes } from "../outside-calls/call-outcomes.ts";
import type { WriteRetry } from "../outside-calls/result-write-retry.types.ts";
import type { BaseMerge } from "../pool-settle/pool-outcome.types.ts";
import { flakesPath, flakesViewOf, recordFlakes } from "../pull-reading/flakes.ts";
import type { FlakeLog } from "../pull-reading/flakes.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { READ_TIMEOUT_MS } from "../queue/waits/start-reads.ts";
import { moveReviewerFile, moveReviewerMemory } from "../repo-moves/rewrite.ts";
import { MissingReviewer } from "../reviewer-missing/missing.ts";
import { doesStartReviewers, reviewerStateOf } from "../reviewer-port/concern-states.ts";
import type { ReviewerPort, ReviewerRef } from "../reviewer-port/reviewer-port.ts";
import { noReviewerMemory, readReviewerMemory, reviewerLogin, reviewerMemoryPath } from "../reviewer-port/reviewer-port.ts";
import { claudeStartOn } from "../run-environment/claude-process-start.ts";
import { defaultTrustDirectories, trustRoots } from "../run-environment/claude-trust.ts";
import { newHostAlertState } from "../run-environment/host-alerts.ts";
import { newLegacySweepState } from "../run-environment/legacy-temporary.ts";
import { paneEnvironmentOn } from "../run-environment/run-environment.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { hasPlansInBatches } from "../settings/planning-readers.ts";
import type { StackMergeAsk } from "../stacked-pulls/stack-merge.types.ts";
import type { RestackDone } from "../stacked-pulls/stack-restack.types.ts";
import type { PidTerminals, Terminals } from "../terminals/index.types.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import { sharedFleetReads } from "../wait-on/fleet-reads.ts";
import type { FleetReads } from "../wait-on/fleet-reads.types.ts";
import { fleetJobStatusVia, fleetLeasesVia } from "../wait-on/wait-read/fleet-client.ts";
import { FirstPass } from "./first-pass.ts";
import { OwnLogin } from "./own-login.ts";
import type { BoardSeams, BuiltContext, Clock, PoolContext, QueueStore, Reseat } from "./pool-context.types.ts";
import { defaultHerdr, defaultHerdrAsync, defaultHerdrCall, defaultHerdrProbe, defaultWait } from "./pool-herdr.ts";
import type { HerdrAsync } from "./pool-herdr.types.ts";
import type { AttachRetry, PoolDependencies } from "./pool-seams.types.ts";
import { log } from "./pool-state.ts";
import type { Miss } from "./pool-state.types.ts";
import { createGate, shellPreflight } from "./preflight.ts";
export type { PoolContext } from "./pool-context.types.ts";


/**
 * Build a pool's context from its store and deps: the seams it is given, the state it keeps, and what it remembers of its reviewers.
 * A pool that starts up holds no run it started, so a worker it adopts is never sent a key, whatever its pane shows.
 * Drafts are worked on before anyone reviews them, so a machine with `drafts` on starts no reviewer.
 * The feedback a worker answers is read without the reviewer's own reviews, so the reviewer's verdict never moves `feedbackAt`.
 * Herdr's session id for a run changes when herdr restarts its session, so it is read as herdr last reported it.
 * @param store the queue the pool holds
 * @param dependencies the pool's injected dependencies
 */
export function newPoolContext(store: QueueStore, dependencies: PoolDependencies): PoolContext {
  const seams = seamsOf(dependencies, store);
  const reviewers = reviewersOf(dependencies, store, seams.settings);
  const terminals = paneTerminalsOf(() => context, terminalsOf(seams));
  const context: PoolContext = {
    looks: looksOf(dependencies, log), ...seams, ...reviewers,
    ...stateOf(dependencies, seams), ...hostStateOf(dependencies),
    ...boardStateOf(dependencies, store, { settings: seams.settings, terminals }),
  };
  return context;
}

/**
 * The terminals the pane readers of `context` ask: its own when it brings some, and otherwise `builtOn`, which asks herdr at the calls the pool was built with.
 */
const paneTerminalsOf = (context: BuiltContext, builtOn: Terminals): PidTerminals => () => context().terminals ?? builtOn;

function seamsOf(dependencies: PoolDependencies, store: QueueStore) {
  const { settings } = dependencies;
  const { hostFile, transcripts, codexSessions, git, trustDirs } = poolPathsOf(dependencies, settings);
  const { herdr, herdrAsync, herdrCall, herdrProbe } = herdrSeamsOf(dependencies);
  const now = dependencies.now ?? Date.now;
  const gate = createGate(settings.preflight, dependencies.preflight ?? shellPreflight, now);
  return {
    store, deps: dependencies, settings, source: dependencies.source, codeHost: dependencies.codeHost, hook: dependencies.hook,
    hostFile, transcripts, codexSessions, git, trustDirs,
    herdr, herdrAsync, herdrCall, herdrProbe, wait: dependencies.wait ?? defaultWait, now, gate,
  };
}

function reviewersOf(dependencies: PoolDependencies, store: QueueStore, settings: TicketSettings) {
  const { reviewerFile, reviewerMemory, reviewerFileHeads } = reviewerMemoryOf(dependencies, store);
  const { reviewer, reviewerState, reviewerMissing } = reviewerGateOf(dependencies);
  const { started: reviewerStarted, resumed: reviewerResumed, reposts: reviewerReposts, rereviewed: reviewerRereviewed } = reviewerMemory;
  const feedbackIgnores = settings.reviewer === null ? [] : [reviewerLogin()];
  return {
    feedbackIgnores, reviewerFile, reviewerMemory, reviewerFileHeads, reviewer, reviewerState, reviewerMissing,
    reviewerStarted, reviewerResumed, reviewerReposts, reviewerRereviewed,
  };
}

function stateOf(dependencies: PoolDependencies, seams: ReturnType<typeof seamsOf>) {
  return {
    stallMs: seams.settings.stallMinutes * 60_000, session: { session: seams.settings.herdrSession }, batches: hasPlansInBatches(seams.settings.planner), reviewerOn: doesStartReviewers(seams.settings),
    misses: new Map<string, Miss>(), answered: new Map<string, number>(), rebasing: new Set<string>(), startedHere: new Set<string>(), attaching: new Set<string>(), cloning: new Map<string, Promise<string>>(),
    cloneSweep: new SweepGate(), attachRetries: new Map<string, AttachRetry>(), writeRetries: new Map<string, WriteRetry>(), telling: new Set<string>(), answering: new Set<string>(), pendingMoves: new Map<string, Promise<void>>(), removing: new Set<string>(),
    offPulls: new Set<string>(), publisher: dependencies.publisher, closing: new Map<string, ReviewerRef>(), pullReads: new Map<string, PullRead>(), refusedHeads: new Set<string>(), greenSeen: new Map<string, number>(), reviewerDropped: new Set<string>(),
    reviewerDialogRestarts: new Set<string>(), claudeSessions: new Map<string, string>(), finishing: new Set<string>(), tickState: { busy: false, again: false }, fillState: new FillLog(), ownLogin: new OwnLogin(), flakes: flakeLog(seams.settings.stateDir, seams.now),
    repliesRead: new Set<string>(), baseMerges: new Map<string, BaseMerge>(), mergeFlows: new Map(), settledPulls: new Set<string>(), listingMs: dependencies.listingMs ?? 60_000, readMs: dependencies.readMs ?? READ_TIMEOUT_MS, idleSaid: new IdleReason(), keptSweep: new SweepGate(),
  };
}

function hostStateOf(dependencies: PoolDependencies) {
  return {
    stackMergeAsked: new Map<string, StackMergeAsk>(), restacked: new Map<string, RestackDone>(), restackSaid: new Set<string>(), waitPolls: new Map(), pullReadAt: new Map<string, number>(), namingReads: new Map<string, number>(), recordSaid: new Set<string>(), capSaid: new Set<string>(),
    fit: newFitState(), waitReading: new Set<string>(), restart: new FirstPass(), reseating: new Map<string, Reseat>(), envLost: new Map<string, readonly string[]>(), exposure: { at: null, checks: [], said: new Map<string, string>() }, hostAlerts: newHostAlertState(), claudeLogin: newClaudeLoginState(),
    runTmpBase: dependencies.privateTmpBase === undefined ? undefined : resolve(dependencies.privateTmpBase), memory: dependencies.memory, legacySweep: newLegacySweepState(), startReads: { pending: new Set<Promise<void>>(), reading: new Set<string>() }, workspaceCloses: new Set<Promise<void>>(), wake: { run: () => {} }, mergedEnd: { run: () => {} }, trackerRefresh: { run: async () => {} },
  };
}

function boardStateOf(dependencies: PoolDependencies, store: QueueStore, { settings, terminals }: BoardSeams) {
  return {
    calls: dependencies.calls ?? callOutcomes,
    fleetReads: fleetReadsOf(dependencies, settings),
    paneEnv: dependencies.paneEnv ?? paneEnvironmentOn(terminals),
    paneClaudeStart: dependencies.paneClaudeStart ?? claudeStartOn(terminals),
    fixes: settings.fixRedMain === true ? fixReadsOf(join(settings.stateDir, "tickets", DEPENDENCY_TICKETS_FILE), store.get, log) : undefined,
  };
}

/**
 * The one set of fleet reads the board shares: the client `tickets.fleetCommand` names, or the reads a test gave, so those go through the limit too.
 * @param dependencies the pool's injected dependencies
 * @param settings the project's settings, which name the client
 */
function fleetReadsOf(dependencies: PoolDependencies, settings: TicketSettings): FleetReads {
  const { fleetJobStatus = fleetJobStatusVia({ command: settings.fleetCommand }), fleetLeases = fleetLeasesVia({ command: settings.fleetCommand }), fleetRetryPause } = dependencies.waitSeams ?? {};
  return sharedFleetReads({ fleetJobStatus, fleetLeases, fleetTrial: dependencies.fleetTrial }, fleetRetryPause);
}

/**
 * The pool's file and command paths: where the host file, the Claude transcripts, the Codex sessions, git and the
 * trusted directories come from. Each is the caller's when it names one, and the machine's default otherwise. git has none: the caller always names it.
 * @param dependencies the pool's injected dependencies
 * @param settings the project's settings, which name the trusted-directory roots
 * @returns the host file, the transcripts and Codex roots, git, and the trusted directories
 */
function poolPathsOf(dependencies: PoolDependencies, settings: TicketSettings) {
  const hostFile = dependencies.hostFile ?? (process.env[HOST_FILE_ENV] || undefined);
  const transcripts = dependencies.transcriptsRoot ?? join(homedir(), ".claude", "projects");
  const codexSessions = dependencies.codexSessionsRoot ?? codexSessionsDirectory();
  const { git } = dependencies;
  const trustDirectories = dependencies.trustDirs ?? defaultTrustDirectories(process.env, trustRoots(settings));
  return { hostFile, transcripts, codexSessions, git, trustDirs: trustDirectories };
}

/**
 * The herdr seams: the synchronous caller, the async caller and the probe. When the caller injects `herdr`, the two
 * async seams wrap it; each falls to its own default otherwise, and `herdr` itself is the caller's or the default.
 * @param dependencies the pool's injected dependencies
 * @returns the herdr caller and the async and probe seams
 */
function herdrSeamsOf(dependencies: PoolDependencies) {
  const herdr = dependencies.herdr ?? defaultHerdr;
  const injected = dependencies.herdr;
  const herdrAsync: HerdrAsync = dependencies.herdrAsync ?? (injected ? async (arguments_, timeoutMs) => injected(arguments_, timeoutMs) : defaultHerdrAsync);
  const herdrCall: HerdrAsync = dependencies.herdrAsync ?? (injected ? async (arguments_, timeoutMs) => injected(arguments_, timeoutMs) : defaultHerdrCall);
  const herdrProbe: HerdrAsync = dependencies.herdrAsync ?? (injected ? async (arguments_, timeoutMs) => injected(arguments_, timeoutMs) : defaultHerdrProbe);
  return { herdr, herdrAsync, herdrCall, herdrProbe };
}

/**
 * The reviewer's memory: read once at activation, moved under the repository names the queue records (HEY-152), and
 * filled from the plugin's own heads and instances when it hands them over (A11-172). An unreadable file is said, and
 * a moved one rewritten, so the reviewers a restart reads are the live ones.
 * The reviewer keeps the heads it was given at activation, and the pool fills them from its memory file, so a restart reads a reviewer as live.
 * The pool writes the instances the reviewer saw, so a restart within the lease still knows a second instance is there.
 * @param dependencies the pool's injected dependencies
 * @param store the queue, whose repository moves rewrite the memory under
 * @returns the memory file's path and the reviewer's memory
 */
function reviewerMemoryOf(dependencies: PoolDependencies, store: QueueStore) {
  const settings = dependencies.settings;
  const reviewerOn = doesStartReviewers(settings);
  const reviewerFile = reviewerMemoryPath(settings.stateDir);
  const remembered = reviewerOn ? readReviewerMemory(reviewerFile) : undefined;
  if (remembered?.unreadable) log(`${reviewerFile} cannot be read, so the reviewers started before this restart are not remembered`);
  const reviewerMemory = moveReviewerMemory(remembered?.memory ?? noReviewerMemory(), store.get().repoMoves);
  if (remembered !== undefined && !remembered.unreadable && reviewerMemory !== remembered.memory) moveFileAtStart(reviewerFile, store.get().repoMoves);
  if (dependencies.reviewerHeads !== undefined) { for (const [label, head] of reviewerMemory.heads) dependencies.reviewerHeads.set(label, head); reviewerMemory.heads = dependencies.reviewerHeads; }
  if (dependencies.reviewerSeen !== undefined) { for (const [instance, at] of reviewerMemory.seen) dependencies.reviewerSeen.set(instance, at); reviewerMemory.seen = dependencies.reviewerSeen; }
  return { reviewerFile, reviewerMemory, reviewerFileHeads: new Map(reviewerMemory.heads) };
}

/**
 * The reviewer gate: a machine that starts no reviewer, or whose plugin refuses to load on a host with no `primary`,
 * starts none -- said once here, and no reviewer is ever read. Otherwise the plugin's reviewer, loaded before this
 * pool is made, starts for each settled head. A machine that starts reviewers and has no port is `reviewerMissing` (HEY-66), and its state is never `on`.
 * @param dependencies the pool's injected dependencies
 * @returns the reviewer port (or `undefined` when none starts), the review state, and why one that should start is missing
 */
function reviewerGateOf(dependencies: PoolDependencies) {
  const settings = dependencies.settings;
  const reviewerOn = doesStartReviewers(settings);
  const gateRefusal = reviewerOn ? dependencies.reviewer?.refusal() ?? null : null;
  if (gateRefusal !== null) log(`tickets.reviewer is set, but no reviewer starts: ${gateRefusal}`);
  const reviewer: ReviewerPort | undefined = reviewerOn && gateRefusal === null ? dependencies.reviewer : undefined;
  const reviewerMissing = reviewerOn && reviewer === undefined ? new MissingReviewer(gateRefusal) : null;
  const reviewerState = reviewerStateOf(settings, reviewerMissing === null ? null : reviewerMissing.sentence);
  return { reviewer, reviewerState, reviewerMissing };
}

/** Rewrites the reviewer memory file at `file` under the repository names `moves` records (HEY-152), so `adoptRememberedReviewers` does not read the old spelling back before the first transfer check. A file that cannot be written is said, and the check says it again. */
function moveFileAtStart(file: string, moves: Queue["repoMoves"]): void {
  const written = attempt(() => moveReviewerFile(file, moves ?? {}));
  if (!written.ok) log(`${file} cannot be written, so it keeps the old name of a moved repository until the next transfer check`);
}

/** The flake log in `stateDirectory` (A11-300), read and written as the clock `now` says. */
function flakeLog(stateDirectory: string, now: Clock): FlakeLog {
  const path = flakesPath(stateDirectory);
  return { record: (found) => recordFlakes(path, found, now()), view: () => flakesViewOf(path, now()) };
}
