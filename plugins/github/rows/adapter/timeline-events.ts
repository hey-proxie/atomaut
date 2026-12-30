/** The events an issue's timeline is, in the port's vocabulary. */

import type { ItemEvent } from "../../../../src/ticket-port/port.types.ts";
import type { FlagEventsArguments, IssueNode, TimelineNode, Vocab } from "../adapter.types.ts";
import { CHAIRMAN_PRIORITY_LABEL, flagOfLabel } from "./flags.ts";

/** The `<!-- decided-by: ... -->` line `plugins/github/wrapper/gh` appends to a comment (agent-org#486), in the same grammar, so a posted decision is never stamped twice. */
const DECIDED_BY = /<!--\s*decided-by:/;

export function eventsOf(node: IssueNode, items: TimelineNode[], vocab: Vocab): ItemEvent[] {
  const out: ItemEvent[] = [{ at: String(node.createdAt), actor: node.author?.login ?? null, kind: "item-opened" }];
  for (const item of items) out.push(...eventsOfItem(item, vocab));
  return out;
}

/** The events one timeline `item` is, in the vocabulary's `labels` and `tables`: a posted decision, a change of state or a flag added or removed; none for any other item. */
function eventsOfItem(item: TimelineNode, { labels, tables }: Vocab): ItemEvent[] {
  const at = String(item.createdAt);
  if (item.__typename === "IssueComment") return DECIDED_BY.test(String(item.body ?? "")) ? [{ at, actor: item.author?.login ?? null, kind: "decision-posted" }] : [];
  const label = String(item.label?.name ?? "");
  if (tables.stateOfLabel.has(label)) return [{ at, actor: item.actor?.login ?? null, kind: "state-changed", detail: `${tables.stateOfLabel.get(label)}${item.__typename === "LabeledEvent" ? "" : " removed"}` }];
  return flagEventsOf({ item, at, label, labels });
}

function flagEventsOf({ item, at, label, labels }: FlagEventsArguments): ItemEvent[] {
  if (label !== CHAIRMAN_PRIORITY_LABEL && flagOfLabel(label, labels) === null) return [];
  const flag = label === CHAIRMAN_PRIORITY_LABEL ? "chairman-priority" : flagOfLabel(label, labels);
  return [{ at, actor: item.actor?.login ?? null, kind: item.__typename === "LabeledEvent" ? "flag-added" : "flag-removed", detail: String(flag) }];
}
