import type { Tracker } from "../project/project-config.types.ts";

/** One `gh` argument list in, its text out, throwing as the command fails: the removers' reads go through one of these. */
export type Gh = (arguments_: string[]) => string;

/** A tree as the removers read it: its directory, and the branch it has checked out when it has one. */
export type TreeRef = { path: string; branch: string | null; };

/** A tree read by its directory alone. */
export type TreePath = { path: string; };

/** The failure `gh` throws: its exit status, and what it printed on stderr. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the program's status is null when a signal ended it or it never started (src/plugins/real-seams.ts:71,147), and absent on the refusal of a blank repository, which throws before any program runs (src/plugins/real-seams.ts:59, src/plugins/blank-repository.ts:25)
export type GhFailure = { status?: number | null; stderr?: string; };

/** The options of the claim check: the runner, the session entitled to its own tree, and the declared trackers. */
export type ClaimRefusalDependencies = { gh?: Gh; except?: string; trackers?: readonly Tracker[]; };

/** The options of the closed-row check: the runner and the declared trackers. */
export type RowsClosedDependencies = { gh?: Gh; trackers?: readonly Tracker[]; };

/** The outcome of the claim check: not refused, or refused with the reason. */
export type ClaimVerdict = { refused: false; } | { refused: true; reason: string; };

/** A refusal of the claim check, for one row. */
export type RowRefusal = { refused: true; reason: string; };

/** The inputs of asking whether one row of a tree is claimed. */
export type RowRefusalRequest = Readonly<{ tree: TreePath; row: number; repo: string; gh: Gh; except?: string }>;

/** The sessions holding one row, or the reason the row could not be read. */
export type RowHolders = { held: string[]; } | { unreadable: string; };

/** The inputs of reading the sessions that hold one row. */
export type RowHoldersRequest = Readonly<{ row: number; repo: string; gh: Gh }>;

/** The repository a tree's row lives in, or why it is undetermined. */
export type TreeRepository = { repo: string; } | { undetermined: string; };

/** The inputs of reading whether one row is closed. */
export type RowCloseRequest = { row: number; repo: string; run: Gh; };

/** The outcome of the closed-row check: closed, or not closed with the reason. */
export type RowsClosedVerdict = { closed: true; } | { closed: false; reason: string; };

/** A row a test seeds into the fake code host: its state and its labels. */
export type SeededRow = { state: string; labels?: string[]; };

/** A fake `gh` runner: one argument list in, its text out. */
export type GhRunner = (arguments_: string[]) => string;

/** A result that carries a refusal reason, read from a verdict. */
export type ReasonHolder = { reason: string; };

/** The host's rows object, whose runner a test replaces. */
export type RunnerWithHolder = { runnerWith: unknown; };
