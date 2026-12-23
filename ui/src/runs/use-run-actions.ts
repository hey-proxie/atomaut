import { useState, type Dispatch, type SetStateAction } from "react";
import { terminalTab } from "../../../src/ticket-mode/board-view/run-terminal.ts";
import { isParked, terminalLink } from "../../../src/ticket-mode/board-view/pull-status-and-notes.ts";
import type { Client } from "../api/client.ts";
import type { ConfigView, RunAction, ViewConnection } from "../api/types.ts";
import { openTerminalWhenReady, type TerminalLook } from "../tickets/terminal.ts";
import type { RunEntry } from "./runs-model.ts";

/** What a row's buttons do, and what they last said. */
export type RunActions = Readonly<{
  /** The keys of the runs whose request is out: their buttons wait for the answer. */
  busy: ReadonlySet<string>;
  /** The server's sentence for the last action it refused, or null. */
  refusal: string | null;
  clearRefusal: () => void;
  press: (entry: RunEntry, verb: RunAction) => void;
}>;

export type ActionInputs = Readonly<{ client: Client; connection: ViewConnection | null; config: ConfigView | null; refresh: () => void }>;

/**
 * Looks at a run on the queue again: its terminal link while it is live or parked, and over once it has ended with no workspace, as `ui.html`'s `ticketTerminal` does (A11-171).
 * @param client the API client that reads the queue
 * @param template the terminal's address template from the machine's config, or null for none
 * @param key the ticket key of the run to look at
 */
export const lookAtRun = (client: Client, template: string | null, key: string) => async (): Promise<TerminalLook> => {
  const answer = await client.queue();
  const run = answer.ok ? answer.data.entries.find((candidate) => candidate.ticket.key === key) : undefined;
  const live = run !== undefined && (run.phase !== "finished" || isParked(run));
  return { link: live ? terminalLink(template, run) : null, over: answer.ok && (run === undefined || (run.phase === "finished" && !isParked(run))) };
};

/**
 * A press on a row's button, as `ui.html` does it: the verb is posted to `/api/queue/<key>/<verb>` and the shell reads the queue again, so the rows and the Runs badge follow at once. The row's buttons wait
 * while its request is out. A refusal is the server's sentence, for the page's banner. Talk to it opens a blank tab in the click (the only moment a browser allows it) when the machine names a terminal, and
 * points it at the run's terminal once the queue shows one; a refused post closes the tab.
 * With no terminal or no connection there is no pane to point a tab at, so Talk only asks the board.
 * @param props the row's inputs
 * @param props.client the API client that posts the verbs
 * @param props.connection the instance the page reads, or null when there is none
 * @param props.config the instance's config, which names the machine's terminal, or null before it is read
 * @param props.refresh called after an accepted press, so the queue is read again
 */
export function useRunActions({ client, connection, config, refresh }: ActionInputs): RunActions {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [refusal, setRefusal] = useState<string | null>(null);
  const press = (entry: RunEntry, verb: RunAction) => void pressRun({ entry, verb, client, connection, config, refresh, setBusy, setRefusal });

  return { busy, refusal, clearRefusal: () => setRefusal(null), press };
}

type PressInputs = ActionInputs & {
  entry: RunEntry;
  verb: RunAction;
  setBusy: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setRefusal: Dispatch<SetStateAction<string | null>>;
};

type SettleInputs = {
  tab: Window | null;
  ok: boolean;
  client: Client;
  connection: ViewConnection | null;
  template: string | null;
  key: string;
};

const busyWith = (key: string) => (before: ReadonlySet<string>) => new Set(before).add(key);

const busyWithout = (key: string) => (before: ReadonlySet<string>) => {
  const next = new Set(before);
  next.delete(key);
  return next;
};

async function pressRun({ entry, verb, client, connection, config, refresh, setBusy, setRefusal }: PressInputs): Promise<void> {
  const key = entry.ticket.key;
  const template = config?.terminal ?? null;
  const tab = verb === "talk" && template !== null && connection !== null ? window.open("", terminalTab(entry)) : null;
  setBusy(busyWith(key));
  const answer = await client.runAction(key, verb);
  setBusy(busyWithout(key));
  setRefusal(answer.ok ? null : answer.refusal);
  if (answer.ok) refresh();
  settleTab({ tab, ok: answer.ok, client, connection, template, key });
}

function settleTab({ tab, ok, client, connection, template, key }: SettleInputs): void {
  if (tab === null || !isBlank(tab)) return;
  if (ok) openTerminalWhenReady(tab, connection, lookAtRun(client, template, key));
  else tab.close();
}

/**
 * Whether a tab is still the blank one this page opened, so one that already shows a terminal is never closed by a press that failed.
 * @param tab the tab the page opened for a press
 */
export function isBlank(tab: Window): boolean {
  try {
    return tab.location.href === "about:blank" || tab.location.href === "";
  } catch {
    return false;
  }
}
