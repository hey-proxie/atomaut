import { useEffect, useState } from "react";
import { ANYONE } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import { EmptyState } from "../lifecycle/EmptyState.tsx";
import { useShell } from "../shell/ShellProvider.tsx";
import type { Client } from "../api/client.ts";
import { emptyPanelOf, NO_TICKETS_TEXT } from "./tickets-model.ts";
import type { ListView } from "./use-tickets-page.ts";

/**
 * The empty panel of the chosen scope, with the board's buttons where the board draws them.
 * @param props the panel's settings
 * @param props.list the list whose chosen scope is empty
 * @param props.writer whether the board offers New ticket
 * @param props.onNewTicket opens the New ticket dialog, when the button is offered
 */
export function EmptyPanelView({ list, writer, onNewTicket }: Readonly<{ list: ListView; writer: boolean; onNewTicket?: () => void }>) {
  const { allTickets } = useShell();
  const instanceText = useInstanceEmptyText(allTickets);
  if (list.source === null) return null;
  const panel = emptyPanelOf(list.source, instanceText);
  const actions = panel.offersActions ? <EmptyPanelActions writer={writer} onNewTicket={onNewTicket} /> : undefined;
  return <EmptyState title={panel.title} text={panel.text ?? ""} {...(actions === undefined ? {} : { actions })} />;
}

function EmptyPanelActions({ writer, onNewTicket }: Readonly<{ writer: boolean; onNewTicket?: () => void }>) {
  const { chooseScope } = useShell();
  return (
    <>
      {writer ? <button type="button" className="primary primary-small" disabled={onNewTicket === undefined} onClick={onNewTicket}>New ticket</button> : null}
      <button type="button" className="ghost" onClick={() => chooseScope(ANYONE)}>Show anyone's tickets</button>
    </>
  );
}

/**
 * What the instance says when it lists no ticket at all, read once when that is the case; null until it has answered.
 * @param listed the tickets the instance lists
 */
function useInstanceEmptyText(listed: readonly unknown[]): string | null {
  const { client } = useShell();
  const [text, setText] = useState<string | null>(null);
  const needed = listed.length === 0;
  useEffect(() => {
    if (!needed) return;
    return watchEmptyText(client, setText);
  }, [client, needed]);
  return text;
}

function watchEmptyText(client: Client, setText: (text: string | null) => void): () => void {
  let live = true;
  void client.pick().then((answer) => {
    if (live) setText(answer.ok ? answer.data.empty : NO_TICKETS_TEXT);
  });
  return () => {
    live = false;
  };
}
