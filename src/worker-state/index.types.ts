/**
 * The types of a worker's declaration, the reading the gate makes of it, and the rows it names: shared by the files of the worker-state folder.
 */
import type { ItemRef } from "../ticket-port/port.ts";
import type { DECLARED_STATES } from "./declaration-shapes.ts";

/** One of the declared states: the four in `DECLARED_STATES`. */
export type DeclaredState = (typeof DECLARED_STATES)[number];

/** A pull request as a person types it: `123`, `#123` or `agent-org#123` (another tracked repository's, `repoKey`). */
export type PrRef = { number: number; repoKey?: string };

/**
 * One declaration: who, what, about which pull request or row, and when. `at` is epoch milliseconds, the CLI's own clock. `on` is the row the
 * declared row waits on through a native `blockedBy` edge (`blocked <row> --on <n>`): no answer is owed, so it carries no `to` and no label.
 * `onKey` and `rowKey` are the spellings as typed, and are resolved away into `onRepo` and `repo` before anything is written.
 */
export type Declaration = { session: string; state: DeclaredState; at: number; pr?: PrRef; row?: number; reason?: string; to?: string; rowKey?: string; repo?: string; on?: number; onKey?: string; onRepo?: string; met?: DoneWhenReading[] };

/**
 * One Done-when item read as met: `item` is its 1-based number in the row's Done-when section, and `comment` is the URL of the comment that holds the
 * reading (the claimant's VERIFIED note, or whatever it wrote that shows the item). `done <row> --met=<n>:<comment>,...` declares these.
 */
export type DoneWhenReading = { item: number; comment: string };

/** A refusal is NAMED, so the worker (and the test) can tell "no pull request" from "no reason" from "no such state". */
export type Refusal = { refused: "no-state" | "unknown-state" | "missing-pr" | "bad-pr" | "missing-row" | "bad-row" | "missing-reason" | "unexpected-argument" | "no-session" | "owed-to-self" | "unknown-tracker" | "no-such-row" | "ambiguous-row" | "row-closed" | "unreadable-row" | "bad-on" | "on-closed" | "on-self" | "missing-met" | "bad-met" | "unknown-comment" | "no-claim" | "unmet-done-when"; why: string };

/** The facts about one pull request the excuse rules read; `IdlePr` carries them, and `checksPending` is the gate's. */
export type PrFact = { number?: number; repoKey?: string; reviewDecision?: string | null; checksPending?: boolean };

/**
 * What the gate knows about the claim a declaration is read against. `ownPrs` are the claim's OPEN pull requests; `mergedPr` is one merged since
 * the claim; `answersOwed` are the sessions an `answer:` label on the row names OTHER than the holder (`answer:<holder>` is the row waiting on the
 * holder, never the holder's wait); `turnStartedAt` is {@link lastDeliveredTo} or `null`.
 */
export type ClaimContext = { row: number; claimedAt: number; turnStartedAt: number | null; ownPrs: PrFact[]; mergedPr: { number: number } | null; answersOwed: string[]; rowClosed?: boolean; repo?: string; /** The claim is `Claimed-nothing:` (no pull request): a `done` closes on a reading. */ nothing?: boolean; /** The row's Done-when item texts, in order: item N is `doneWhen[N - 1]`. */ doneWhen?: string[] };

/**
 * `none`: nothing declared. `stale`: declared, but before this turn began, so it describes an earlier turn. `excused`: fresh, and what it names
 * still holds. `lapsed`: fresh, and what it names no longer holds (the pull request merged or closed, the checks finished, the label came off):
 * the worker said something that was true and no longer is, which is a stall like the others and is told which.
 */
export type DeclarationReading =
  | { kind: "none" }
  | { kind: "stale"; state: DeclaredState; at: number; turnStartedAt: number }
  | { kind: "excused"; state: DeclaredState; why: string }
  | { kind: "lapsed"; state: DeclaredState; why: string };

/** The `gh` calls `blocked` makes, as a seam: a test records them and runs nothing. */
export type Gh = (commandArguments: string[]) => string;

/** What `blocked` needs to know of a row it may name: whether it is open, and which labels it carries. */
export type RowFact = { state: "OPEN" | "CLOSED"; labels: string[]; comments?: RowComment[]; body?: string };

/** One comment on a row, as `gh issue view --json comments` reads it: what the ruling check needs (`rulingOn`) and no more. */
export type RowComment = { id: string; url: string; body: string; createdAt: string };

/** Reads one row of one repository, or `null` when that repository has no such row. A read that could not be made THROWS: it is not "no such row". */
export type RowLook = (repository: string, number: number) => RowFact | null;

/** One blocker edge the port is asked to write: the row, and the row that blocks it. */
export type EdgeAttempt = { ref: ItemRef; blocker: ItemRef };
