/**
 * The state the atomic reviewer's port runs on: its context, its seams and the defaults each seam falls back to, the accessors that read the board and the gate, and the queue of git work per clone.
 */
import { existsSync } from "node:fs";
import type { CodeHost } from "../../../src/plugins/contracts/code-host.ts";
import type { DoorRunAsync, ReviewerGate, ReviewerHelpers } from "../../../src/plugins/manifest.ts";
import type { Ensured } from "../codex-trust.ts";
import type { EngineFile } from "../engine/engine-state.ts";
import type { CodexLimits } from "../../../src/ticket-mode/review-limits/codex-limits.ts";

/** The host's checkouts by repository name (`host.json`'s `clones`), which carry no owner: a name is one of this org's repositories. */
export type Clones = Readonly<Record<string, string>>;

/**
 * A reviewer's seat for a pull request: its label, number and repository key. A repository the host clones and the project does not declare also names its `repository` and its `clone`, which the
 * gate's calls would otherwise take from the declaration; a declared or primary seat names neither.
 */
export type Seat = { label: string; number: number; key: string; repository?: string; clone?: string };

/** What the port reads of the board and the gate, as one record: `board` is the board's collaborators, and `gate` the gate's modules, each asked when it is used. `trustAnswers` counts the trust dialogs answered for each seat's head (`unblock`). `holding` is what each seat is busy with, by label, until the call that holds it settles (a start, a close or a retire). `checkouts` is the last git call made against each clone (by its path, "" for the primary's), which the next waits for. `idleSince` is when each seat's reviewer was first read between turns for its head (`label@head`, epoch ms), with no other read since (A11-519). */
export type Context = Readonly<{ helpers: ReviewerHelpers; seams: Seams; settings: ReviewerSettings; trustAnswers: Map<string, number>; holding: Map<string, SeatWork>; checkouts: Map<string, Promise<unknown>>; idleSince: Map<string, number> }>;

/** What holds a seat: a call of the port that has not settled. */
export type SeatWork = "starting" | "closing" | "retiring" | "continuing";

export const boardOf = ({ helpers }: Context) => helpers.board();
export const gateOf = ({ helpers }: Context): ReviewerGate => helpers.gate();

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

export const spawnOf = (context: Context) => context.seams.spawn ?? gateOf(context).wake.spawnReviewerAsync;
export const checkoutSeam = (context: Context) => context.seams.checkout ?? gateOf(context).wake.prepareReviewCheckoutAsync;
export const reviewDiffSeam = (context: Context) => context.seams.reviewDiff ?? gateOf(context).wake.reviewDiffAsync;
export const removeCheckoutOf = (context: Context) => context.seams.removeCheckout ?? gateOf(context).wake.removeReviewCheckoutAsync;
export const uncommittedPathsOf = (context: Context) => context.seams.uncommittedPaths ?? gateOf(context).wake.uncommittedPathsOfAsync;
export const existsOf = (context: Context) => context.seams.exists ?? existsSync;
export const checkoutPathOf = (context: Context, label: string): string => (context.seams.checkoutOf ?? gateOf(context).wake.reviewCheckoutPath)(label);
export const mintOf = (context: Context, tree: string): Promise<string | null> => (context.seams.mint ?? reviewerTokenMintOf(context))(tree);
export const doorOf = (context: Context): DoorRunAsync => context.seams.door ?? gateOf(context).trust.runDoorAsync;
export const nowOf = (context: Context): number => (context.seams.now ?? Date.now)();
export const sleepOf = (context: Context): ((ms: number) => Promise<void>) => context.seams.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
/** The code host the board reads each pull request through: its head, its reviews, its trust and whether its checks settled. `context` is the port's. */
export const codeHostOf = (context: Context): CodeHost => boardOf(context).codeHost();

/**
 * The reviewer's token mint in a checkout, as the gate's own refresh makes it (A11-83): the reason it cannot, or null when the reviewer has a token. `context` is the port's.
 */
export function reviewerTokenMintOf(context: Context): (tree: string) => Promise<string | null> {
  return (tree) => {
    const { wake } = gateOf(context);
    return wake.reviewerTokenMinterAsync(wake.reviewerAppOf())(tree);
  };
}

/**
 * Runs `git` work against a clone after the work begun against it before. A synchronous start was one uninterrupted block, so two pull requests of one repository never ran `git fetch` and `git worktree add` or `remove` against its clone at the same
 * time; the steps of two starts now interleave, and git's own locks on the clone would refuse one of them (A11-379). `context` is the port's, `seat` names the clone, and `work` is the git work.
 */
export function onClone<T>(context: Context, seat: Seat, work: () => Promise<T>): Promise<T> {
  const clone = seat.clone ?? "";
  const run = (context.checkouts.get(clone) ?? Promise.resolve()).then(work, work);
  context.checkouts.set(clone, run.catch(() => undefined));
  return run;
}
