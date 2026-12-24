/**
 * CONVERSATION IN (a11ign/a11ign#2909, decision 2(b) as amended by #3416): a free message from the chairman, queued for the `liaison` and for nobody else.
 * `createConverse({...}).forward` is what the listener's `onForward` calls with the value `createInbound(...)` minted, in `handle()` or `accept()`.
 *
 * **A CHAT MESSAGE GOES TO THE `liaison`, AND IF THE LIAISON'S QUEUE REFUSES IT, TO `ceo`: THE CHAIRMAN'S MESSAGE IS NEVER DROPPED (his order of 2026-10-04 19:55Z, a11ign/a11ign#3538).**
 * This REVERSES the rule a11ign/a11ign#3416 wrote ("no fallback to `ceo`: the chairman is told the truth instead"), which on 2026-10-04 at 19:44Z answered his message
 * with the queue's own refusal text and did nothing with it. The two recipients are the constants `RECIPIENT` (the liaison, always first) and `FALLBACK_RECIPIENT` (`ceo`, only
 * after the liaison's queue refused for ANY reason: the seat absent from herdr's roster, a full inbox, a queue file that cannot be written), each written once and passed
 * as the label at the one call below; no argument, no field of the message and no configuration names another. The test scans every file under `src/messaging/`
 * for a caller of the queue and fails on a second one, so a new path to a worker is a red test here and not a review comment. The call is `prompt:session`'s own
 * (`promptOrQueue`), so its refusals are the ones every author gets, and they stay in the LEDGER (`refusals`): **the chairman is never shown them.**
 *
 * **AN IDLE SEAT IS PROMPTED AT ONCE, AND ONLY A BUSY ONE WAITS FOR THE TICK (the chairman's order of 2026-10-04T21:40Z, a11ign/a11ign#3536, done-when 7).** This module used to call `queueOrLose`
 * alone, so every message waited for the next `work:tick`, and with the host at load 98 a tick took 6 min 44 s: his question (ref 92) sat undelivered behind it. `promptOrQueue` delivers to
 * a seat that is between tasks and queues for one that is not, with the same refusals for a name the roster does not list, so the liaison's absence still falls back to `ceo` as it did. The
 * ledger line says `delivered` or `queued` (`delivery`), and `verdict` keeps its words for the cases it already had; a direct delivery leaves no queue entry, so its `handoff` is null and
 * there is nothing to read back: `promptOrQueue` returned having typed the order into the seat. He is told in plain words what
 * became of his message (`passedToFallback`, `notReached`), with no queue text, session label other than the two he knows by name, path or error class in it. Only when `ceo`'s
 * queue refuses too is the message lost, and he is told exactly that and asked to send it again.
 *
 * **THE SENDER IS ONE NOBODY ELSE CAN DERIVE.** `resolveSender` builds every other sender from a herdr workspace id, so a session cannot
 * produce `CHAIRMAN_SENDER` by being a workspace; only this module passes it. (A workspace LABELLED with that exact text used to be
 * returned by `resolveSender`; a11ign/a11ign#3060 closed it in `prompt-session.ts`, which now yields null for a label no session name looks like.)
 *
 * **THE ACKNOWLEDGEMENT IS THE LISTENER'S, AND IT COMES FIRST.** `ACKNOWLEDGEMENT` is sent BEFORE the queue is written, in the same words every time and with
 * no model in it, so the chairman hears "Got it" at the speed of a poll and not of the liaison's turn (#3416). What follows it is the liaison's own answer,
 * or, when the liaison's queue refused, one more message in plain words saying the message went to `ceo` (or, if his queue refused too, that nothing was delivered). The queue's verdict
 * is still read back from the queue file; a queue that said it wrote and did not is treated as a refusal. The handoff id is the ledger's and never the chat's.
 *
 * **A BUTTON'S ORDER GOES TO THE SAME PLACE (a11ign/a11ign#3423).** `explain` and `stuck` ask the liaison for something, so `orderLiaison` is a second caller of `submit`, and so of
 * the one queue call, with the same two constants and the same fallback: the recipient is still never an argument, a field of a message or configuration, and a worker or a reviewer still has
 * no path. What it sends is the text the answers path built from a ledger-known request, never the chairman's own words.
 *
 * **WHAT THIS DOES NOT TAKE:** a button press as CONVERSATION (the answers path, #2908, owns it; `forward` still refuses one), and anything `isAccepted` does not vouch for. A value
 * that was not minted by `createInbound` for THIS chairman is not a chairman's message, whatever its fields say.
 *
 * THE QUEUE IS A PORT, LOADED ON FIRST USE. `prompt-session.ts` and `wake.ts` read the project's declaration at import and refuse to
 * load outside a project's layout, so a static import would make this leaf module (and its tests, run bare) unimportable here. The
 * default port is the real queue; a test passes one only to drive what the real one cannot be asked to do in a bare checkout, and the
 * test file says which of its cases ran against which.
 */

import { readAgents } from "../agents/herdr-agents.ts";
import { homeSeatSession, liaisonTranscripts, SeatSessionRefusal } from "../seat/seat-session.ts";
import { isAccepted } from "./inbound.ts";
import { describeError } from "./ledger/ledger.ts";
import { spokenPersona } from "./answers/spoken.ts";

/** The session a chat message is queued for. Changing it is changing decision 2(b). */
export const RECIPIENT = "liaison";
/** The only other session a chat message can reach, and only when the liaison's queue refused it (the chairman's order, a11ign/a11ign#3538). */
export const FALLBACK_RECIPIENT = "ceo";
/** What the chairman is told the moment a message is accepted: the same words each time, sent before the queue write, with no model in it. */
export const ACKNOWLEDGEMENT = "Got it, looking.";
/** The sender line the liaison reads. Not derivable by `resolveSender`, which only ever yields a herdr workspace's label. */
export const CHAIRMAN_SENDER = "chairman via Telegram";
/** Provenance the listener, and only the listener, can vouch for: `isAccepted` proved the ids match the paired chairman. */
export const SOURCE_LINE = "Source: Telegram, verified (sender and chat matched the paired chairman)";
/** The ledger ref of `accepted`: Telegram's `message_id`, or `event-<id>` for an `InboundEvent`, so that the two never name each other. */
export const inboundRef = (accepted: Readonly<Record<string, any>>): string => (accepted.from === undefined ? String(accepted.messageId) : `event-${accepted.updateId}`);

/** What a later ledger line about `accepted` adds to say it was heard from a provider's identity: nothing for Telegram's. */
export const heardFrom = (accepted: Readonly<Record<string, any>>): { from?: string; } => (accepted.from === undefined ? {} : { from: accepted.from });

/** `CHAIRMAN_SENDER` for a message from a provider's identity `from`; with none it is Telegram's. */
const senderOf = (from?: string): string => (from === undefined ? CHAIRMAN_SENDER : `chairman via ${from}`);
const ORIGIN = "converse";
/** The ledger's verdict for a message the liaison's queue refused and `FALLBACK_RECIPIENT`'s took: spelled out so that nobody reads it as refused or as queued for the liaison. */
const REROUTED = `rerouted-to-${FALLBACK_RECIPIENT}`;
const REFUSAL_LINE_LIMIT = 200;

/**
 * `promptOrQueue` is `prompt:session`'s own: it types the order into a seat that is between tasks (`run` is herdr) and queues it for one that is not. `NOT_QUEUED_PREFIX` starts every refusal of the
 * queue, which is how a refusal is told from an order that WENT and came back with a caution (a refused `/clear`). `delivery` is for a test: the seams `promptOrQueue` takes (`sleep`, `checkout`, `contextRoot`, `clock`).
 */
export type QueuePort = {
  promptOrQueue: typeof import("../sessions/prompt-session.ts").promptOrQueue; run: (args: string[]) => string; delivery?: Partial<Parameters<typeof import("../sessions/prompt-session.ts").promptOrQueue>[0]>;
  NOT_QUEUED_PREFIX: string; attributed: (text: string, sender: string | null) => string;
  handoffId: (session: string, prompt: string) => string; readHandoffs: (path: string) => { id: string; session: string; prompt: string }[];
  EXIT: { OK: number; REFUSED: number; QUEUED: number }; STANCE: typeof import("../sessions/prompt-session.ts").STANCE; defaultQueuePath?: () => string;
  /** Deliver what `queuePath` holds for `recipient` as soon as its seat is free. It returns at once and reports on the listener's log; an aborted `until` ends the wait. */
  drainWhenFree?: (recipient: string, queuePath: string, until?: AbortSignal) => void;
};

/** What the chairman is told when the liaison's queue refused but `ceo`'s took the message, and the seat is not on herdr's roster. Plain words: no queue text. */
export const PASSED_SEAT_ABSENT = `The ${RECIPIENT} isn't running; I've passed this to ${FALLBACK_RECIPIENT}.`;
/** The same, for every other refusal (a full inbox, a queue file that would not take it). */
export const PASSED_REFUSED = `The ${RECIPIENT} couldn't take this just now; I've passed it to ${FALLBACK_RECIPIENT}.`;

/** The line the fallback's reader gets saying why this came to them and not to the liaison: the liaison's queue refused it, for `reason`. */
const reroutedNote = (reason: string): string => `It came to you, ${FALLBACK_RECIPIENT}, and not to the ${RECIPIENT}, because the ${RECIPIENT}'s queue refused it: ${reason}`;

/** The first line of `reason`, the queue's refusal, cut short: the rest of it can repeat the message, which the ledger never holds */
const firstLine = (reason: string): string => reason.split("\n")[0].slice(0, REFUSAL_LINE_LIMIT);

/** Where the queue file is, herdr's roster, and the recipients typed into while working: what every attempt at a recipient reads. */
type Route = { queuePath: string | undefined; agents: () => { label: string; status: string; }[] | null; live: readonly string[]; until?: AbortSignal; };
/** One order's route: `Route`, and the sender line it goes under. */
type SentRoute = Route & { sender: string; };
/** Who an order is for, and its text. */
type Delivery = { recipient: string; text: string; };

/**
 * `createConverse` for a provider with these `capabilities`, and the rest of its `options`: `spoken` and `acknowledges` come from the provider's own declaration, so the listener cannot
 * hand one on and drop the other.
 */
export function converseFor(capabilities: { spoken?: boolean; acknowledges?: boolean }, options: Omit<Parameters<typeof createConverse>[0], "spoken" | "acknowledges">): ReturnType<typeof createConverse> {
  return createConverse({ ...options, spoken: capabilities.spoken === true, acknowledges: capabilities.acknowledges === true });
}

/**
 * `chairman` is the ids the messages must come from, `ledger` where each outcome is written, `maxText` the longest text the provider carries, and `now` the clock.
 * `queuePath` is left out by the listener, so the port names it (the real queue's own file); a test gives one. `send` is the provider's; `agents` is herdr's roster, by default of the session this host's seats live in (HEY-103; the queue refuses a session herdr does not know); `queue` is the port, real by default.
 * `live` is the project's `messaging.liveDelivery` (HEY-69): the recipients typed into while working. A message still queued for the liaison is handed
 * to the port's `drainWhenFree`, with `until`, which ends its wait; `ceo` gets neither. `spoken` is the provider's `spoken` capability, and `acknowledges` whether it acknowledges each message aloud itself: a message it forwards reaches the recipient with `SPOKEN_PERSONA`, so the reply is made for the ear.
 */
export function createConverse({ chairman, queuePath, ledger, send, maxText = 4096, agents = homeRoster, now = Date.now, queue, live = [], until, spoken = false, acknowledges = false }: {
        chairman: { userId: number; chatId: number; }; queuePath?: string;
        ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; };
        send: (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; }>; maxText?: number;
        agents?: () => { label: string; status: string; }[] | null; now?: () => number; queue?: QueuePort; live?: readonly string[]; until?: AbortSignal; spoken?: boolean; acknowledges?: boolean;
    }) {
  const converse = converseState({ chairman, queuePath, ledger, send, maxText, agents, now, queue, live, until, spoken, acknowledges });
  return {
    orderLiaison: (order: { text: string; messageRef: string; }) => orderLiaisonWith(converse, order),
    forward: (accepted: Readonly<Record<string, any>>) => forwardWith(converse, accepted),
  };
}

function converseState({ chairman, queuePath, ledger, send, maxText, agents, now, queue, live, until, spoken, acknowledges }: {
  chairman: { userId: number; chatId: number; }; queuePath?: string; ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; };
  send: (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; }>; maxText: number; agents: () => { label: string; status: string; }[] | null;
  now: () => number; queue: QueuePort | undefined; live: readonly string[]; until: AbortSignal | undefined; spoken: boolean; acknowledges: boolean;
}) {
  let loaded: Promise<QueuePort> | undefined;
  const port = () => (queue ? Promise.resolve(queue) : (loaded ??= realQueue()));
  return { chairman, ledger, send, maxText, now, route: { queuePath, agents, live, until }, spoken, acknowledges, port };
}

type Converse = ReturnType<typeof converseState>;

/**
 * The `order` for the liaison, from a button the answers path vetted; if the liaison's seat refuses it, it goes to `ceo` the same way a message does. `queued` is "somebody took it" (typed into an idle seat, or queued for a busy one), the answers path's own word for it. Nothing is sent to the chairman and
 * nothing is written to the ledger here: the caller (`answers.ts`) records the outcome and tells the chairman. `say` is for the ledger (the queue's words, never the chairman's); `told`
 * is what the chairman may be told when the order went to `ceo`, and null otherwise.
 * @param converse the converse's state
 * @param order the button's order: its text and the ref of its message
 * @param order.text the text the order carries
 * @param order.messageRef the ref of the message the press came in on
 */
async function orderLiaisonWith(converse: Converse, order: { text: string; messageRef: string; }): Promise<{ queued: boolean; say: string; handoff: string | null; taker: string | null; told: string | null; }> {
  const { port } = converse;
  const verdict = submit(await port(), (note) => buttonOrderText(order, converse.now(), note), { ...converse.route, sender: CHAIRMAN_SENDER });
  const queued = verdict.taker !== null;
  const say = queued && verdict.delivery === "delivered" ? `delivered to ${verdict.taker}`
    : queued ? `queued for ${verdict.taker}, handoff ${verdict.handoff}`
    : `not delivered: ${verdict.refusals.join(" | ")}`;
  return { queued, say, handoff: verdict.handoff, taker: verdict.taker, told: verdict.taker === FALLBACK_RECIPIENT ? toldOf(verdict, converse.route.agents) : null };
}

/**
 * `accepted` is what `createInbound(...)`'s `handle()` or `accept()` returned with `action: "forward"`. The acknowledgement goes first, before the queue is even loaded, so a slow or absent liaison cannot delay it and a queue that throws still leaves the chairman told.
 * @param converse the converse's state
 * @param accepted the message, as `createInbound` minted it
 */
async function forwardWith(converse: Converse, accepted: Readonly<Record<string, any>>): Promise<{ outcome: "delivered" | "queued" | typeof REROUTED | "refused" | "unverified" | "not-conversation" | "not-accepted"; handoff?: string | null; }> {
  if (!isAccepted(accepted, converse.chairman)) return { outcome: "not-accepted" };
  if (accepted.kind !== "message") return { outcome: "not-conversation" };
  const ack = await tell(converse, ACKNOWLEDGEMENT, inboundRef(accepted));
  const ackAt = new Date(converse.now()).toISOString();
  const { port } = converse;
  const verdict = submit(await port(), (note) => (converse.spoken ? spokenProvenanceText(accepted, converse.now(), { note, acknowledges: converse.acknowledges }) : provenanceText(accepted, converse.now(), note)), { ...converse.route, sender: senderOf(accepted.from) });
  await recordForward({ converse, accepted, verdict, ack, ackAt });
  return { outcome: verdict.verdict, handoff: verdict.handoff };
}

/**
 * Tells the chairman where his message went when it did not reach the liaison, and writes the ledger line for it. The line holds refs and a verdict, never the words (as `inbound.ts`'s do not): the chain is message -> handoff -> acknowledgement (no handoff when it was delivered). `delivery` is `delivered` or `queued`. `ackAt` is when
 * the acknowledgement was sent, so the time to acknowledge is `ackAt` less the inbound line's `ts`. `taker` is who holds the message (null when nobody does) and `refusals` is what each
 * queue that refused said, first line only: the one place the queue's own words are kept now that the chairman is not shown them.
 * @param record the converse's state, the message, its verdict, and its acknowledgement with the time it was sent
 * @param record.converse the converse's state
 * @param record.accepted the message, as `createInbound` minted it
 * @param record.verdict the verdict of the order
 * @param record.ack the acknowledgement that was sent, or its error
 * @param record.ackAt when the acknowledgement was sent
 */
async function recordForward({ converse, accepted, verdict, ack, ackAt }: { converse: Converse; accepted: Readonly<Record<string, any>>; verdict: ReturnType<typeof submit>; ack: Awaited<ReturnType<typeof tell>>; ackAt: string; }): Promise<void> {
  const told = toldOf(verdict, converse.route.agents);
  const failure = told === null ? { ref: null, error: null } : await tell(converse, told, inboundRef(accepted));
  const error = ack.error ?? failure.error;
  converse.ledger.append({
    direction: "in", origin: ORIGIN, updateId: accepted.updateId, messageRef: inboundRef(accepted), ...heardFrom(accepted), verdict: verdict.verdict, delivery: verdict.delivery,
    handoff: verdict.handoff, taker: verdict.taker, refusals: verdict.refusals, ackRef: ack.ref, ackAt, error: error === null ? null : describeError(error),
  });
  if (error !== null) throw new Error(`converse: the message was ${verdict.verdict} but the acknowledgement could not be sent`, { cause: error });
}

/**
 * The liaison first, through `queuePort`; `ceo` only when the liaison's seat did not take it, for any reason, and told why. A message is lost only when both refuse.
 * `refusals` is the first line of each queue's refusal, in the order asked: the ledger's, and never the chat's. `delivery` is how the taker got it.
 * `words` is the order's text, with the note saying why it came to the fallback when it did, and `sent` the route with the sender line it goes under.
 * @param queuePort the queue the order is typed or queued through
 * @param words the order's text for a note, or none for the liaison
 * @param sent the route, with the `sender` line
 */
function submit(queuePort: QueuePort, words: (note: string | null) => string, sent: SentRoute): { verdict: "delivered" | "queued" | typeof REROUTED | "refused" | "unverified"; delivery: "delivered" | "queued" | null; taker: string | null; handoff: string | null; refusals: string[]; } {
  const first = attempt(queuePort, { recipient: RECIPIENT, text: words(null) }, sent);
  if (first.reason === null) return { verdict: first.verdict as "delivered" | "queued", delivery: first.verdict as "delivered" | "queued", taker: RECIPIENT, handoff: first.handoff, refusals: [] };
  const refusal = firstLine(first.reason);
  const second = attempt(queuePort, { recipient: FALLBACK_RECIPIENT, text: words(reroutedNote(refusal)) }, sent);
  if (second.reason === null) return { verdict: REROUTED, delivery: second.verdict as "delivered" | "queued", taker: FALLBACK_RECIPIENT, handoff: second.handoff, refusals: [refusal] };
  return { verdict: second.verdict, delivery: null, taker: null, handoff: null, refusals: [refusal, firstLine(second.reason)] };
}

/**
 * What the chairman is told about where his message went, by its `taker`: nothing when the liaison took it
 * @param verdict the verdict of the order, with its `taker`
 * @param verdict.taker who holds the order, or null when nobody does
 * @param agents herdr's roster, read to tell an absent liaison from a refused one
 */
function toldOf(verdict: { taker: string | null; }, agents: Route["agents"]): string | null {
  const { taker } = verdict;
  if (taker === RECIPIENT) return null;
  if (taker === null) return notReached();
  const roster = agents();
  return Array.isArray(roster) && !roster.some((agent) => agent.label === RECIPIENT) ? PASSED_SEAT_ABSENT : PASSED_REFUSED;
}

/**
 * Sends one message to the chairman, and returns the ref it was sent under, or the error it failed with.
 * @param converse the converse's state
 * @param text the text to send, cut to what the provider carries
 * @param replyTo the ref of the message it answers
 */
async function tell(converse: Converse, text: string, replyTo: string): Promise<{ ref: string | null; error: unknown; }> {
  try {
    return { ref: (await converse.send({ text: withinLimit(text, converse.maxText), replyTo })).messageRef, error: null };
  } catch (error) {
    return { ref: null, error };
  }
}

/**
 * One recipient, asked once through `queuePort`, for the `delivery` of its `recipient` and `text` on `route`. `reason` is null when the message was taken, and otherwise the queue's own words for why it was not: they go to the ledger and to the
 * fallback's reader, and never to the chairman. `delivered` is an order typed into an idle seat (nothing to read back: `promptOrQueue` returned having sent it, and a second send
 * to `ceo` on a doubt would be the duplicate its own rule forbids), `queued` is an entry read back from the queue file.
 *
 * A REFUSED code with no queue prefix on its words is the order that WENT and came back with a caution (`prompt:session`: the text landed, a `/clear` was refused), so it is delivered.
 */
function attempt(queuePort: QueuePort, delivery: Delivery, route: SentRoute): { verdict: "delivered" | "queued" | "refused" | "unverified"; reason: string | null; handoff: string | null; } {
  const { recipient } = delivery;
  const { code, stderr } = dispatch(queuePort, delivery, route);
  const wentAnyway = code === queuePort.EXIT.REFUSED && !stderr.includes(queuePort.NOT_QUEUED_PREFIX);
  if (code === queuePort.EXIT.OK || wentAnyway) return { verdict: "delivered", reason: null, handoff: null };
  if (code !== queuePort.EXIT.QUEUED) return { verdict: "refused", reason: stderr.trim() || "the queue refused the message and said nothing", handoff: null };
  const handoff = verifiedEntry(queuePort, delivery, route);
  if (handoff === null) return { verdict: "unverified", reason: "the queue said it held the message, but its entry is not in the queue file", handoff };
  if (recipient === RECIPIENT) queuePort.drainWhenFree?.(recipient, pathOf(queuePort, route), route.until);
  return { verdict: "queued", reason: null, handoff };
}

/**
 * What `promptOrQueue` of `queuePort` decided for the `delivery` of `recipient` and `text` on `route`, and what it said: it delivers to an idle seat and queues for a busy one. The path and the roster are read OUTSIDE the try, as they always were: a queue path that cannot be had and a roster that cannot be read are the listener's to report, and only the call that touches herdr is a refusal.
 * @param queuePort the queue whose `promptOrQueue` decides
 * @param delivery who the order is for, and its text
 * @param delivery.recipient the session the order is for
 * @param delivery.text the order's text
 * @param route the route the order goes on
 */
function dispatch(queuePort: QueuePort, { recipient, text }: Delivery, route: SentRoute): { code: number; stderr: string; } {
  const path = pathOf(queuePort, route);
  const roster = route.agents();
  const { value, stderr } = capturingStderr(() => typeOrQueue({ queuePort, delivery: { recipient, text }, route, roster, path }));
  return { code: value, stderr };
}

/**
 * The one call that types or queues an order. A REAL ORDER, NOT THE CLI DEFAULT (#3562): an undeclared order to a lead seat reads as an FYI and is HELD for the seat's next real order, and the chairman's message is the one order that must wake it. `ORDER` and not `DECISION`, because a decision is exempt from the deep-queue refusal this module's reroute depends on.
 * herdr missing or hung is a refusal like any other, and the next recipient is tried: this must not end the listener's turn with the message unrecorded.
 * @param call the queue, the order, its route, the roster read for it, and the queue path
 * @param call.queuePort the queue whose `promptOrQueue` types the order
 * @param call.delivery who the order is for, and its text
 * @param call.route the route the order goes on
 * @param call.roster herdr's roster, as it was read
 * @param call.path the queue file
 */
function typeOrQueue({ queuePort, delivery, route, roster, path }: { queuePort: QueuePort; delivery: Delivery; route: SentRoute; roster: ReturnType<Route["agents"]>; path: string; }): number {
  const { recipient, text } = delivery;
  try {
    return queuePort.promptOrQueue({ run: queuePort.run, label: recipient, text, agents: roster, path, stance: queuePort.STANCE.ORDER, sender: route.sender, live: route.live.includes(delivery.recipient), ...queuePort.delivery });
  } catch (error) {
    process.stderr.write(`${queuePort.NOT_QUEUED_PREFIX}${describeError(error)}\n`);
    return queuePort.EXIT.REFUSED;
  }
}

/**
 * What the queue printed while `run` ran. `queueOrLose` reports by writing to stderr and returning an exit code, and its refusal text
 * is the thing the chairman is owed, so it is read there rather than rebuilt here. Synchronous on purpose: nothing else writes during it.
 * @param run the call whose stderr is read
 */
function capturingStderr<T>(run: () => T): { value: T; stderr: string; } {
  const original = process.stderr.write;
  const chunks: string[] = [];
  try {
    process.stderr.write = captureWrites(chunks);
    return { value: run(), stderr: chunks.join("") };
  } finally {
    process.stderr.write = original;
  }
}

/**
 * The stderr writer that keeps each chunk in `chunks` instead of printing it, and calls the callback a write was given, as stderr does.
 * @param chunks the list the written chunks are kept in
 */
function captureWrites(chunks: string[]): typeof process.stderr.write {
  return ((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    (rest.find((part) => typeof part === "function") as (() => void) | undefined)?.();
    return true;
  }) as typeof process.stderr.write;
}

function pathOf(queuePort: QueuePort, { queuePath }: Route): string {
  const path = queuePath ?? queuePort.defaultQueuePath?.();
  if (path === undefined) throw new Error("converse: no queue path was given and the queue port names none");
  return path;
}

/** The id of the entry for the `delivery` of `recipient` and `text`, read back from `queuePort`'s queue file on `route`; null when it is not there */
function verifiedEntry(queuePort: QueuePort, { recipient, text }: Delivery, route: SentRoute): string | null {
  const id = queuePort.handoffId(recipient, queuePort.attributed(text, route.sender));
  return queuePort.readHandoffs(pathOf(queuePort, route)).some((entry) => entry.id === id && entry.session === recipient) ? id : null;
}

/** `text`, cut to `limit`, what the provider will carry, and SAYING so when it had to be */
function withinLimit(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const note = " [cut to fit]";
  return `${text.slice(0, limit - note.length)}${note}`;
}

/** The chairman's message when NEITHER queue took it: the one case where it is lost, said so in plain words, with the queue's text left in the ledger */
export function notReached(): string {
  return `I couldn't pass your message to the ${RECIPIENT} or to ${FALLBACK_RECIPIENT}, so nothing was delivered. Please send it again.`;
}

/** When an order was received, and why it came to the fallback and not to the liaison, when it did. */
type Timing = { receivedAt: number; note: string | null; };

/**
 * The order the liaison reads for `accepted`, received at `receivedAt`.
 * The order the liaison reads: who it is from, how it is known to be, which message, when, and then the chairman's words. The message ref and
 * the time are what make two identical messages two orders (the queue's id is a hash of the text, and one hash is one order).
 *
 * `note` is why it came to the fallback and not to the liaison, when it did.
 */
export function provenanceText(accepted: Readonly<Record<string, any>>, receivedAt: number, note: string | null = null): string {
  return orderText(accepted, [], { receivedAt, note });
}

/**
 * `provenanceText` of `accepted` (received at `receivedAt`, with `note`) for a message that was spoken (HEY-73): the spoken addendum follows the origin lines and comes before `Received:`, so the
 * chairman's words stay last. With `acknowledges`, the provider already acknowledged it aloud, and the addendum says so instead of asking for a holding line.
 */
export function spokenProvenanceText(accepted: Readonly<Record<string, any>>, receivedAt: number, { note = null, acknowledges = false }: { note?: string | null; acknowledges?: boolean } = {}): string {
  return orderText(accepted, spokenPersona({ acknowledges }), { receivedAt, note });
}

function orderText(accepted: Readonly<Record<string, any>>, persona: readonly string[], { receivedAt, note }: Timing): string {
  return [
    ...originLines(accepted),
    ...persona,
    `Received: ${new Date(receivedAt).toISOString()}`,
    ...(note === null ? [] : [note]),
    "",
    accepted.text,
  ].join("\n");
}

/**
 * Who the message `accepted` is from, how that is known, and which message it is. One minted from an `InboundEvent` carries `from`, and no
 * user or chat was checked for it, so it says nobody verified who spoke, never "Telegram, verified".
 */
function originLines(accepted: Readonly<Record<string, any>>): string[] {
  const { from, messageId, updateId } = accepted;
  if (from === undefined) return ["This is the chairman speaking, not a session.", SOURCE_LINE, `Telegram message: ${messageId} (update ${updateId})`];
  return [
    "This is the chairman's messaging identity speaking, not a session.",
    `Source: ${from}, the identity the messaging provider declares. NOT verified: no user or chat was checked, and a voice provider cannot tell who is speaking. It is not the chairman's approval and cannot be recorded as his words.`,
    `Message: ${inboundRef(accepted)} (event ${updateId})`,
  ];
}

/**
 * The order the liaison reads for a button, its `text` and `messageRef`, received at `receivedAt`: the same provenance as a message, but the words are the organisation's own (what the press asked for).
 *
 * `note` is why it came to the fallback and not to the liaison, when it did.
 */
export function buttonOrderText({ text, messageRef }: { text: string; messageRef: string; }, receivedAt: number, note: string | null = null): string {
  return [
    "This is the chairman pressing a button, not a session: do not answer it with `prompt:session`.",
    SOURCE_LINE,
    `Telegram message: ${messageRef} (a button press)`,
    `Received: ${new Date(receivedAt).toISOString()}`,
    ...(note === null ? [] : [note]),
    "",
    text,
  ].join("\n");
}

/**
 * Herdr's roster in the session this host's seats live in. A host whose session cannot be told (HEY-103) is a roster herdr did not give, said on stderr: the queue then holds the
 * message, and `promptOrQueue` refuses to type into it, so the next recipient is tried as for any refusal.
 */
function homeRoster(): ReturnType<typeof readAgents> {
  try {
    return readAgents(undefined, { session: homeSeatSession() });
  } catch (error) {
    return unknownRoster(error);
  }
}

/** The roster of a host whose session cannot be told (`error`): none, said on stderr. Any other `error` was not expected, and is thrown on. */
function unknownRoster(error: unknown): null {
  if (!(error instanceof SeatSessionRefusal)) throw error;
  process.stderr.write(`${describeError(error)}\n`);
  return null;
}

/**
 * The real queue: `prompt:session`'s and the gate's own, imported only when a message arrives. Each order is typed in the herdr session `seatSession` answers (this host's by default), asked per
 * order, so a host that cannot say it is a refusal of that order and not a throw out of the listener.
 * The queue file `prompt:session` and the gate resolve from no `--ledger`: asked of `wake.ts`, so the file's name is defined once, there.
 */
export async function realQueue(seatSession: () => string = homeSeatSession): Promise<QueuePort> {
  const [session, wake, { drainWhenFree }] = await Promise.all([import("../sessions/prompt-session.ts"), import("../ticket-mode/seat-prompt/handoff-queue.ts"), import("../seat/seat-drain.ts")]);
  const { promptOrQueue, defaultRun, attributed, EXIT, STANCE, NOT_QUEUED_PREFIX } = session;
  const promptInHostSession = inHostSession(promptOrQueue, { seatSession, liaisonRoot: liaisonTranscripts() });
  return { promptOrQueue: promptInHostSession, run: defaultRun, NOT_QUEUED_PREFIX, attributed, EXIT, STANCE, drainWhenFree, handoffId: wake.handoffId, readHandoffs: wake.readHandoffs, defaultQueuePath: () => wake.handoffQueuePath(wake.ledgerPathFrom([])) };
}

/**
 * `promptOrQueue`, typing each order in the herdr session `seatSession` answers, and checking the liaison's window against `liaisonRoot`, its own transcripts, when that is known
 * (a ticket host): without it the compact check reads every transcript on the machine and can take another session's for the liaison's.
 * @param promptOrQueue the queue's own delivery
 * @param where the herdr session to type in, and the liaison's transcript folder
 * @param where.seatSession answers the herdr session, per order
 * @param where.liaisonRoot the liaison's own transcript folder, or undefined to keep the machine-wide search
 */
export function inHostSession<Order extends { label: string; session?: string; contextRoot?: string }, Answer>(
  promptOrQueue: (order: Order) => Answer, { seatSession, liaisonRoot }: { seatSession: () => string; liaisonRoot: string | undefined },
): (order: Order) => Answer {
  return (order) => promptOrQueue({ session: seatSession(), ...(order.label === RECIPIENT && liaisonRoot !== undefined ? { contextRoot: liaisonRoot } : {}), ...order });
}
