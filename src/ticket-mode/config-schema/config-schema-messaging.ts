// @ts-check
/**
 * The settings row of `tickets.messaging` (HEY-102): the messaging of a ticket-only host, in the order `config-schema.ts` lists the `tickets` block's rows.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

/** The row of a ticket-only host's messaging, spread into the schema where the `tickets` block's other rows are. */
export const MESSAGING_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.messaging", file: "host.json", group: "Machine", type: "object: provider, enabled and the provider's own settings", absent: "unset", default: null,
    explanation: "The messaging of a ticket-only host, which has no project to hold a messaging key: the same keys as a project's messaging, with the same refusals (liveDelivery, speak and the voice settings), except milestones. Written by `atomaut plugin install voice`; the listener reads it when it starts. A host with a project sets messaging in its project.json and refuses this key.",
    breaks: "A setting the provider refuses, or a key it does not know, is refused by name where messaging is read. On a ticket-only host with none, messaging:listen refuses and says where messaging is set.", edit: { editable: false, why: "written by `atomaut plugin`; the listener reads it when it starts" } },
];
