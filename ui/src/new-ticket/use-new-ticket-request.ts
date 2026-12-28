import { useState } from "react";

import { writerStart } from "../../../src/ticket-mode/queue-view/board-view.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { lookAtWriterRun, openTerminalWhenReady } from "../tickets/terminal.ts";
import { bodyOf, EMPTY_FORM } from "./new-ticket-model.ts";
import type { NewTicketForm } from "./new-ticket-model.types.ts";
import type { AcceptedRuns, NewTicketRequest, PointRunTabArguments, RefuseArguments, Sending, SendInputs } from "./use-new-ticket-request.types.ts";

/** Where the request is: not sent, being sent, or refused with the server's sentence. An accepted request is a run in the strip, so the form is empty again. */
const IDLE: Sending = { phase: "idle" };

/**
 * The New ticket form and its send. It belongs to the page, not to the dialog, so closing the dialog stops nothing: a send in flight carries on, and a dialog opened again shows
 * where it is. A Grill opens a blank tab in the click, the only moment a browser allows it, and points it at the run's terminal once the run has one (a refusal closes it).
 * `accepted` takes the runs the server answered with, once the request is accepted; the form then goes back to an empty Quick, Auto request. `prefill` is the request the form starts with.
 * Text the person types while a request is sent stays, since only the form that was sent is emptied.
 * @param accepted takes the runs the server answered with, once the request is accepted.
 * @param prefill the request the form starts with, or "" for none.
 */
export function useNewTicketRequest(accepted: AcceptedRuns, prefill = ""): NewTicketRequest {
  const { client, config, connection } = useShell();
  const [form, setForm] = useState<NewTicketForm>(() => ({ ...EMPTY_FORM, request: prefill }));
  const [sending, setSending] = useState<Sending>(IDLE);
  const start = writerStart(form, { grill: config?.writerGrill === true });
  const send = () => void sendRequest({ shell: { client, config, connection }, form, start, sending, setForm, setSending, accepted });

  return { form, change: (fields) => setForm((before) => ({ ...before, ...fields })), sending, start, send };
}

async function sendRequest({ shell, form, start, sending, setForm, setSending, accepted }: SendInputs): Promise<void> {
  if (!start.enabled || sending.phase === "sending") return;
  const tab = form.mode === "grill" ? window.open("", "_blank") : null;
  setSending({ phase: "sending" });
  const answer = await shell.client.writeTickets(bodyOf(form));
  if (!answer.ok) return refuseRequest({ tab, sentence: answer.refusal, setSending });
  setForm((now) => (now === form ? EMPTY_FORM : now));
  setSending(IDLE);
  accepted(answer.data);
  pointRunTab({ tab, run: answer.data.runs.at(-1), shell });
}

function refuseRequest({ tab, sentence, setSending }: RefuseArguments): void {
  tab?.close();
  setSending({ phase: "refused", sentence });
}

function pointRunTab({ tab, run, shell }: PointRunTabArguments): void {
  if (tab === null) return;
  if (run === undefined) tab.close();
  else openTerminalWhenReady(tab, shell.connection, lookAtWriterRun(shell.client, shell.config?.terminal ?? null, run.id));
}
