/** The web address of a run's live terminal, and of the publish run's terminal for the runs it is posting. */
import type { ViewEntry } from "../view-types-and-filters.ts";
import type { ViewPublish } from "./publish-state.types.ts";
import { shownStatus } from "./shown-status.ts";

/**
 * The web address of the publish run's terminal, which every run that shows Publishing links on its own row: `terminalLink` with the publish
 * run's workspace and pane in place of the run's own. Null for any other run, and while the publish run has no pane yet.
 * @param template the host file's `tickets.terminal`, or null when the machine serves no terminal
 * @param entry the run
 * @param publish the board's publish run, when there is one
 */
export const publishTerminalLink = (template: string | null, entry: ViewEntry, publish: ViewPublish | undefined): string | null =>
  shownStatus(entry, publish) === "publishing" ? terminalLink(template, { ...entry, workspace: publish?.workspace, pane: publish?.pane }) : null;

/**
 * The web address of a run's live terminal: `template` (the host file's `tickets.terminal`) with the run's `{workspace}`, `{pane}` and `{key}`
 * filled in, each encoded for a URL. Null when the machine serves no terminal or the run holds no pane.
 * @param template the terminal's address template
 * @param entry the run
 */
export function terminalLink(template: string | null, entry: ViewEntry): string | null {
  if (template === null || entry.workspace === undefined || entry.pane === undefined) return null;
  const values: Readonly<Record<string, string>> = { workspace: entry.workspace, pane: entry.pane, key: entry.ticket.key };
  return template.replaceAll(/\{(workspace|pane|key)\}/g, (_, name: string) => encodeURIComponent(values[name]));
}
