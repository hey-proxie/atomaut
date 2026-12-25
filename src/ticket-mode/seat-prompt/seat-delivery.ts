/**
 * Delivery to one standing seat (HEY-129): the tick's delivery of queued orders, for a seat that needs none of its routing, spawning or re-points. The
 * seat is there and between tasks and has allowance, or nothing is typed; its window is kept or cleared by the same rule; and an order leaves the queue
 * only once herdr has accepted the prompt that carries it.
 *
 * `promptable` moved here, unchanged, from `prompt-session.ts`, and `NO_CLEAR_NOTE`, `wakeIdOf` and `AGENT_ABSENT` from `wake/fyi-queue.ts`. Both import
 * them back.
 *
 * @module
 */

import { readBlockingRecord } from "../../trunk/blast-tail.ts";
import { firstLine, herdrAgentName, ORG_SESSION } from "../../agents/herdr-agents.ts";
import { stateEntryPath } from "../../host/host-config.ts";
import { attempt } from "../../lib/attempt.ts";
import { defaultRun } from "../../reviewer/reviewer-gate-sync.ts";
import { prepareContext } from "./context-reset.ts";
import { CONTEXT_ACTION } from "./context-window.ts";
import { addressed, engineerRoles } from "./delivered-text.ts";
import { handoffBatches } from "./handoff-batch.ts";
import { dropHandoffs, type readHandoffs } from "./handoff-queue.ts";
import type { OrderClock } from "./order-clock.types.ts";
import { WAKEABLE } from "./seat-allowance.ts";

/** What an instance's delivery line and ledger line say in place of a clear (#2483). */
export const NO_CLEAR_NOTE = " (no clear)";

/** The wake id a delivery's order header and its ledger line share: `wake:<session>:<epoch ms>` of the seat `label` and the time `at`, the trace store's own spelling (#4068). */
export const wakeIdOf = (label: string, at: number) => `wake:${label}:${at}`;

/**
 * A refusal that says the AGENT IS GONE (herdr's `agent_not_found`), as `prepareContext` quotes it. Such an order cannot land at all,
 * so it is UNDELIVERED; every other refusal of a context command leaves a session the prompt can still reach.
 */
export const AGENT_ABSENT = /agent_not_found/;

/** What was done to the seat's window before a prompt: a {@link CONTEXT_ACTION} value, and a note for the delivered line. */
type PreparedWindow = { context: string; note: string | null; };

/** The seat delivered to, and what the delivery asks and writes. Each omitted read is the production one. */
export type SeatDelivery = {
  label: string;
  queuePath: string;
  run?: (args: string[]) => string;
  /** The herdr session the seat is cleared and prompted in, `org` by default (HEY-103). */
  session?: string;
  /** Why the seat is out of allowance, or `null`. Absent, it is not asked. */
  unavailable?: (label: string) => string | null;
  /** When the seat was last sent an order, which decides whether its context is kept. */
  clock?: OrderClock;
  sleep?: (ms: number) => void;
  contextRoot?: string;
  /** The moment the orders' waits are measured from. */
  now?: number;
  budget?: number;
  roster?: readonly string[];
  drop?: typeof dropHandoffs;
};

type Batch = ReturnType<typeof handoffBatches>[number] & { resume?: boolean; };

/** What one batch came to: the log line and the orders of one that landed, or the line that says why it was not typed. */
type Outcome = { line: string; ids: string[]; } | { refusal: string; };

/** What a prompt is typed through: the seat, the herdr it is asked through and that herdr's session. */
type Terminal = { label: string; run: (args: string[]) => string; session: string; };

/**
 * Types what `handoffs` holds for the seat, batched as the tick batches it, and drops from the queue what herdr accepted.
 *
 * @param handoffs the seat's own queued orders, and no other seat's
 * @param agents herdr's roster, or `null` when it could not be asked
 * @param delivery the seat, its queue and the reads and writes of one delivery
 * @returns `sent` and `refused` are one log line a batch: a `sent` line is the tick's, a `refused` one says why in {@link promptable}'s words. `ids` is every order
 *   a delivery carried
 */
export function deliverToSeat(handoffs: ReturnType<typeof readHandoffs>, agents: { label: string; status: string; }[] | null,
  delivery: SeatDelivery): { sent: string[]; refused: string[]; ids: string[]; } {
  const { now = Date.now(), budget, roster = engineerRoles() } = delivery;
  const outcomes = handoffBatches(handoffs, { now, budget, roster }).map((batch) => deliverBatch(batch, agents, delivery));
  return {
    sent: outcomes.flatMap((outcome) => ("line" in outcome ? [outcome.line] : [])),
    refused: outcomes.flatMap((outcome) => ("refusal" in outcome ? [outcome.refusal] : [])),
    ids: outcomes.flatMap((outcome) => ("ids" in outcome ? outcome.ids : [])),
  };
}

/**
 * Delivers one batch. The order's time is recorded (#3440), and its orders leave the queue, only after the prompt landed.
 *
 * @param batch one wake's worth of orders, as `handoffBatches` builds it
 * @param agents herdr's roster, or `null`
 * @param delivery as {@link deliverToSeat} takes it
 */
function deliverBatch(batch: Batch, agents: { label: string; status: string; }[] | null, delivery: SeatDelivery): Outcome {
  const typed = typeBatch(batch, agents, delivery);
  if ("refusal" in typed) return { refusal: `${batch.causeKey}: ${typed.refusal}` };
  const { label, queuePath, clock, drop = dropHandoffs } = delivery;
  clock?.recordOrder(label);
  drop(queuePath, batch.ids);
  const noClear = typed.context === CONTEXT_ACTION.CLEARED ? "" : NO_CLEAR_NOTE;
  return { line: `${label} <- ${batch.causeKey}${noClear}${typed.note === null ? "" : ` [${typed.note}]`}`, ids: batch.ids };
}

/**
 * Types a batch into the seat if the seat may be typed into.
 *
 * @param batch the wake to type
 * @param agents herdr's roster, or `null`
 * @param delivery as {@link deliverToSeat} takes it
 * @returns what was done to the window before the prompt landed, or why nothing landed
 */
function typeBatch(batch: Batch, agents: { label: string; status: string; }[] | null, delivery: SeatDelivery): PreparedWindow | { refusal: string; } {
  const { label, run = defaultRun, session = ORG_SESSION, unavailable } = delivery;
  const blocked = promptable(label, agents) ?? unavailable?.(label) ?? null;
  if (blocked !== null) return { refusal: blocked };
  const terminal = { label, run, session };
  const prepared = contextBefore(batch, terminal, delivery);
  if ("refusal" in prepared) return prepared;
  const failure = typePrompt(batch, terminal, prepared.context);
  return failure === null ? prepared : { refusal: failure };
}

/**
 * PURE. Whether this session may be prompted at all, and why not when it may not.
 *
 * THE SAME RULE `wake` APPLIES, AND FOR ITS REASON: `agent prompt` types into a live terminal, so sending
 * to a WORKING agent interleaves with whatever it is mid-turn on. `blocked` is herdr's own refusal and
 * `unknown` is no agent at all -- neither is a session, and neither becomes one by being typed at.
 *
 * ONE EXCEPTION (HEY-69, `takesChatWhileBusy` of `prompt-session.ts`): Claude Code takes a user message mid-turn and folds it into the running turn, so for the one seat
 * whose job is the chat, typing into a live turn is the point and not interleaving. This function still refuses that seat; only an order that says `live` passes it.
 *
 * @param label the session to be typed into
 * @param agents herdr's roster, or `null` when it could not be asked
 * @returns the refusal, or `null` when the session may be prompted
 */
export function promptable(label: string, agents: { label: string; status: string; }[] | null): string | null {
  if (agents === null) return `could not ask herdr which sessions exist -- refusing to type blind`;
  const found = agents.find((a) => a.label === label);
  if (!found) return `no session named "${label}" (herdr knows: ${agents.map((a) => a.label).join(", ")})`;
  if (!WAKEABLE.includes(found.status)) {
    return `"${label}" is ${found.status}, and only ${WAKEABLE.join(" or ")} may receive a prompt `
      + `-- typing into a live turn interleaves with it`;
  }
  return null;
}

/**
 * What happens to the seat's window before a batch, as the tick's `contextBefore` decides it for a standing seat: a resume (#2470) keeps it without a
 * command, and otherwise {@link prepareContext} does. A refused `/clear` or `/compact` rides on the delivered line as `note`, unless it says the agent is
 * gone, when the batch cannot land (#3546).
 *
 * @param batch the wake about to be typed
 * @param terminal the seat and the herdr it is asked through
 * @param delivery its `clock`, `sleep` and `contextRoot` are what the decision reads
 */
function contextBefore(batch: Batch, terminal: Terminal, delivery: SeatDelivery): PreparedWindow | { refusal: string; } {
  if (batch.resume === true) return { context: CONTEXT_ACTION.KEPT, note: null };
  const { label, run, session } = terminal;
  const { clock, sleep, contextRoot } = delivery;
  const { action, refusal, stateRefusal } = prepareContext(run, label, { sleep, contextRoot, clock, session });
  if (refusal === null) return { context: action, note: stateRefusal ?? null };
  return AGENT_ABSENT.test(refusal) ? { refusal } : { context: action, note: refusal };
}

/**
 * Types a batch with the words the tick types a standing seat.
 *
 * @param batch the wake to type
 * @param terminal the seat and the herdr it is asked through
 * @param context what was done to the window, a {@link CONTEXT_ACTION} value
 * @returns why herdr refused it, or `null` when it landed
 */
function typePrompt(batch: Batch, terminal: Terminal, context: string): string | null {
  const { label, run, session } = terminal;
  const typed = attempt(() => run(["--session", session, "agent", "prompt", herdrAgentName(label), addressed(batch, label, {
    followUp: context !== CONTEXT_ACTION.CLEARED, context, orderId: wakeIdOf(label, Date.now()), blocking: readBlockingRecord(stateEntryPath("")),
  })]));
  return typed.ok ? null : `herdr refused the prompt to "${label}" (${firstLine(typed.error)})`;
}
