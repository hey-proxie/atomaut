import type { AttentionKind } from "../../mcp/attention/attention-kinds.ts";
import type { Offered, OperatorItem, OperatorLedger, Routed } from "./index.types.ts";
import type { Action } from "./items.ts";

/** What the operator is offered besides `needs_attention`'s kinds: a ticket the board filed that is open, off the board and unqueued. */
export type OperatorKind = AttentionKind | "filed-unqueued";

/** One item offered to the model: the item, the actions the board allows for it, and the pull requests `rerun` and `rebase` apply to. */
export type Offer = Readonly<{ item: OperatorItem; allowed: readonly Action[]; pulls: readonly string[] }>;

/** What the sort made of the list. */
export type Sorted = Readonly<{ offered: readonly Offered[]; routed: readonly Routed[] }>;

/** What the sort needs beyond the list: the pull requests an item's `rerun` applies to, and whether a pull request was opened by a dependency bot. */
export type Sorting = Readonly<{
  ledger: OperatorLedger; now: number;
  /** The open pull requests with a red check of the run of `key`. */
  redPullsOf: (key: string) => readonly string[];
  /** Whether the pull request at `url` was opened by a dependency bot: false when that cannot be read. */
  isBotPull: (url: string) => Promise<boolean>;
}>;

/** What the sort made of one item: an offer, a route, or neither (it waits, or the board's machinery has it). */
export type Verdict = Readonly<{ offer?: Offer; route?: Routed }>;

/** What the allowed actions of an item depend on beyond its kind: whether its target is a dependency bot's pull request, and how many red pull requests its run has. */
export type Context = Readonly<{ botPull: boolean; redPulls: number }>;
