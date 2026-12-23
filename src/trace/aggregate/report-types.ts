/** The shapes of the aggregate report's figures, shared by the modules that build them and the modules that print them. */
import type { NOT_DERIVABLE, NOT_HELD } from "./constants.ts";

export type MergedRow = { row: number; repo: string; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; pulls: number[]; };
export type Tally = { dollars: number; priced: number; unpriced: number; turns: number; tokens: number; };
export type Share = { count: number; dollars: number | typeof NOT_DERIVABLE; floor: boolean; tokens: number; unpriced: number; };
export type Split = Record<"afterChange" | "unchanged" | "unexplained", Share>;
export type RedeliveredCause = { cause: string; deferred: boolean; count: number; keys: number; medianGapMs: number | null; dollars: number | typeof NOT_DERIVABLE; floor: boolean; tokens: number; unpriced: number; split: Split; };
export type RepeatClass = { id: string; label: string; count: number; dollars: number | typeof NOT_DERIVABLE | typeof NOT_HELD; floor: boolean; tokens: number; unpriced?: number; unmeasured?: number; ms?: number; causes?: RedeliveredCause[]; split?: Split; };

/** A merged row's tracker by its Region (`row-tracker.ts`): `product` or `org`; `unclassified` when the Region was not read, or read as unreadable. */
export type TrackerClass = "product" | "org" | "unclassified";

/** The two packages that left the primary repository, and the row that moved each: `at` is that row's closing time, which the caller reads (`null` when it could not). */
export type Move = { name: string; repo: string; row: number; oldDir: string; at: number | null; };
