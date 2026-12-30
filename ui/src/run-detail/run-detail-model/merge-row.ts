import { publishTerminalLink } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/terminal-links.ts";
import { openPulls, pullsOf } from "../../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { safeHref, terminalOpenHref } from "../../../../src/ticket-mode/queue-view/board-view.ts";
import type { QueueView } from "../../api/types.ts";
import { PUBLISH_MERGE_NOTE,PUBLISHED_MERGE_NOTE, PUBLISHING_MERGE_NOTE } from "../../runs/actions/publish-model.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { boardOf } from "./board.ts";
import type { MergeMachine, MergeRow, ReadyPull } from "./merge-row.types.ts";

/** The sentence beside the Ready board's button on a machine with no publisher. */
const MERGE_NOTE = "A person merges. Nothing is published from here.";

/**
 * The merge row of a board, or null for a board that has none. On the Ready board a machine with a publisher says what Publish does, and any other says nothing is published from here; the Publishing and Published
 * boards follow the run's status, so they say the same on every machine. PURE.
 * @param entry the run whose merge row is drawn
 * @param queue the queue the shell read, for its publish run and its entries
 * @param machine what the page knows of the machine that decides the merge row
 */
export function mergeRowOf(entry: RunEntry, queue: QueueView, machine: MergeMachine): MergeRow | null {
  const open = readyPullOf(entry);
  switch (boardOf(entry, queue)) {
    case "ready": { return { terminalHref: null, open, messageHref: null, note: machine.publishes ? PUBLISH_MERGE_NOTE : MERGE_NOTE }; }
    case "publishing": { return { terminalHref: publishTerminalHref(entry, queue, machine), open, messageHref: null, note: PUBLISHING_MERGE_NOTE }; }
    case "published": { return { terminalHref: null, open, messageHref: safeHref(entry.published?.link ?? "") || null, note: PUBLISHED_MERGE_NOTE }; }
    default: { return null; }
  }
}

/**
 * The address of the publish run's session, opened through the instance's connection, or null: the run is not being published, the publish run has no pane yet, the machine names no terminal, or the address is not safe to link.
 * @param entry the run being published
 * @param queue the queue the shell read, for its publish run
 * @param machine what the page knows of the machine that decides the merge row
 * @param machine.terminal the terminal the machine names
 * @param machine.connection the instance the link opens on
 */
function publishTerminalHref(entry: RunEntry, queue: QueueView, { terminal, connection }: MergeMachine): string | null {
  const link = publishTerminalLink(terminal, entry, queue.publish);
  return link === null || connection === null || safeHref(link) === "" ? null : terminalOpenHref(connection, link);
}

/**
 * The pull request the Ready board's button opens: the run's first open one, else its first, with the address safe to link. Null when it has none or its address is not http or https. PURE.
 * @param entry the run whose pull request is opened
 */
export function readyPullOf(entry: RunEntry): ReadyPull | null {
  const [first] = openPulls(entry).length > 0 ? openPulls(entry) : pullsOf(entry);
  if (first === undefined || safeHref(first.url) === "") return null;
  return { href: first.url, label: `Open #${first.url.split("/").pop() ?? ""} on GitHub` };
}
