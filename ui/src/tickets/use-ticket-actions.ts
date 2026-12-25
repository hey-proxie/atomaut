import { useState } from "react";
import { batchChoice } from "../../../src/ticket-mode/board-view/pull-status-and-notes.ts";
import type { TicketView } from "../api/types.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { lookAtWriterRun, openTerminalWhenReady } from "./terminal.ts";
import { planPatternOf } from "./tickets-model.ts";
import type { QueueOptions } from "./tickets-model.types.ts";
import type { QueueNow } from "./use-queue-now.types.ts";
import type { BatchState, Selection } from "./use-queue-state.types.ts";

/** What the page's buttons do, and what they last said. */
export type TicketActions = Readonly<{
  /** A request is out: Queue waits for its answer before it can be pressed again. */
  busy: boolean;
  /** The server's sentence for the last action it refused, or null. */
  refusal: string | null;
  clearRefusal: () => void;
  /** What the last Queue its children said, or null. */
  notice: string | null;
  queueSelected: () => void;
  queueChildren: (ticket: TicketView) => void;
  grill: (ticket: TicketView) => void;
}>;

/** What the actions read and change: the selection, the next batch, what its options come to, and how the page learns of the queue an answer gives. */
export type ActionInputs = Readonly<{ selection: Selection; batch: BatchState; options: QueueOptions; learn: QueueNow["learn"] }>;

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
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const ctx: ActionContext = { client, config, connection, queue, selection, batch, options, learn, setBusy, setRefusal, setNotice };
  return { busy, refusal, clearRefusal: () => setRefusal(null), notice, queueSelected: () => void queueSelectedTickets(ctx), queueChildren: (ticket) => void queueChildTickets(ctx, ticket), grill: (ticket) => void grillTicketRun(ctx, ticket) };
}

type Shell = ReturnType<typeof useShell>;

type ActionContext = ActionInputs & Readonly<{
  client: Shell["client"];
  config: Shell["config"];
  connection: Shell["connection"];
  queue: Shell["queue"];
  setBusy: (busy: boolean) => void;
  setRefusal: (refusal: string | null) => void;
  setNotice: (notice: string | null) => void;
}>;

async function queueSelectedTickets(ctx: ActionContext): Promise<void> {
  const sent = ctx.batch.override;
  const sentPlan = ctx.batch.planFirst;
  ctx.setBusy(true);
  const answer = await ctx.client.enqueue([...ctx.selection.selected], ctx.options.batch);
  ctx.setBusy(false);
  if (!answer.ok) return ctx.setRefusal(answer.refusal);
  ctx.setRefusal(null);
  resetBatchAfterQueue(ctx, sent, sentPlan);
  ctx.learn(answer.data);
  ctx.queue.refresh();
}

function resetBatchAfterQueue(ctx: ActionContext, sent: ActionContext["batch"]["override"], sentPlan: ActionContext["batch"]["planFirst"]): void {
  ctx.selection.clear();
  ctx.batch.setOverride((before) => (before === sent ? {} : before));
  ctx.batch.setPlanFirst((before) => (before === sentPlan ? true : before));
}

async function queueChildTickets(ctx: ActionContext, ticket: TicketView): Promise<void> {
  if (ctx.config === null) return;
  const { model, effort } = batchChoice(ctx.config.choice, ctx.batch.override);
  const plan = ctx.config.planner === true && planPatternOf(ctx.config) !== null && ctx.batch.planFirst;
  const answer = await ctx.client.enqueueChildren(ticket.key, { model, effort, plan });
  if (!answer.ok) return ctx.setRefusal(answer.refusal);
  ctx.setRefusal(null);
  ctx.setNotice(childrenSentence(ticket.key, answer.data.keys, answer.data.note));
  ctx.learn(answer.data.queue);
  ctx.queue.refresh();
}

async function grillTicketRun(ctx: ActionContext, ticket: TicketView): Promise<void> {
  const tab = window.open("", "_blank");
  const answer = await ctx.client.grillTicket(ticket.key);
  const run = answer.ok ? answer.data.runs.at(-1) : undefined;
  ctx.setRefusal(answer.ok ? null : answer.refusal);
  if (tab === null) return;
  if (run === undefined) tab.close();
  else openTerminalWhenReady(tab, ctx.connection, lookAtWriterRun(ctx.client, ctx.config?.terminal ?? null, run.id));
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
