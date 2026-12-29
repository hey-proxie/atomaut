import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";

/** The member below that merged, as the board reads it: its ticket, its pull request's address, and that pull request's state as the code host says it now (`OPEN`, `MERGED`, `CLOSED`, or null when it could not say). */
export type RestackBelow = Readonly<{ key: string; url: string; state: string | null }>;

/**
 * The restack the board already made for a pull request: the merged member's address, and the head the pull request was at when its conflict or refusal was said, or when the restack was made (unknown for a restack read back off a note). `upToDate` is that the restack found the
 * branch already current, so a head that did not move is fine; `ownChangesAt` is the head at which the board read a file of the member's own, which it does not read again, and `emptyAt` the head at which a read found none, which a second read must find again before
 * the member is closed.
 */
export type RestackDone = Readonly<{ merged: string; head?: string; upToDate?: true; ownChangesAt?: string; emptyAt?: string }>;

export type RestackStepInput = Readonly<{
  facts: Pick<StackMergeFacts, "base" | "defaultBranch" | "head" | "settled">;
  below: RestackBelow;
  done: RestackDone | undefined;
  previousNote: string | undefined;
}>;

/** What to do for one pull request: merge the default branch in (`restack`), and the note the card shows meanwhile (null: nothing to say). */
export type RestackStep = Readonly<{ restack: boolean; note: string | null }>;

/** What a conflict found by the restack earns the run: a conflict round (`round`), none because the board's rounds are used up (`capped`), or none because the board does not resume the run on a conflict (`none`). */
export type ConflictRound = "round" | "capped" | "none";

/** What the code host answered when the default branch was merged in. */
export type RestackOutcome = Readonly<{ kind: "updated" | "up-to-date" }> | Readonly<{ kind: "conflict"; round: ConflictRound }> | Readonly<{ kind: "refused"; reason: string }>;

/** What was done about a member that holds nothing of its own: it was closed, closing it was refused (`reason` is the host's first line), or the code host cannot close. */
export type CloseOutcome = Readonly<{ kind: "closed" }> | Readonly<{ kind: "refused"; reason: string }> | Readonly<{ kind: "unsupported" }>;

export type EmptyMemberInput = Readonly<{
  files: readonly string[]; filesComplete: boolean;
  /** The head the code host read the files at, or null when it does not say. */
  head: string | null;
  done: RestackDone;
}>;

/** The inputs of {@link restackNote}: the pull request, the default branch, the member below it, and what the code host answered. */
export type RestackNoteInput = { url: string; defaultBranch: string; below: RestackBelow; outcome: RestackOutcome };

/** The inputs of {@link closeNote}: the pull request, the member below it, and what was done about the member. */
export type CloseNoteInput = { url: string; below: RestackBelow; outcome: CloseOutcome };

/** The inputs of {@link restackFeedback}: the pull request, the default branch, the member below it, and the ticket's key. */
export type RestackFeedbackInput = { url: string; defaultBranch: string; below: RestackBelow; key: string };
