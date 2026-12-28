import type { AttentionItem } from "../../mcp/needs-attention.types.ts";
import type { LINK_KINDS } from "../../plugins/contracts/tracker-records.ts";
import type { Action, Route } from "./items.ts";
import type { Offer, OperatorKind } from "./items.types.ts";

/** An item as a record names it: its kind and its subject, the ticket's key or, for an item of no ticket, what it is about (a pull request's address), or null for the board itself. */
export type ItemRef = Readonly<{ kind: string; key: string | null }>;

/** An action the board carried out, or tried: the item and the verb. */
export type Taken = ItemRef & Readonly<{ do: string }>;

/** An entry of the answer the board refused, and why; `tried` when the board's own tool was called and refused it, which counts as an attempt on the item. */
export type Refused = Taken & Readonly<{ why: string; tried: boolean }>;

/** One item routed to someone, and where. */
export type Routed = ItemRef & Readonly<{ to: "chairman" | "deciding-agent" | "filer"; why: string }>;

/**
 * How a run's session ended: `ok` (an answer that was read and checked), `unreadable` (no JSON object in the reply), `schema-mismatch` (an object that breaks the answer's shape), `timeout`, `over-budget` (`claude` stopped at
 * `maxBudgetUsd`) and `exit-nonzero` (`claude` failed). `asking` is a run that was asked and has not ended: a board that stopped meanwhile leaves it, and it still counts toward the clock and the day's runs.
 */
export type OperatorState = "asking" | "ok" | "unreadable" | "schema-mismatch" | "timeout" | "over-budget" | "exit-nonzero";

/** One run of the operator. */
export type RunRecord = Readonly<{
  at: number; model: string;
  /** The items the session was offered. */
  offered: readonly ItemRef[];
  /** The items the board routed itself, and those the model left with a route. */
  routed: readonly Routed[];
  actions: readonly Taken[];
  refused: readonly Refused[];
  state: OperatorState;
  /** What the session cost, from `claude`'s own result (`total_cost_usd`), 0 when it gave none. */
  costUsd: number;
}>;

/** Runs of the ledger, oldest first: all an older release's file holds, or those a caller asked the database for. */
export type OperatorLedger = Readonly<{ runs: readonly RunRecord[] }>;

/** One item of the operator's list: `needs_attention`'s, or `filed-unqueued`. */
export type OperatorItem = Readonly<Omit<AttentionItem, "kind"> & { kind: OperatorKind }>;

/** An {@link Offer} with its number in the order the model is given. */
export type Offered = Offer & Readonly<{ n: number }>;

/** What carrying out an answer did: the actions taken, the entries refused, the items left with a route, and the log lines to say, in order. */
export type Carried = Readonly<{ actions: Taken[]; refused: Refused[]; left: Routed[]; lines: string[] }>;

/** One entry of the answer, as the model gives it. */
export type Entry = Readonly<{ item: number; do: Action | "leave"; route?: Route; other?: string; kind?: (typeof LINK_KINDS)[number]; body?: string; why: string }>;
