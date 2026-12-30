/**
 * What of the handoff queue rides in one wake: the orders for each target, batched into one delivery whose text says what it carries. Which FYIs go with a real order is `handoff-batch/fyi-fold.ts`'s,
 * and how many orders fit in an argument is `handoff-batch/fitting.ts`'s.
 *
 * This file imports no row-mode module, so the liaison's early delivery (`seat-drain.ts`) reaches none.
 *
 * @module
 */

import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import { CONTEXT_PLACEHOLDER } from "./delivered-text.ts";
import type { BatchableHandoff, BatchBudget, BatchedEntry, BatchedPromptArguments, DecisionDeclared, HandoffBatch, HandoffBatchOptions, HandoffOrderInput,SessionKeyed } from "./handoff-batch.types.ts";
import { fitBatch, orderHeading,targetLabelBytes } from "./handoff-batch/fitting.ts";
import { declaresDecision,waitedFor } from "./handoff-queue.ts";

/**
 * How many bytes one delivery carries, measured on what reaches `execFileSync`, not on what the senders wrote.
 *
 * It is half the kernel's ceiling (`PROMPT_ARG_MAX` in `wake/session-endings.ts`) on purpose: a batch of one enormous order is taken anyway, so the budget has to leave room under the ceiling. It counts bytes, since a prompt full of em dashes has fewer characters than bytes, and it is about as much as a session can read in one turn; the rest is the next tick's delivery.
 */
export const HANDOFF_BATCH_BYTES = 64 * 1024;

/**
 * How many order numbers the header lists before it says "and N more".
 *
 * The list rides inside `BATCH_WRAPPER_BYTES`'s fixed reserve, so it must not grow with a batch that can hold over a thousand orders.
 */
export const MAX_LISTED_DECISIONS = 40;

/**
 * One delivery per target, whose body is every order that fits.
 *
 * A delivery marks its session working and clears its context first, so a per-order loop would reach one order per tick and erase the context the first one created before the session answered it. The batch is therefore the unit: `held` is what did not fit, not what was dropped, and nothing leaves the queue until herdr has accepted the batch carrying it (`deliverHandoffs`), with the ids it covers, since the drop is keyed on them. A single order keeps its own wording and id, so its log line stays one an operator can grep back to the queue. The roster is here for the budget, not the routing: `deliver` still picks the engineer, and `targetLabelBytes` sizes the widest name it could pick.
 *
 * @param handoffs the queued orders
 * @param options the clock, the byte budget and the engineers' labels
 * @param options.now the time, which ages each order
 * @param options.budget the bytes one delivery may carry
 * @param options.roster the labels of the engineers pool
 */
export function handoffBatches(handoffs: readonly BatchableHandoff[],
  { now = Date.now(), budget = HANDOFF_BATCH_BYTES, roster = [] }: HandoffBatchOptions = {}): HandoffBatch[] {
  return groupBySession(handoffs).values().map((forSession) => batchForSession(forSession, { now, budget, roster })).toArray();
}

function groupBySession<T extends SessionKeyed>(handoffs: readonly T[]): Map<string, T[]> {
  const bySession = new Map<string, T[]>();
  for (const h of handoffs) bySession.set(h.session, [...(bySession.get(h.session) ?? []), h]);
  return bySession;
}

function batchForSession(forSession: BatchableHandoff[], { now, budget, roster }: BatchBudget) {
  const { take, held } = fitBatch(forSession, budget, { now, labelBytes: targetLabelBytes(forSession[0].session, roster) });
  if (take.length === 1 && held.length === 0) {
    return { ...handoffOrder(take[0], now), ids: [take[0].id] };
  }
  return { ...batchedOrder(take, held, now), ids: take.map((h) => h.id) };
}

/**
 * The batch body: the header that explains why it is a batch, then every order, oldest first.
 *
 * The header is not decoration: a session handed many reports in one turn would otherwise read them as one message from one sender, when they come from several senders over a long period and some are already settled. One re-sent order spares the whole batch the clear, which would wipe the context the re-send exists to keep. The cause names the batch rather than one order's id, since naming one would read as the others having gone elsewhere.
 *
 * @param take the orders this batch carries, oldest first
 * @param held the orders that did not fit
 * @param now the time, for how long the oldest has waited
 */
function batchedOrder(take: readonly BatchedEntry[], held: readonly unknown[], now: number) {
  const body = take.map((h, i) => `${orderHeading({ order: h, index: i, total: take.length, now })}${h.prompt}`).join("\n\n");
  return {
    session: take[0].session,
    ...(take.some((h) => h.resume === true) && { resume: true }),
    causeKey: `handoff/${take[0].session}/batch-of-${take.length}`,
    prompt: batchedPrompt({ take, held, now, body }),
  };
}

function batchedPrompt({ take, held, now, body }: BatchedPromptArguments): string {
  const oldest = waitedFor(Math.max(...take.map((h) => now - Number(h.queuedAt ?? now)), 0));
  return `${take.length} ORDERS WERE QUEUED FOR YOU AND ARRIVE TOGETHER, oldest first; the oldest has `
    + `waited ${oldest}. \`prompt:session\` could not deliver any of them when they were written, `
    + "because you were mid-turn each time, so the gate held them until you were between tasks.\n"
    + `${decisionHeader(take)}\n`
    + oneWakeNote()
    + heldNote(held)
    + `\n\n${body}`;
}

function oneWakeNote(): string {
  return `THIS IS ONE WAKE CARRYING MANY REPORTS, NOT MANY WAKES: ${CONTEXT_PLACEHOLDER} Sending them one at a time `
    + "would pay that again for each (#1966, #2102, #3440).\n"
    + "They are from several senders and were written over the whole period above. RE-READ WHAT THEY "
    + "NAME BEFORE ACTING: some will already be settled, and the row, the PR and the API are the "
    + "state -- not this message.";
}

function heldNote(held: readonly unknown[]): string {
  return held.length > 0 ? `\n${held.length} further order(s) for you did not fit in one delivery and `
    + "are STILL QUEUED; the next tick brings them. Nothing has been dropped." : "";
}

/**
 * Lists which of these orders their senders declared as asking for an answer, the line a reader triages by.
 *
 * Senders declare it, since a classifier on the opening line would demote exactly the orders that need an answer. The numbers are those of the headings below, because a list a reader must translate is one they will not use. With none declared it says so, since printing nothing would look the same as a queue whose senders had never heard of the flag.
 *
 * @param take the orders the batch carries, oldest first
 */
export function decisionHeader(take: readonly DecisionDeclared[]): string {
  const numbers = take.map((_, i) => i + 1).filter((number) => declaresDecision(take[number - 1]));
  if (numbers.length === 0) return noDecisionsDeclared(take.length);
  const listed = numbers.slice(0, MAX_LISTED_DECISIONS).map((n) => `ORDER ${n}`).join(", ");
  const more = numbers.length > MAX_LISTED_DECISIONS
    ? `, and ${numbers.length - MAX_LISTED_DECISIONS} more (each is tagged (DECISION) at its own heading)` : "";
  return `DECISIONS DECLARED: ${numbers.length} of ${take.length} orders ask you for an answer -- ${listed}`
    + `${more}. Read those first. The rest are FYI, or gave no flag and are counted as FYI.`;
}

function noDecisionsDeclared(count: number): string {
  return `DECISIONS DECLARED: none of these ${count} orders. A sender that gave no flag is counted `
    + "as FYI, so this is what was DECLARED, not proof that nothing here asks -- an ask that belongs to "
    + `a row is on that row's \`${ANSWER_PREFIX}\` label.`;
}

/**
 * A queued order as `deliver` takes one, and the text says it waited.
 *
 * The head it names may have moved, and `update-branch` invalidates a verdict sha, so a stale order must not be handed over as if fresh: that would trade one invisible failure for another.
 *
 * @param handoff the queued order
 * @param handoff.id the order's id, which its drop is keyed on
 * @param handoff.session the label of the seat it is for
 * @param handoff.prompt the order's authored text
 * @param handoff.queuedAt when it was queued, in milliseconds
 * @param handoff.resume whether it re-sends an order a restart killed
 * @param now the time, for how long it has waited
 */
export function handoffOrder(handoff: HandoffOrderInput, now: number = Date.now()) {
  const waited = waitedFor(now - Number(handoff.queuedAt ?? now));
  return {
    session: handoff.session,
    causeKey: handoff.id,
    ...(handoff.resume === true && { resume: true }),
    prompt: `${handoff.prompt}\n\n(Queued ${waited} ago: \`prompt:session\` could not deliver `
      + "this when it was written, because you were mid-turn, so the gate held it until you were between "
      + "tasks. Re-read anything it names -- a head may have moved since.)",
  };
}
