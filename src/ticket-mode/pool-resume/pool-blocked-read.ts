// @ts-check
/**
 * The one log line for a run that turns waiting while its pane gives no dialog (HEY-214).
 *
 * A run whose agent reads `blocked` and whose pane shows no dialog the board knows is raised as Needs you with the bare status as its reason. The journal said nothing about the pane, so the next stall of that
 * kind could not be told apart: herdr may have refused the read, or the pane may show output no reader recognises. This logs which it was, once per waiting episode, with the pane's end, redacted.
 */

import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PaneRead } from "./pool-decline.types.ts";
import { stripAnsi } from "../../lib/text/strip-ansi.ts";
import { redactForLog } from "../pane-screen/pane-redact.ts";
import { log } from "../pool/pool-state.ts";
import { DIALOG_TEXT_CHARS } from "../pane-screen/safety-prompt.ts";

/** How many of the pane's last non-blank lines the log line carries. */
export const PANE_TAIL_LINES = 20;

/**
 * Log, once as a run turns waiting, why the board has no dialog for it: herdr refused the pane read, or the pane shows none the board knows. `entry` is the run as the queue holds it before `observe` marks it
 * waiting, so a run already waiting logs nothing, and one line pairs with the `needs-you` event. A recognised dialog logs nothing here.
 *
 * @param entry the run, as the queue holds it before this pass observes it
 * @param seen the status herdr reports for its agent
 * @param read what the pane read gave, or null when the pane was not read because the agent is not sitting
 */
export function logUnreadBlock(entry: Entry, seen: string, read: PaneRead | null): void {
  if (read === null || doesEntryWait(entry) || doesShowDialog(read)) return;
  const who = entry.batch ?? entry.ticket.key;
  log(read.read === "failed" ? `${who}: its agent reads ${seen} and its pane could not be read (${read.why})` : noDialogLine(who, seen, read.pane));
}

/**
 * Whether a run is already waiting on a person, so its `needs-you` event has been raised. PURE.
 *
 * @param entry the run
 */
const doesEntryWait = (entry: Entry): boolean => entry.waiting === true;

/**
 * Whether the pane read found a dialog the board recognises, which its own module logs. PURE.
 *
 * @param read what the pane read gave
 */
const doesShowDialog = (read: PaneRead): boolean => read.read === "shown" && read.prompt !== null;

/**
 * What the log says of a pane that was read and shows no dialog. PURE.
 *
 * @param who the run's name in the log
 * @param seen the status herdr reports for its agent
 * @param pane the text of the pane
 */
function noDialogLine(who: string, seen: string, pane: string): string {
  const tail = paneTail(pane);
  return `${who}: its agent reads ${seen} and the board found no dialog on its pane; ${tail === "" ? "its pane is empty" : `its last lines: ${tail}`}`;
}

/**
 * The end of a pane as the log holds it: its last non-blank lines, ANSI stripped, joined with ` ⏎ `, redacted, and cut to {@link DIALOG_TEXT_CHARS} keeping the end. PURE.
 *
 * @param pane the text of the pane
 */
export function paneTail(pane: string): string {
  const lines = stripAnsi(pane).split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
  return redactForLog(lines.slice(-PANE_TAIL_LINES).join(" ⏎ ")).slice(-DIALOG_TEXT_CHARS);
}
