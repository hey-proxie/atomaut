// @ts-check
/** What a brief says of the processes its ticket already has (HEY-261), so the next session of the ticket knows of them */
import { appendFileSync } from "node:fs";
import { type ProcessRecord, recordsOf } from "./record.ts";
import { boardsEnd, listed, recordLine } from "./words.ts";

/** Add the section to the brief at `path` when the ticket `key`, whose files are in `ticketDir`, has processes, as they are at `now`. */
export function addProcessesSection(path: string, ticketDir: string, { key, now }: Readonly<{ key: string; now: number }>): void {
  const records = recordsOf(ticketDir, key);
  if (records.length > 0) appendFileSync(path, processesText(records, now));
}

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
