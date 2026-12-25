/**
 * The row plans of one decision: each post of the class's answer with the change to its own row, checked whole before the first row is applied, so a refusal writes nothing.
 */
import type { DecisionAction } from "../decision-run/registry.types.ts";
import type { AddPlanInput, ChangeAction, PostAction, RowPlan } from "./row-plans.types.ts";
import type { ItemRef } from "../ticket-port/port.types.ts";

const isSameItem = (a: ItemRef, b: ItemRef): boolean => a.tracker === b.tracker && a.scope === b.scope && a.id === b.id;

/**
 * One post per row and at most one change on it, every row among `named`: what `applyDecision` takes, row by row. It is checked whole, before the first row is applied, so a
 * refusal writes nothing. Anything else is `null`, and the order is the seat's: no post, two posts on one row, a change on a row with no post, or a row the class did not name.
 * @param actions the actions the class's answer turned into
 * @param named the rows the class named, the served item among them
 */
export function applicable(actions: readonly DecisionAction[], named: readonly ItemRef[]): RowPlan[] | null {
  const posts = actions.filter((action): action is PostAction => action.type === "post");
  const changes = actions.filter((action): action is ChangeAction => action.type === "change");
  if (posts.length === 0 || posts.length + changes.length !== actions.length) return null;
  const plans: RowPlan[] = [];
  for (const post of posts) {
    if (!canAddPlan({ post, changes, named, plans })) return null;
  }
  if (changes.some((action) => plans.every((plan) => !isSameItem(plan.item, action.item)))) return null;
  return plans;
}

function canAddPlan(input: Readonly<AddPlanInput>): boolean {
  if (input.named.every((item) => !isSameItem(item, input.post.item)) || input.plans.some((plan) => isSameItem(plan.item, input.post.item))) return false;
  const own = input.changes.filter((action) => isSameItem(action.item, input.post.item));
  if (own.length > 1) return false;
  input.plans.push({ item: input.post.item, kind: input.post.kind, text: input.post.text, change: own[0]?.change ?? {} });
  return true;
}
