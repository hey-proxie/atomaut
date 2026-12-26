import type { BlockingRecord } from "../../index.types.ts";
import type { SpareFamily } from "../../pulls/arm-pr-program.ts";

/**
 * A row claimed for a spawn, and where. `adopted` says the worktree was a RELEASED holder's, with its work still in it.
 */
export type ClaimedRow = { row: number, branch: string, worktree: string, launchDir: string,
  /** The tracker the row is in, absent for the first's. `row` alone is then the WRONG row's number, so a reader that acts on it asks this. */
  key?: string, adopted?: { from: string, dirty: number, unpushed: number, replaces?: boolean },
  /** This start REPLACES a Haiku worker that was ended for `reason`; its brief says so. The claim is the existing one. */
  restart?: { from: string, reason: string },
  /** What the claim reported doing to the tree's install (`installed`, `install failed: <line>` or `not ready: <what>`); absent when it ran none. */
  install?: string };

/** A row and the tracker it lives in: `key` is the tracker's (`""` for the first, the project's own). */
export type RowRef = { key: string; number: number; };

/** What `addressed` asks about the host, so a test can hand it a fixture instead of the real directory. */
export type LaunchFacts = { exists?: (path: string) => boolean, worktreesDir?: string, primary?: string };

/** The header fields of a follow-up: the wake id the ledger line records, and the cause, when the order names one. */
export type FollowUpFields = { orderId?: string; cause?: string; };

/** The order an address is made for: its session, its text, and its title, cause key and cause, when it has them. */
export type AddressedOrder = { session: string; prompt: string; title?: string; causeKey?: string; cause?: string; };

/** What `addressed` is given beyond the order: the spawned row, the follow-up and window facts, the gate's count and the host's facts. */
export type AddressedOptions = LaunchFacts & {
  spawned?: ClaimedRow; followUp?: boolean; context?: string; orderId?: string; engineers?: string[]; blocking?: BlockingRecord | null; now?: number; model?: string;
  families?: readonly SpareFamily[]; briefRole?: string;
};

/** The order's text, which may name the session, and the host's facts for the launch advice. */
export type OrderPromptArguments = { order: { prompt: string; }; label: string; context: string | undefined; launch: LaunchFacts; };


/** The title of an order, when it carries one. */
export type OrderTitle = { title?: string; };

/** A closed pull request's worktree, with the branch, the seat it was taken from, and what it holds. */
export type ClosedPullRequestWorktree = { branch: string; from: string; dirty: number; unpushed: number; };

/** The order a seat is sent: the session it is for, and the cause it names, which says whether it is a reviewer's. */
export type OrderCause = { session: string; cause?: string; };
