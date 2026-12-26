import type { DecisionAction } from "../decision-run/registry.types.ts";
import type { ItemRef } from "../ticket-port/port.ts";
import type { StateChange } from "../ticket-port/port.types.ts";

/** One row's decision: its post, and the change to that row's own state (`{}` for none). What `applyDecision` takes, once per row. */
export type RowPlan = Readonly<{ item: ItemRef; kind: string; text: string; change: StateChange }>;
/** The post action of a decision. */
export type PostAction = Extract<DecisionAction, { type: "post" }>;
/** The change action of a decision. */
export type ChangeAction = Extract<DecisionAction, { type: "change" }>;

/** What adding one row's plan reads: the post, the changes, the named rows and the plans so far. */
export type AddPlanInput = { post: PostAction; changes: readonly ChangeAction[]; named: readonly ItemRef[]; plans: RowPlan[] };
