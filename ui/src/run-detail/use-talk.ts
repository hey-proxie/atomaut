import { type Dispatch, type SetStateAction, useState } from "react";
import { terminalTab } from "../../../src/ticket-mode/board-view/run-terminal.ts";
import { openTerminalWhenReady, type TerminalLook } from "../tickets/terminal.ts";
import { isBlank, lookAtRun, type ActionInputs } from "../runs/use-run-actions.ts";
import type { RunEntry } from "../runs/runs-model.ts";
import type { Answer } from "../api/answer.types.ts";
import type { QueueView } from "../api/types.ts";

/** What the banner says when herdr could not be opened, and what to do. The first is the words `board-view.ts` already uses for Grill. */
export const NO_TERMINAL = "Talk to it needs a terminal: name tickets.terminal in the host file";
export const TAB_BLOCKED = "The browser blocked the new tab: allow pop-ups for this page, then press Talk to it again";
export const RUN_ENDED = "herdr did not open this run's session: the run ended before it had one. Retry queues it again";

/** What a press of Talk to it does, and what it last said. */
export type Talk = Readonly<{
  /** True while the request is out: the header's buttons wait for the answer. */
  busy: boolean;
  /** What to do about herdr not opening, or the server's sentence for a refused press; null when there is nothing to say. */
  problem: string | null;
  clear: () => void;
  press: (entry: RunEntry) => void;
}>;

/**
 * `look`, which also says when it sees the run over: the run ended before it had a pane, so herdr will never open.
 * @param look reads the run's terminal state
 * @param onOver called once the run is seen over
 */
const noticingOver = (look: () => Promise<TerminalLook>, onOver: () => void) => async (): Promise<TerminalLook> => {
  const seen = await look();
  if (seen.over) onOver();
  return seen;
};

/**
 * A press of the `talk` verb, as the Runs page does it (a blank tab opened in the click, the verb posted, the tab pointed at the run's terminal once it has a pane) with the four ways herdr fails to open said in the page's banner:
 * the machine names no terminal (the verb is still posted, with no tab), the browser refuses the tab (nothing is posted, so a second press starts from the beginning), the server refuses the post (its sentence, and the blank tab is closed),
 * and the run ends before it has a pane (the tab closes, and the banner says so). A tab that already shows the terminal, from a second press, is left where it is.
 * @param props what a press of Talk to it needs
 * @param props.client the instance's client, which posts the verb
 * @param props.connection the connection the page reads, or null when there is none
 * @param props.config the config that names the terminal
 * @param props.refresh reads the run again after the verb is accepted
 */
export function useTalk({ client, connection, config, refresh }: ActionInputs): Talk {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return {
    busy,
    problem,
    clear: () => setProblem(null),
    press: (entry) => void pressTalk({ client, connection, config, refresh, entry, setBusy, setProblem }),
  };
}

type TalkPress = ActionInputs & Readonly<{ entry: RunEntry; setBusy: Dispatch<SetStateAction<boolean>>; setProblem: Dispatch<SetStateAction<string | null>> }>;

async function pressTalk(press: TalkPress): Promise<void> {
  const { opens, tab } = openTalkTab(press);
  if (opens && tab === null) {
    press.setProblem(TAB_BLOCKED);
    return;
  }
  press.setBusy(true);
  const answer = await press.client.runAction(press.entry.ticket.key, "talk");
  press.setBusy(false);
  answeredTalk(press, answer, tab);
}

function openTalkTab({ config, connection, entry }: TalkPress): Readonly<{ opens: boolean; tab: Window | null }> {
  const template = config?.terminal ?? null;
  const opens = template !== null && connection !== null;
  return { opens, tab: opens ? window.open("", terminalTab(entry)) : null };
}

function answeredTalk(press: TalkPress, answer: Answer<QueueView>, tab: Window | null): void {
  const { client, connection, config, refresh, entry, setProblem } = press;
  if (!answer.ok) {
    setProblem(answer.refusal);
    return closeIfBlank(tab);
  }
  refresh();
  setProblem(tab === null ? NO_TERMINAL : null);
  if (tab !== null && isBlank(tab)) openTerminalWhenReady(tab, connection, noticingOver(lookAtRun(client, config?.terminal ?? null, entry.ticket.key), () => setProblem(RUN_ENDED)));
}

/**
 * Closes `tab` only while it is blank: one that has gone somewhere is the person's to close.
 * @param tab the tab opened for the press, or null when none was
 */
function closeIfBlank(tab: Window | null): void {
  if (tab !== null && isBlank(tab)) tab.close();
}
