// @ts-check
/** The description of a ticket, where its Decisions are, or why it cannot be read. */

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import type { Answer } from "../index.types.ts";
import { refuse } from "./refusal.ts";
import type { DescriptionRead } from "./ticket-description.types.ts";

/**
 * The ticket's description, or the refusal, which ends with `then`: 404 for a ticket the tracker lacks, 503 for a tracker that cannot be read.
 * @param source the tracker's source for tickets
 * @param key the ticket's key
 * @param then what the refusal says became of the close, by default that nothing was closed
 */
export async function descriptionOf(source: TicketSource, key: string, then = "nothing was closed"): Promise<DescriptionRead | Answer> {
  try {
    const ticket = await source.read(key);
    return ticket === null ? refuse(404, `the tracker has no ticket ${key}: ${then}`) : { description: ticket.description ?? "" };
  } catch (error) {
    return refuse(503, `could not read ${key} from the tracker (${firstLine(error)}): ${then}`);
  }
}
