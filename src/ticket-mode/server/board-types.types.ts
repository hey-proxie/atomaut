/**
 * The types the board is made from and the routes act on: `BoardDependencies`, which a test may replace part of, and `Board`, the reads and writes the routes take.
 */
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { KeeperDependencies } from "../accepted-writes/keeper.types.ts";
import type { BudgetView } from "../board-routes/budget-route.types.ts";
import type { PressureRead } from "../board-routes/host-route.types.ts";
import type { PluginsApi } from "../plugin-settings/plugins-api.ts";
import type { PluginsSeam } from "../plugin-settings/plugins-api.types.ts";
import type { createPool } from "../pool/pool.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { QueuedChoice } from "../queue/person-actions/queue-rechoose.types.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { QueuedOrigin } from "../queue/run-log.types.ts";
import type { ReadBoard } from "../read-routes.types.ts";
import type { Readiness } from "../readiness/readiness.ts";
import type { ReadinessDependencies } from "../readiness/readiness.types.ts";
import type { TerminalMint } from "../remote-access/terminal-pair.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { Sweeping } from "./feedback-sweeps.types.ts";

/** The pool a test hands the board, as much of one as the board calls. */
export type BoardPool = Sweeping<Pick<ReturnType<typeof createPool>, "tick" | "stop" | "close" | "dismiss" | "remove" | "respond" | "reconcile" | "ensureSession" | "refreshTracker" | "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "applyEdit" | "discardEdit" | "stopWriterRun" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "retry" | "cloneMissing" | "startGreenReviewers" | "recoverStalledReviewers" | "keepRunsCapped" | "holdStart" | "held" | "figures" | "endStarts" | "settleCloses" | "hostAlerts" | "pullReviews" | "claimWarning" | "holdsForPressure" | "heldForFit" | "reviewerRunKeys" | "hintedReads" | "phaseOfRun" | "waitsOnFleetJob" | "tellRun" | "tellStalledCommand" | "noteCommandStopped" | "noteDiskSearch" | "talk" | "reviewerState" | "answer" | "readPane" | "transcriptAt" | "typeIntoPane" | "tellDecision" | "review" | "following" | "personHold" | "rereadBlockers">>>;

/** What a pool is made from, besides what the board itself has. */
export type PoolDependenciesRest = Omit<PoolDependencies, "settings" | "source" | "codeHost" | "hook">;

/** The board is given its pool, or what to make one from: `git` has no default, so a board that makes its own pool is told it. */
export type PoolGiven = Readonly<{ pool: BoardPool; poolDeps?: Partial<PoolDependenciesRest> }> | Readonly<{ pool?: undefined; poolDeps: PoolDependenciesRest }>;

/** The dependencies a board is made from: its pool or what makes one, its settings and sources, and the seams a test may replace. */
export type BoardDependencies = PoolGiven & Readonly<{
  /** The waits and limits of the writes answered "not yet" (HEY-272), which a test shortens. */
  writeLimits?: Pick<KeeperDependencies, "waitsMs" | "searchPauseMs" | "giveUpMs" | "heldMs">;
  settings: TicketSettings;
  source: TicketSource;
  /** The enabled code host plugin's implementation, which the pool reads every pull request through (A11-160). */
  codeHost: CodeHost;
  key: string;
  /** The host file the Settings page reads, fresh on each request: `ATOMAUT_HOST`'s file when unset. */
  hostPath?: string;
  queuePath: string;
  choicePath: string;
  now?: () => number;
  /**
   * The enabled exposure plugin (A11-162), which says the name this machine answers to and the terminal's address under it. Only the terminal's address and its pairing ask, and an
   * exposure that serves nothing (`local`) is never asked for a name.
   */
  exposure?: Exposure;
  /** The worker terminal's pairing code, minted for a paired browser following a worker link (A11-93). Default: herdr web ui's own, on loopback. */
  mintTerminal?: () => Promise<TerminalMint>;
  /** The repositories (`owner/name`) whose Dependabot pull requests become tickets (A11-255): the ones the reviewer gate names, unless a test names its own. */
  repositories?: () => readonly string[];
  /** The version this instance runs (A11-169): `TOOL_ROOT`'s own when absent, which is none (null) in a checkout. */
  version?: string;
  /** The version an `atomaut update` is moving this instance to, while it is moving (A11-217): the tool folder's own when absent, and null for a test that names none. */
  next?: () => string | null;
  /** What the Settings page's Plugins section reads and runs through (A11-163): the real catalog, loader and programs unless a test replaces them. */
  plugins?: PluginsSeam;
  /** Whether the plugins' checks start when the board is made, so the first page read finds them (A11-270): `serve` sets it; a test's board starts none. */
  warmPlugins?: boolean;
  /** What `/api/health` answers (A11-282): the loop's delay and the spawns that held it, or the request thread's view of both threads. Absent, the route is not served, as on an instance from before it. */
  health?: () => unknown;
  /** What `/api/budget` answers (HEY-143): the jobserver's budget and leases. Absent, the route is not served. */
  budget?: () => BudgetView;
  /** What `/api/host` says of the host's pressure (HEY-143). Absent, it says nothing of it. */
  pressure?: () => PressureRead;
  /** Told the queue after every change to it: the board thread posts the request thread a snapshot (A11-282). */
  queueChanged?: (queue: Queue) => void;
  /** How a ticket's readiness is asked of the model (A11-443): a headless `claude` on the cheap model unless a test names its own. */
  askReadiness?: ReadinessDependencies["ask"];
}>;

/** What the routes act on: the reads' board (`read-routes.ts`), with the seams, the queue's store and pool as the writes take them, and the functions that make a queue change. */
export type Board = ReadBoard & Readonly<{
  deps: BoardDependencies;
  store: { get: () => Queue; set: (next: Queue) => void };
  pool: NonNullable<BoardDependencies["pool"]>;
  now: () => number;
  wake: () => void;
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean; again?: boolean; keepExisting?: boolean; origin?: QueuedOrigin }) => readonly QueuedChoice[];
  plugins: PluginsApi;
  readiness: Readiness;
}>;
