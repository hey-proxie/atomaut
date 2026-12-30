// @ts-check
/** module: the refusal of a write that names a ticket the tracker does not have or cannot read */
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import type { Answer } from "../index.types.ts";
import { refuse } from "./request-checks.ts";

/**
 * The refusal when the tracker lacks `key`, or null when it has it: the refusal (404 for no ticket, 503 for a tracker that cannot be read).
 * @param source the tracker's source, through which the ticket is read
 * @param key the ticket's key
 * @param then what the refusal says was not done, such as nothing was filed
 */
export async function refusalIfMissing(source: TicketSource, key: string, then: string): Promise<Answer | null> {
  try {
    return (await source.read(key)) === null ? refuse(404, `the tracker has no ticket ${key}: ${then}`) : null;
  } catch (error) {
    return refuse(503, `could not read ${key} from the tracker (${firstLine(error)}): ${then}`);
  }
}
