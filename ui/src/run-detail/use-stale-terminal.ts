import { type MouseEvent, useMemo } from "react";

import { POLL_MS } from "../../../src/ticket-mode/board-view/reconnect.ts";
import { terminalTab } from "../../../src/ticket-mode/board-view/run-view/run-terminal.ts";
import { safeHref, terminalOpenHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { QueueView } from "../api/types.ts";
import { isBlank, lookAtRun } from "../runs/actions/use-run-actions.ts";
import type { ActionInputs } from "../runs/actions/use-run-actions.types.ts";
import type { RunEntry } from "../runs/index.types.ts";
import { openTerminalWhenReady } from "../tickets/terminal.ts";
import type { FollowClick, FollowInputs } from "./use-stale-terminal.types.ts";
/**
 * When the queue the page draws was read: the poll's own `readAt` (the shell hands the whole poll on, though its type names less), else the moment this page first drew the queue it holds, which is
 * never earlier than the read.
 * @param read the poll's view, which names when the queue was read, if it does
 * @param queue the queue the page draws
 */
export function useQueueReadAt(read: object, queue: QueueView): number {
  const drawn = useMemo(() => Date.now(), [queue]);
  return "readAt" in read && typeof read.readAt === "number" ? read.readAt : drawn;
}

/**
 * A click on the run's terminal link built from a queue older than one poll interval: the pane it names may have moved (the instance restarted since), so the click opens the tab itself, in the
 * click, the only moment a browser allows it, and points it at the link read afresh, or closes it when the run is over. A tab of that name that already shows a terminal is only pointed at the
 * fresh link, never closed. A fresh link, a browser that blocks the tab, and a click that asks for something else than this tab (a modifier or another button) follow the link as it is, as `ui.html` does.
 * @param inputs the actions' inputs
 * @param inputs.client the client that reads the run
 * @param inputs.connection the instance's connection, when there is one
 * @param inputs.config the instance's config, which names its terminal
 * @param entry the run whose terminal link is followed
 * @param readAt when the queue was read, in milliseconds
 */
export function useFollowTerminal({ client, connection, config }: ActionInputs, entry: RunEntry, readAt: number): FollowClick {
  return (event) => followTerminalClick(event, { client, connection, config, entry, readAt });
}

function followTerminalClick(event: MouseEvent, { client, connection, config, entry, readAt }: FollowInputs) {
  if (!doesOpenTabItself(event, readAt)) return;
  const tab = window.open("", terminalTab(entry));
  if (tab === null) return;
  event.preventDefault();
  const look = lookAtRun(client, config?.terminal ?? null, entry.ticket.key);
  if (openWhenBlank(tab, connection, look)) return;
  void look().then(({ link }) => {
    if (link !== null && connection !== null && safeHref(link) !== "") tab.location.href = terminalOpenHref(connection, link);
  });
}

function doesOpenTabItself(event: MouseEvent, readAt: number): boolean {
  const isPlain = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  return isPlain && Date.now() - readAt > POLL_MS;
}

function openWhenBlank(tab: Window, connection: ActionInputs["connection"], look: ReturnType<typeof lookAtRun>): boolean {
  if (!isBlank(tab)) return false;
  openTerminalWhenReady(tab, connection, look);
  return true;
}
