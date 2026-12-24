/**
 * Typing one order into its seat: the prompt, the window it is sent into, a started seat's undo when its start did not land, and the follow-up check.
 */
import { readBlockingRecord } from "../../trunk/blast-tail.ts";
import type { BlockingRecord } from "../../blocking-impact.ts";
import { stateEntryPath } from "../../host/host-config.ts";
import { firstLine, herdrAgentName, closedNote, ORG_SESSION } from "../../agents/herdr-agents.ts";
import { prepareContext } from "../../ticket-mode/seat-prompt/context-reset.ts";
import { addressed } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import { AGENT_ABSENT } from "../../ticket-mode/seat-prompt/seat-delivery.ts";
import { spawnEnvironment, type ClaimedRow, type SpawnClaimer } from "../pull-request-spawn-orders.ts";
import { CONTEXT_ACTION, sleepSync, type LaunchFacts, type OrderClock } from "../fyi-delivery-and-limits.ts";
import { notReadyWhy, untakenWhy } from "./start-readiness.ts";

/**
 * Type the order into `target` and, for a process this tick STARTED, make sure it was TAKEN (#3546).
 *
 * A STARTED AGENT IS PROMPTED ONLY ONCE herdr reports it interactive-ready ({@link notReadyWhy}), and the prompt is CONFIRMED by the agent
 * leaving `idle` ({@link untakenWhy}), with one Enter if it did not. Either failure ABANDONS the start ({@link abandonedStart}): the order
 * is UNDELIVERED with the reason, never STARTED. A refused prompt keeps the old behaviour -- the process is left running for the next tick's
 * `route` -- because nothing was typed into it. A standing session or a live instance is prompted exactly as before: it is not new, and its
 * prompt is not the first thing its terminal has been asked.
 * A started process is left running when its prompt is refused, and the causeKey is not recorded, because the next tick's `route` offers it the same order; closing it would throw away a working engineer.
 * A ONE-SHOT order names its brief, which is absent on every other order, and `addressed`'s default is then the engineer's, byte for byte.
 *
 *
 *
 * @param order the gate order to type: its cause key, the session it addresses, its text and the brief a ONE-SHOT names
 * @param order.causeKey the order's cause key, naming its cause and, for a pool order, `engineers`
 * @param order.session the session the gate order addresses
 * @param order.prompt the order's text
 * @param order.briefRole the brief a ONE-SHOT order names; absent on every other order
 * @param target the herdr target to type into: its label, what this tick started for it, and the text it carries over the order's
 * @param target.label the roster label of the target seat
 * @param target.profile the profile of a process this tick STARTED, absent on a standing session or live instance
 * @param target.claimed the row this tick claimed for the role when it started the process
 * @param target.workspace the workspace this tick opened for the process
 * @param target.order text the target carries over the order's own prompt (a reviewer's verified-checkout sentence)
 * @param target.order.prompt the carried text itself
 * @param seams the run and sleep the prompt is typed with, the launch facts and context its text is addressed with, and the claim, env, id, blocking and session around it
 * @param seams.run runs a herdr command and returns what it printed
 * @param seams.sleep waits ms between polls of herdr
 * @param seams.launch the launch facts the prompt's launch advice reads
 * @param seams.context the context action this order's window ended under
 * @param seams.claimer releases the row claimed for a process this tick started when the start is abandoned
 * @param seams.env the environment the claimed row is released under
 * @param seams.orderId `orderId` is the wake id the follow-up header names (#4068)
 * @param seams.blocking reads the gate's last count of shelved rows the prompt's claim-blocks line reads
 * @param seams.session the herdr session the prompt is sent to
 * @returns why the order is UNDELIVERED, or `null` when it landed
 */
export function promptTarget(order: { causeKey: string; session: string; prompt: string; briefRole?: string; }, target: { label: string; profile?: object; claimed?: ClaimedRow; workspace?: string; order?: { prompt: string; }; }, { run, sleep = sleepSync, launch, context, claimer, env, orderId, blocking = () => readBlockingRecord(stateEntryPath("")), session = ORG_SESSION }: {
        run: (args: string[]) => string; sleep?: (ms: number) => void; launch?: LaunchFacts; context: string; session?: string;
        claimer?: SpawnClaimer; env?: Record<string, string>; orderId?: string; blocking?: () => BlockingRecord | null;
    }): string | null {
  const started = target.profile !== undefined;
  const notReady = started ? notReadyWhy(run, target.label, sleep) : null;
  if (notReady !== null) return `${notReady}${abandonedStart(target, { run, claimer, env })}`;
  const refused = typePrompt(order, target, { run, launch, context, orderId, blocking, session });
  if (refused !== null) return refused;
  const untaken = started ? untakenWhy(run, target.label, sleep) : null;
  return untaken === null ? null : `${untaken}${abandonedStart(target, { run, claimer, env })}`;
}

function typePrompt(order: { causeKey: string; session: string; prompt: string; briefRole?: string; }, target: { label: string; profile?: object; claimed?: ClaimedRow; workspace?: string; order?: { prompt: string; }; },
  { run, launch, context, orderId, blocking, session }: { run: (args: string[]) => string; launch?: LaunchFacts; context: string; orderId?: string; blocking: () => BlockingRecord | null; session: string; }): string | null {
  try {
    run(["--session", session, "agent", "prompt", herdrAgentName(target.label),
      addressed(carriedOrder(order, target), target.label,
        { ...launch, spawned: target.claimed, followUp: isFollowUp(target, context), context, orderId, blocking: blocking(), model: (target.profile as { model?: string } | undefined)?.model,
          briefRole: order.briefRole })]);
    return null;
  } catch (err) {
    return `herdr refused the prompt to "${target.label}" (${firstLine(err)})`;
  }
}

/**
 * The order as it is TYPED: a reviewer's carries the sentence naming its verified checkout ({@link withReviewCheckout}).
 * @param order the gate order being typed
 * @param order.session the session the order addresses
 * @param order.prompt the order's text
 * @param target the seat it is typed into, with the text it carries
 * @param target.order the text the seat carries over the order's own prompt
 * @param target.order.prompt the carried text itself
 */
function carriedOrder(order: { session: string; prompt: string; }, target: { order?: { prompt: string; }; }) {
  return target.order === undefined ? order : { ...order, ...target.order };
}

/**
 * Undo a start whose first prompt did not land: close the workspace this tick opened, and release the row it claimed for the
 * role, so the gate offers the order again as an ORDER (the row reads unclaimed, a fresh process is started) and not as a second copy typed
 * on top of the text already in this one's box. The same two undos {@link spawnWorker} makes when the start itself fails.
 *
 *
 * @param target the seat whose start is undone, with its workspace and claimed row
 * @param target.label the roster label of the seat
 * @param target.workspace the workspace opened for the process, when there is one
 * @param target.claimed the row the start claimed, when there is one
 * @param seams the run, the claimer and the environment the undo is made with
 * @param seams.run runs a herdr command and returns what it printed
 * @param seams.claimer releases the row the start claimed
 * @param seams.env the environment the claimed row is released under
 * @returns a clause to append to the refusal being reported
 */
function abandonedStart(target: { label: string; workspace?: string; claimed?: ClaimedRow; }, { run, claimer, env }: { run: (args: string[]) => string; claimer?: SpawnClaimer; env?: Record<string, string>; }): string {
  const closed = target.workspace === undefined ? "" : closedNote(run, target.workspace);
  const released = target.claimed !== undefined && claimer !== undefined
    ? claimer.release(target.claimed, target.label, env ?? spawnEnvironment()) : "";
  return `${closed}${released}`;
}

/**
 * IS THIS ORDER A FOLLOW-UP, whose session already holds the first-contact preamble (#2538)? Only a target that was neither
 * started this tick (`profile`) nor cleared before the order does. A resume is kept too, but a process this tick STARTED for one is
 * new and knows nothing, so it is briefed however it was ordered.
 * @param target the target whose profile makes the order a follow-up
 * @param target.profile the profile of a process this tick STARTED; one started for a resume is new and knows nothing
 * @param context a {@link CONTEXT_ACTION} value
 */
function isFollowUp(target: { profile?: object; }, context: string) {
  return context !== CONTEXT_ACTION.CLEARED && target.profile === undefined;
}

/**
 * WHAT HAPPENS TO THE WINDOW BEFORE THIS ORDER (see {@link prepareContext}): `action` is a {@link CONTEXT_ACTION} value, `note` the
 * refusal of the context command when one was refused and the order still goes, and `undelivered` the refusal that stops it.
 * A process this tick STARTED has nothing to clear, so it is `cleared` without a command; a RESUME (#2470) is `kept` without one,
 * because its whole point is the context the session still has and a clear would wipe exactly what the interrupted turn had built.
 *
 * A REFUSED `/clear` OR `/compact` IS NOT A DELIVERY, AND IS NOT "DELIVERED ANYWAY" EITHER (#3546). The order goes after a refusal
 * that left the session reachable -- a window left big costs more than one cleared, which beats an order not sent -- but the word for
 * that was filed under `refused`, which the tick prints as UNDELIVERED, so one line said both. Now the order has ONE status: the
 * refusal rides on the DELIVERED line as `note`, and the prompt that follows is the real check, whose own refusal is UNDELIVERED. A refusal
 * that says the agent is gone (`agent_not_found`) is the one case where the order cannot land, and it stops here with herdr's words.
 *
 * @param order the order whose window is judged: its cause key and whether it is a resume
 * @param order.causeKey the order's cause key
 * @param order.resume whether the order is a RESUME (#2470), whose context is kept, never cleared
 * @param seams the run and sleep the context commands are typed with, the transcript root and clock they read, and the target and session they are sent to
 * @param seams.run runs a herdr command and returns what it printed
 * @param seams.sleep waits ms between polls of herdr
 * @param seams.contextRoot `contextRoot` is {@link instanceCacheRead}'s transcript root (#2688)
 * @param seams.clock records the time an order landed, which the next order's keep-or-clear reads
 * @param seams.target the target seat whose window is cleared, compacted or kept
 * @param seams.target.label the roster label of the target seat
 * @param seams.target.profile the profile of a process this tick STARTED, absent on a standing session or live instance
 * @param seams.session the herdr session the context commands are sent to
 */
export function contextBefore(order: { causeKey: string; resume?: boolean; }, { run, sleep, contextRoot, clock, target, session }: {
        run: (args: string[]) => string; sleep?: (ms: number) => void; contextRoot?: string; clock?: OrderClock; session?: string;
        target: { label: string; profile?: object; };
    }): { action: string; note: string | null; } | { undelivered: string; } {
  if (order.resume === true) return { action: CONTEXT_ACTION.KEPT, note: null };
  if (target.profile) return { action: CONTEXT_ACTION.CLEARED, note: null };
  const { action, refusal, stateRefusal } = prepareContext(run, target.label, { sleep, contextRoot, clock, session });
  if (refusal === null) return { action, note: stateRefusal ?? null };
  return AGENT_ABSENT.test(refusal) ? { undelivered: refusal } : { action, note: refusal };
}
