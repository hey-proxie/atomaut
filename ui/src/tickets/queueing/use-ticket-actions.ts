import { useState } from "react";

import { batchChoice } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/pick-and-queue-labels.ts";
import type { TicketView } from "../../api/types.ts";
import { useShell } from "../../shell/ShellProvider.tsx";
import { lookAtWriterRun, openTerminalWhenReady } from "../terminal.ts";
import { planPatternOf } from "../tickets-model.ts";
import type { ActionContext, ActionInputs, TicketActions } from "./use-ticket-actions.types.ts";

/**
 * Queue, Queue its children and Grill, as `ui.html` does them. A refused action is the server's sentence, shown in the page's banner; an accepted one refreshes the queue poll, so
 * the rows and the Runs badge update at once, and the queue the server answered with is kept until the poll has caught up (`useQueueNow`). Queue clears the selection, and puts the batch
 * back on the default unless it was changed while the request was out. Grill opens its tab in the click, the only moment a browser allows it, and points it at the run's terminal once the run has one.
 * @param inputs the selection, the next batch, its options, and the queue's learn call
 * @param inputs.selection the selected tickets
 * @param inputs.batch the next batch and its plan setting
 * @param inputs.options the batch's queue options
 * @param inputs.learn takes the queue an answer gives
 */
export function useTicketActions({ selection, batch, options, learn }: ActionInputs): TicketActions {
  const { client, config, connection, queue } = useShell();
  const [isBusy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const context: ActionContext = { client, config, connection, queue, selection, batch, options, learn, setBusy, setRefusal, setNotice };
  return { busy: isBusy, refusal, clearRefusal: () => setRefusal(null), notice, queueSelected: () => void queueSelectedTickets(context), queueChildren: (ticket) => void queueChildTickets(context, ticket), grill: (ticket) => void grillTicketRun(context, ticket) };
}

async function queueSelectedTickets(context: ActionContext): Promise<void> {
  const sent = context.batch.override;
  const sentPlan = context.batch.planFirst;
  context.setBusy(true);
  const answer = await context.client.enqueue([...context.selection.selected], context.options.batch);
  context.setBusy(false);
  if (!answer.ok) return context.setRefusal(answer.refusal);
  context.setRefusal(null);
  resetBatchAfterQueue(context, sent, sentPlan);
  context.learn(answer.data);
  context.queue.refresh();
}

function resetBatchAfterQueue(context: ActionContext, sent: ActionContext["batch"]["override"], sentPlan: ActionContext["batch"]["planFirst"]): void {
  context.selection.clear();
  context.batch.setOverride((before) => (before === sent ? {} : before));
  context.batch.setPlanFirst((before) => (before === sentPlan ? true : before));
}

async function queueChildTickets(context: ActionContext, ticket: TicketView): Promise<void> {
  if (context.config === null) return;
  const { model, effort } = batchChoice(context.config.choice, context.batch.override);
  const plan = context.config.planner === true && planPatternOf(context.config) !== null && context.batch.planFirst;
  const answer = await context.client.enqueueChildren(ticket.key, { model, effort, plan });
  if (!answer.ok) return context.setRefusal(answer.refusal);
  context.setRefusal(null);
  context.setNotice(childrenSentence(ticket.key, answer.data.keys, answer.data.note));
  context.learn(answer.data.queue);
  context.queue.refresh();
}

async function grillTicketRun(context: ActionContext, ticket: TicketView): Promise<void> {
  const tab = window.open("", "_blank");
  const answer = await context.client.grillTicket(ticket.key);
  const run = answer.ok ? answer.data.runs.at(-1) : undefined;
  context.setRefusal(answer.ok ? null : answer.refusal);
  if (tab === null) return;
  if (run === undefined) tab.close();
  else openTerminalWhenReady(tab, context.connection, lookAtWriterRun(context.client, context.config?.terminal ?? null, run.id));
}

/**
 * The sentence a Queue its children answers with: what was queued, and the note on any it left out or ordered by identifier.
 * @param key the ticket whose children were queued
 * @param queued the keys that were queued
 * @param note the note on any child left out or ordered by identifier, or null
 */
export function childrenSentence(key: string, queued: readonly string[], note: string | null): string {
  const sentence = queued.length === 0 ? `None of ${key}'s sub-issues could be queued.` : `Queued ${key}'s children: ${queued.join(", ")}.`;
  return note === null || note === "" ? sentence : `${sentence} Note: ${note}.`;
}
