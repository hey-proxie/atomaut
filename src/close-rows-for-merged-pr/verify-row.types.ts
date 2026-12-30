import type { UnfinishableItem } from "../specs/unsplit-done-when.types.ts";
import type { LiveCheckItem } from "../specs/unsplit-done-when/live-checks.types.ts";

/** An item a verify row takes: a `future-time` item or a `live-check` one. */
export type ReadingItem = LiveCheckItem | (UnfinishableItem & { kind: "future-time"; });
/** An item that reads like a reading but is not one a verify row can take: a seat's act or another row's outcome. */
export type DeclinedItem = { text: string; kind: "seat-act" | "row-outcome"; evidence: string; };

/** An item the build's `Closes: none` reason left: a cited Done-when item, or the reason itself. `evidence` is empty: nothing classified it. */
export type LeftoverItem = { text: string; kind: "leftover"; evidence: string; rows: number[]; };

/** A closed build row, as the verify row is planned from it. */
export type BuildRow = { number: number; title: string; body: string; labels: string[]; milestone: string | null; parent: number | null; };
/** The verify row a build files: its title, body, labels, and the waits and items it carries. */
export type VerifyPlan = {
  title: string; body: string; labels: string[]; milestone: string | null; parent: number | null;
  /** The build the row waits on; `null` for a leftover row, whose build closed with the act that filed it. */
  blockedBy: number | null;
  /** `null` when no item names a time this could place: a leftover row is then readable at once. A reading row always has one. */
  notBefore: string | null;
  /** The first item; `items` is every one the row carries. */
  item: ReadingItem | LeftoverItem; items: (ReadingItem | LeftoverItem)[];
};
/** The reads and writes the verify-row act makes against the tracker. */
export type VerifyEffects = {
  /** The verify row already filed for this build, `null` when the search ANSWERED none; throws when it could not be read. */
  findExisting: (build: BuildRow) => number | null;
  create: (plan: VerifyPlan) => number;
  blockBy: (child: number, build: number) => void;
  addSubIssue: (child: number, parent: number) => void;
  /** `null` when boarded, else why not. */
  board: (child: number) => string | null;
};
/** The act was refused: the reason is said beside the build. */
export type VerifyFailure = { kind: "failed"; reason: string };
/** What the verify-row act ended with. */
export type VerifyOutcome =
  VerifyFailure | { kind: "none"; declined?: DeclinedItem[] } | { kind: "already"; number: number } | { kind: "filed"; number: number; plan: VerifyPlan; problems: string[]; declined?: DeclinedItem[] };
/** The pull request that merged a build, and when. */
export type MergeContext = { pr: string; mergedAt: string; };
/** The merge a reading is planned from, and the instant its items are read at, the merge's by default. */
export type PlanContext = MergeContext & { now?: Date; };
/** The merge a leftover row is planned from, and the reason its `Closes: none` gave. */
export type LeftoverContext = MergeContext & { reason: string; };
/** A reading's `Not-before:` stamp, and whether it was placed from the item's own words. */
export type StampedWait = { stamp: string; placed: boolean; };
/** The declined items a close reports with its outcome, when there are any. */
export type DeclinedSaid = { declined?: DeclinedItem[] };
/** The verify row already filed for the build (`existing`, `null` for none), or the failed read. */
export type FindExistingResult = VerifyFailure | { existing: number | null };
/** The verify row created, or the failed create. */
export type CreateResult = VerifyFailure | { child: number };
/** The instant of a value, in milliseconds, for comparing values by when they happened. */
export type TimeOf<T> = (value: T) => number;
/** One step of linking a new verify row; a string names what refused it. */
export type LinkStep = () => string | null;
/** The closed build, the verify row to file, the reads and writes the act makes, and the declined items. */
export type FilePlanOptions = { build: BuildRow; plan: VerifyPlan; effects: VerifyEffects; said: DeclinedSaid; };
/** The closed build and the reads and writes the act makes. */
export type FindExistingOptions = { build: BuildRow; effects: VerifyEffects; };
/** The verify row to create and the reads and writes the act makes. */
export type CreateOptions = { plan: VerifyPlan; effects: VerifyEffects; };
/** The verify row linked, the plan it was made from, and the reads and writes the act makes. */
export type LinkOptions = { child: number; plan: VerifyPlan; effects: VerifyEffects; };
/** The items, the `Not-before:` stamp and the reading that could not be placed, for a verify row's body. */
export type VerifyBodyOptions = { items: ReadingItem[]; notBefore: string; unplaced: ReadingItem | null; pr: string; };
/** The items, the `Not-before:` stamp and the reason, for a leftover row's body. */
export type LeftoverBodyOptions = { items: string[]; notBefore: string | null; reason: string; pr: string; };
