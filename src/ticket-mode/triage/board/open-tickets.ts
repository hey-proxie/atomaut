// @ts-check
/**
 * The open tickets a run of the board is shown (HEY-675), for duplicates and so that no group is filed for work a ticket already covers.
 */
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { OpenTicket } from "../triage.types.ts";

/**
 * Those the Pick view lists, and those not started that carry the instance's `label`, each once. THROWS when the tracker cannot be asked.
 * @param source the tracker
 * @param label the instance's ticket label, or null when it names none
 */
export async function openTicketsOf(source: Pick<TicketSource, "assigned" | "labelled">, label: string | null): Promise<OpenTicket[]> {
  const [assigned, labelled] = await Promise.all([source.assigned(), label === null ? [] : source.labelled?.(label) ?? []]);
  return new Map([...assigned, ...labelled].map(({ key, title }) => [key, { key, title }])).values().toArray();
}
