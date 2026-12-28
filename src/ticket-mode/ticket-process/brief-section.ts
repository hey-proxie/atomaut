// @ts-check
/** What a brief says of the processes its ticket already has (HEY-261), so the next session of the ticket knows of them */
import { appendFileSync } from "node:fs";

import { attempt, messageOf } from "../../lib/attempt.ts";
import type { ProcessesSectionOptions } from "./brief-section.types.ts";
import { recordsOf } from "./record.ts";
import type { ProcessRecord } from "./record.types.ts";
import { boardsEnd, listed, recordLine } from "./words.ts";

/** Add the section to the brief at `path` when the ticket `key`, whose files are in `ticketDirectory`, has processes, as they are at `now`. Records that cannot be read are said to be so: they must not keep the session from starting, nor pass for none. */
export function addProcessesSection(path: string, ticketDirectory: string, { key, now }: ProcessesSectionOptions): void {
  const read = attempt(() => recordsOf(ticketDirectory, key));
  if (!read.ok) appendFileSync(path, unreadableText(messageOf(read.error)));
  else if (read.value.length > 0) appendFileSync(path, processesText(read.value, now));
}

/** The section of a ticket whose processes cannot be read, for the reason `why`. PURE. */
const unreadableText = (why: string): string => `
## This ticket's processes

This ticket may have processes an earlier session started, and what is recorded of them could not be read: ${why}. Look with \`atomaut process list\` before you start one.
`;

/** The section that lists `records` as they are at `now`. PURE. */
export function processesText(records: readonly ProcessRecord[], now: number): string {
  return `
## This ticket's processes

An earlier session of this ticket started these. They are the ticket's, so a new session does not end them. Read, restart or stop one with \`atomaut process log|restart|stop <name>\`, and see how they are now with \`atomaut process list\`. Stop each one when it is no longer needed.

${records.map((record) => `- ${lineOf(record, now)}`).join("\n")}
`;
}

/** The process of `record` at `now`, with what the board last logged of this start of it when its state does not say so itself. PURE. */
function lineOf(record: ProcessRecord, now: number): string {
  const { state, note } = record;
  const failures = state.failures > 0 ? `${state.failures} failed ${state.failures === 1 ? "try" : "tries"}` : "";
  return listed(recordLine(record, boardsEnd(record) ?? state.status, now), failures, note?.begun === state.begun ? `last logged: ${note.step}` : "");
}
