import type { ReviewerHelpers } from "../../../src/plugins/manifest/reviewer.types.ts";
import type { DoorRunAsync, ReviewerGate } from "../../../src/plugins/manifest/reviewer-gate.types.ts";
import type { CodexLimits } from "../../../src/ticket-mode/review-limits/codex-limits.types.ts";
import type { Ensured } from "../codex-trust.types.ts";
import type { EngineFile } from "../engine/engine-state.types.ts";
import type { ReadyStore } from "./checkout-ready.types.ts";
import type { OpenFile, VerdictReader } from "./verdict-reader.types.ts";

/** The host's checkouts by repository name (`host.json`'s `clones`), which carry no owner: a name is one of this org's repositories. */
export type Clones = Readonly<Record<string, string>>;

/**
 * A reviewer's seat for a pull request: its label, number and repository key, and the pull request's repository (`pullRepository`, `owner/name`). A repository the host clones and the project does not declare also names its `repository` and its `clone`, which the
 * gate's calls would otherwise take from the declaration; a declared or primary seat names neither.
 */
export type Seat = { label: string; number: number; key: string; pullRepository: string; repository?: string; clone?: string };

/** What the port reads of the board and the gate, as one record: `board` is the board's collaborators, and `gate` the gate's modules, each asked when it is used. `trustAnswers` counts the trust dialogs answered for each seat's head (`unblock`). `holding` is what each seat is busy with, by label, until the call that holds it settles (a start, a close or a retire). `checkouts` is the last git call made against each clone (by its path, "" for the primary's), which the next waits for. `idleSince` is when each seat's reviewer was first read between turns for its head (`label@head`, epoch ms), with no other read since (A11-519). `frozenRows` is the text each seat's pane showed with a working row while herdr read it between turns, by its digest and since when (HEY-550). `verdicts` reads the verdict files and remembers them (HEY-535). */
export type Context = Readonly<{ helpers: ReviewerHelpers; seams: Seams; settings: ReviewerSettings; trustAnswers: Map<string, number>; holding: Map<string, SeatWork>; checkouts: Map<string, Promise<unknown>>; idleSince: Map<string, number>; frozenRows: Map<string, FrozenRow>; verdicts: VerdictReader }>;

/** A pane's text, by its digest, and since when it has read so (epoch ms). */
export type FrozenRow = Readonly<{ digest: string; since: number }>;

/** A reviewer's visible pane, under the `label@head` it is kept by. */
export type SeatPane = Readonly<{ key: string; pane: string }>;

/** What holds a seat: a call of the port that has not settled. */
export type SeatWork = "starting" | "closing" | "retiring" | "continuing";

/**
 * The seams the port runs through, each defaulting to the gate's own function. A default is resolved WHEN IT IS USED, not when the port is made: the plugin is built at activation, before the
 * reviewer's `load()` has read the gate, and a gate that does not load on this host must refuse a start, not the construction.
 */
export type Seams = Readonly<{
  spawn?: ReviewerGate["wake"]["spawnReviewerAsync"];
  checkout?: ReviewerGate["wake"]["prepareReviewCheckoutAsync"];
  /** Works out the pull request's own diff against its base as the code host has it now (A11-375). */
  reviewDiff?: ReviewerGate["wake"]["reviewDiffAsync"];
  removeCheckout?: ReviewerGate["wake"]["removeReviewCheckoutAsync"];
  uncommittedPaths?: (path: string) => Promise<string[]>;
  exists?: (path: string) => boolean;
  /** Where a seat's reviewer keeps its checkout, which holds the verdict file it wrote. */
  checkoutOf?: (label: string) => string;
  /** Mints the reviewer's token in a checkout: the reason it could not, or null when it has one. */
  mint?: (tree: string) => Promise<string | null>;
  /** Runs the verdict door with the reviewer's environment: rejects on a non-zero exit, with the door's stderr. */
  door?: DoorRunAsync;
  now?: () => number;
  /** Where the record of when each seat's checkout was made ready is kept (HEY-535). Absent, the verdict search has no time bound. */
  ready?: ReadyStore;
  /** Opens a verdict file to be read (HEY-535). */
  openFile?: OpenFile;
  /** Waits between the looks a continue takes at an interrupted turn, and between the reads for a claim just written (HEY-337). */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Makes Codex trust the repository a review checkout belongs to, before the reviewer starts (A11-221): `rootOf` finds the checkout's clone root (the one Codex resolves a worktree's trust to),
   * `ensure` trusts it when the host file names it, and `log` says what was added. Absent, the port trusts nothing.
   */
  codexTrust?: Readonly<{ rootOf: (tree: string) => Promise<string | null>; ensure: (root: string) => Ensured; log: (line: string) => void }>;
  /**
   * The second engine (HEY-397): how Codex's limits are read, and where the holds and each seat's engine are kept. Absent, every review is Codex's and no verdict says its engine.
   */
  engines?: Readonly<{ readLimits: () => Promise<CodexLimits>; file: EngineFile }>;
}>;

/** What the host file sets for the reviewer: `fallbackModel` is the model a replacement of a stalled reviewer starts on, and `fallbackEngine` the engine that reviews while Codex's limit is spent. */
export type ReviewerSettings = Readonly<{ fallbackModel?: string; fallbackEngine?: "claude" }>;

/** The seam that waits for a number of milliseconds. */
export type SleepSeam = (ms: number) => Promise<void>;

/** Mints a reviewer's token in a checkout: the reason it could not, or null when it has one. */
export type TreeMint = (tree: string) => Promise<string | null>;

/** A piece of work that waits its turn: git work against a clone, or work that holds a seat. */
export type QueuedWork<T> = () => Promise<T>;
