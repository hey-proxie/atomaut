/**
 * The row an order is about, and the tracker it is in, read from the order's cause key: how the pilot names the address a row's spare answers to.
 */
import type { StartFreshOrder } from "./spawn-seams.types.ts";
import type { RowRef } from "../../ticket-mode/seat-prompt/delivered-text.types.ts";

/**
 * The row an order is about AND THE TRACKER IT IS IN, from its `causeKey`: `engineers/ready-row-unclaimed/<row>` for the first tracker
 * (key `""`) and `engineers/ready-row-unclaimed/<key>#<row>` for another's (#4685), or `null`. A key is read as written and is NOT
 * checked against the declaration here: an undeclared one is {@link trackerRepositoryOf}'s `null`, which every reader says as "cannot
 * tell", and never the first tracker's.
 * @param order the order, whose `causeKey` names the row
 * @param order.causeKey the cause's key, which names the row and its tracker
 */
export function rowRefOfOrder(order: Pick<StartFreshOrder, "causeKey">): RowRef | null {
  const found = /\/ready-row-unclaimed\/(?:([a-z0-9-]+)#)?(\d+)$/.exec(order.causeKey);
  return found ? { key: found[1] ?? "", number: Number(found[2]) } : null;
}
