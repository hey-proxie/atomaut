import type { NOT_DERIVABLE, NOT_HELD } from "./constants.ts";

/** A row merged in the primary repository, with the pull requests that closed it. */
export type MergedRow = { row: number; repo: string; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; pulls: number[]; };

/** The dollars, priced and unpriced turns, and tokens of a set of turns. */
export type Tally = { dollars: number; priced: number; unpriced: number; turns: number; tokens: number; };

/** One share of a split: its count, dollars (or not derivable), floor flag, tokens and unpriced turns. */
export type Share = { count: number; dollars: number | typeof NOT_DERIVABLE; floor: boolean; tokens: number; unpriced: number; };

/** The shares of a set of redelivered wakes: after a change, unchanged, or unexplained. */
export type Split = Record<"afterChange" | "unchanged" | "unexplained", Share>;

/** A cause that wakes a session again for the same row, with its cost and its split. */
export type RedeliveredCause = { cause: string; deferred: boolean; count: number; keys: number; medianGapMs: number | null; dollars: number | typeof NOT_DERIVABLE; floor: boolean; tokens: number; unpriced: number; split: Split; };

/** A class of repeated wakes, with its label, cost and the causes that make it up. */
export type RepeatClass = { id: string; label: string; count: number; dollars: number | typeof NOT_DERIVABLE | typeof NOT_HELD; floor: boolean; tokens: number; unpriced?: number; unmeasured?: number; ms?: number; causes?: RedeliveredCause[]; split?: Split; };

/** A merged row's tracker by its Region (`row-tracker.ts`): `product` or `org`; `unclassified` when the Region was not read, or read as unreadable. */
export type TrackerClass = "product" | "org" | "unclassified";

/** The two packages that left the primary repository, and the row that moved each: `at` is that row's closing time, which the caller reads (`null` when it could not). */
export type Move = { name: string; repo: string; row: number; oldDir: string; at: number | null; };

/** The store's first transcript time, and why it is known: `from` is null when it is unknown. */
export type HeldWindow = { from: number | null; basis: string; };
