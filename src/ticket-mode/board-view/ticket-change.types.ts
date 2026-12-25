/** One line of a diff: shared by both texts, only in the old (struck) or only in the new (added). */
export type DiffLine = Readonly<{ kind: "same" | "removed" | "added"; text: string }>;

export type DiffWalk = { lines: DiffLine[]; oldAt: number; nextAt: number };

/** The fields of a run the lines below read. */
export type TicketChangeView = Readonly<{
  phase: string; plan?: unknown; ticketChange?: ViewTicketChange; ticketChanges?: readonly ViewTicketChange[]; learned?: Readonly<Record<string, ViewLearned>>;
}>;

/** What a blocker's merged pull request gave a dependent: the blocker's key, the pull request's number and the file its findings were saved in. Keyed by the pull request's address. */
export type ViewLearned = Readonly<{ key: string; number: number; file: string }>;

/** A change to a ticket's description: when the board noticed it, the description before and the description after. */
export type ViewTicketChange = Readonly<{ at: number; from: string; to: string }>;

/** A change of a ticket, as one line of the board and the change it shows. */
export type TicketChangeOf = Readonly<{ line: string; change: ViewTicketChange }>;

/** One line of text a dependent's card shows about a blocker's finding: the text and the link it goes to. */
export type LearnedText = Readonly<{ text: string; url: string }>;

/** One step of the diff walk: the walk so far, the lines of both texts, and the runs they share. */
export type DiffWalkStep = { walk: DiffWalk; old: readonly string[]; next: readonly string[]; common: readonly (readonly number[])[] };
