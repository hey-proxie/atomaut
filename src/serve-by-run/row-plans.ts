/**
 * The row plans of one decision: each post of the class's answer with the change to its own row, checked whole before the first row is applied, so a refusal writes nothing.
 */
import type { DecisionAction } from "../decision-run/registry.types.ts";
import type { ItemRef, StateChange } from "../ticket-port/port.ts";

/** One row's decision: its post, and the change to that row's own state (`{}` for none). What `applyDecision` takes, once per row. */
export type RowPlan = Readonly<{ item: ItemRef; kind: string; text: string; change: StateChange }>;

const sameItem = (a: ItemRef, b: ItemRef): boolean => a.tracker === b.tracker && a.scope === b.scope && a.id === b.id;

/**
 * One post per row and at most one change on it, every row among `named`: what `applyDecision` takes, row by row. It is checked whole, before the first row is applied, so a
 * refusal writes nothing. Anything else is `null`, and the order is the seat's: no post, two posts on one row, a change on a row with no post, or a row the class did not name.
 * @param actions the actions the class's answer turned into
 * @param named the rows the class named, the served item among them
 */
export function applicable(actions: readonly DecisionAction[], named: readonly ItemRef[]): RowPlan[] | null {
  const posts = actions.filter((action): action is Extract<DecisionAction, { type: "post" }> => action.type === "post");
  const changes = actions.filter((action): action is Extract<DecisionAction, { type: "change" }> => action.type === "change");
  if (posts.length === 0 || posts.length + changes.length !== actions.length) return null;
  const plans: RowPlan[] = [];
  for (const post of posts) {
    if (!addPlanIfApplicable({ post, changes, named, plans })) return null;
  }
  if (changes.some((action) => !plans.some((plan) => sameItem(plan.item, action.item)))) return null;
  return plans;
}

function addPlanIfApplicable(input: Readonly<{ post: Extract<DecisionAction, { type: "post" }>; changes: readonly Extract<DecisionAction, { type: "change" }>[]; named: readonly ItemRef[]; plans: RowPlan[] }>): boolean {
  if (!input.named.some((item) => sameItem(item, input.post.item)) || input.plans.some((plan) => sameItem(plan.item, input.post.item))) return false;
  const own = input.changes.filter((action) => sameItem(action.item, input.post.item));
  if (own.length > 1) return false;
  input.plans.push({ item: input.post.item, kind: input.post.kind, text: input.post.text, change: own[0]?.change ?? {} });
  return true;
}
