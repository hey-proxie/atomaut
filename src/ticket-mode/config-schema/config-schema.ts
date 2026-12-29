// @ts-check
/**
 * It is data only and imports no reader: the readers keep their own validation, and a key is not accepted because it is here.
 * config-schema.test.ts fails when a key a reader reads has no entry here, and when an entry names a key no reader reads.
 * A key whose name starts with an underscore is prose, read by nothing, and has no entry.
 */
import type { Applies, EditableEdit, SchemaEntry } from "./config-schema.types.ts";
import { CHOICE_ROWS } from "./config-schema-choice.ts";
import { CODE_HOST_ROWS } from "./config-schema-code-host.ts";
import { EVENT_ROWS } from "./config-schema-events.ts";
import { HOST_MACHINE_ROWS } from "./config-schema-machine.ts";
import { PROJECT_ROWS } from "./config-schema-project.ts";
import { PROVIDER_ROWS } from "./config-schema-providers.ts";
import { TICKET_CONVENTION_ROWS } from "./config-schema-ticket-conventions.ts";
import { TICKET_RUN_ROWS } from "./config-schema-ticket-runs.ts";
import { WORKER_FLAG_ROWS } from "./config-schema-worker-flags.ts";

/**
 * The in-force sentence of an editable entry, from its `applies`: what must restart before the value is read. The review of a change and the row of a key say it alike.
 * @param edit the entry's editable edit, whose unit and note the sentence names
 * @param applies when the key's value is read, which chooses the sentence
 */
export function inForceOf(edit: EditableEdit, applies: Applies): string {
  const note = edit.note === undefined ? "" : ` ${edit.note}.`;
  if (applies === "now") return `in force now.${note}`;
  if (applies === "board") return `in force after the board restarts: ticket:serve and ticket:ui.${note}`;
  if (applies === "unit") return `in force after you reinstall and restart ${edit.unit ?? "the units this machine installs"}.${note}`;
  return "not in force: the queue keeps the number of workers it already has, so change it with Workers at once";
}

/** The groups the page shows, in this order. Each entry names one. */
export const GROUPS = ["Tracker", "Code host", "Publisher", "Reviewer", "Exposure", "Conventions plugin", "Workers", "Events", "Project", "Machine"] as const;
export type Group = (typeof GROUPS)[number];

/** Every key the readers named in the header accept, in the order the page shows them. Children follow their parent. */
export const SCHEMA: readonly SchemaEntry[] = [
  ...HOST_MACHINE_ROWS, ...EVENT_ROWS, ...CODE_HOST_ROWS, ...WORKER_FLAG_ROWS, ...PROVIDER_ROWS, ...TICKET_RUN_ROWS, ...TICKET_CONVENTION_ROWS, ...PROJECT_ROWS, ...CHOICE_ROWS,
];
