/**
 * What of the handoff queue rides in one wake: which FYIs go with a real order, and the orders batched into one delivery that fits an argument.
 *
 * This file imports no row-mode module, so the liaison's early delivery (`seat-drain.ts`) reaches none.
 *
 * @module
 */

import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import { CONTEXT_PLACEHOLDER } from "./delivered-text.ts";
import { FYI_STALE_MS, declaresDecision, isLeadSeat, waitedFor } from "./handoff-queue.ts";

/**
 * Splits the queue into what this tick may deliver, what stays held, and what has expired.
 *
 * An FYI is luggage on a real order: delivered alone, it would wake its seat to say nothing was asked, so the seats with a real order this tick take their FYIs in the same batch. The gate's own orders carry theirs through `ridingGateOrders`, and every other FYI is held; one past `FYI_STALE_MS` is expired, dropped by the caller with a line and never delivered late.
 *
 * @param handoffs the queued orders for every target
 * @param options the clock and the lead-seat test
 * @param options.now the time, which ages each FYI
 * @param options.isLead tells whether a label is a lead seat
 */
export function foldFyis<T extends {id: string, session: string, queuedAt?: number, decision?: boolean, fyi?: boolean, resume?: boolean}>(handoffs: readonly T[], { now = Date.now(), isLead = isLeadSeat }: { now?: number; isLead?: (label: string) => boolean; } = {}): { deliver: T[]; held: T[]; expired: T[]; } {
  const fyis = handoffs.filter((h) => holdsAsFyi(h, isLead));
  const real = handoffs.filter((h) => !fyis.includes(h));
  const expired = fyis.filter((h) => now - Number(h.queuedAt ?? 0) >= FYI_STALE_MS);
  const live = fyis.filter((h) => !expired.includes(h));
  const waking = new Set(real.map((h) => h.session));
  return { deliver: [...real, ...live.filter((h) => waking.has(h.session))], held: live.filter((h) => !waking.has(h.session)), expired };
}

/**
 * Whether a queued order is an FYI that must not wake its seat: `prompt:session` held it at write time (`fyi`), it declares no decision, it is addressed to a lead seat, and it is not a re-send of an order a restart killed (`resume`).
 *
 * An undeclared order reads as an FYI, so the flag is read here and never re-derived from a missing decision: an order the chairman queued as a real one, or one written before the field existed, is never held.
 *
 * @param handoff the queued order
 * @param handoff.session the label of the seat it is for
 * @param handoff.decision whether its sender declared it an ask for an answer
 * @param handoff.fyi whether `prompt:session` held it as an FYI
 * @param handoff.resume whether it re-sends an order a restart killed
 * @param isLead tells whether a label is a lead seat
 */
export function holdsAsFyi(handoff: { session: string; decision?: boolean; fyi?: boolean; resume?: boolean; }, isLead: (label: string) => boolean = isLeadSeat) {
  return handoff.fyi === true && !declaresDecision(handoff) && handoff.resume !== true && isLead(handoff.session);
}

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
export function handoffBatches(handoffs: readonly {
        id: string; session: string; prompt: string; queuedAt?: number;
        decision?: boolean;
    }[],
  { now = Date.now(), budget = HANDOFF_BATCH_BYTES, roster = [] }: { now?: number; budget?: number; roster?: readonly string[]; } = {}): { session: string; causeKey: string; prompt: string; ids: string[]; }[] {
  return [...groupBySession(handoffs).values()].map((forSession) => batchForSession(forSession, { now, budget, roster }));
}

function groupBySession<T extends { session: string; }>(handoffs: readonly T[]): Map<string, T[]> {
  const bySession = new Map<string, T[]>();
  for (const h of handoffs) bySession.set(h.session, [...(bySession.get(h.session) ?? []), h]);
  return bySession;
}

function batchForSession(forSession: Parameters<typeof handoffBatches>[0][number][], { now, budget, roster }: { now: number; budget: number; roster: readonly string[]; }) {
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
function batchedOrder(take: readonly { session: string; prompt: string; queuedAt?: number; decision?: boolean; resume?: boolean; }[], held: readonly unknown[], now: number) {
  const body = take.map((h, i) => `${orderHeading({ order: h, index: i, total: take.length, now })}${h.prompt}`).join("\n\n");
  return {
    session: take[0].session,
    ...(take.some((h) => h.resume === true) ? { resume: true } : {}),
    causeKey: `handoff/${take[0].session}/batch-of-${take.length}`,
    prompt: batchedPrompt({ take, held, now, body }),
  };
}

function batchedPrompt({ take, held, now, body }: { take: Parameters<typeof batchedOrder>[0]; held: Parameters<typeof batchedOrder>[1]; now: number; body: string; }): string {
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
export function decisionHeader(take: readonly { decision?: boolean; }[]): string {
  const numbers = take.flatMap((h, i) => (declaresDecision(h) ? [i + 1] : []));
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
export function handoffOrder(handoff: { id: string; session: string; prompt: string; queuedAt?: number; resume?: boolean; }, now: number = Date.now()) {
  const waited = waitedFor(now - Number(handoff.queuedAt ?? now));
  return {
    session: handoff.session,
    causeKey: handoff.id,
    ...(handoff.resume === true ? { resume: true } : {}),
    prompt: `${handoff.prompt}\n\n(Queued ${waited} ago: \`prompt:session\` could not deliver `
      + "this when it was written, because you were mid-turn, so the gate held it until you were between "
      + "tasks. Re-read anything it names -- a head may have moved since.)",
  };
}

/**
 * The widest name `route` could substitute into this target's batch.
 *
 * It is exact for a named session and worst-case for the pool, because the batch is built before the routing decision and its charge must hold for every label that decision could produce. An empty roster charges the placeholder, since `deliver` then refuses the batch and no argv is built.
 *
 * @param session the target's session label, `engineers` for the pool
 * @param roster the labels of the engineers pool
 */
export function targetLabelBytes(session: string, roster: readonly string[] = []): number {
  if (session !== "engineers") return Buffer.byteLength(session, "utf8");
  const widths = roster.map((label) => Buffer.byteLength(label, "utf8"));
  return widths.length === 0 ? YOU_PLACEHOLDER_BYTES : Math.max(...widths);
}

/**
 * What rides on top of the orders, reserved before the first one is charged: the batch header plus `addressed`'s prefix and footer.
 *
 * The reserve is about double the 2,076 bytes measured on a rendered batch, because that prose will be edited, and prose that outgrows the reserve must fail a test rather than an `execFileSync`.
 */
export const BATCH_WRAPPER_BYTES = 4 * 1024;

const oldestFirst = (a: { queuedAt?: number; }, b: { queuedAt?: number; }) => Number(a.queuedAt ?? 0) - Number(b.queuedAt ?? 0);

/** The blank line `batchedOrder` joins consecutive orders with -- charged like everything else. */
const ORDER_SEPARATOR_BYTES = 2;

/**
 * The placeholder `addressed` expands to the target's name, so the authored text is not what is rendered.
 *
 * A budget that charged `<you>` at its own width let a prompt repeating it render far past the budget and the kernel's ceiling.
 */
const YOU_PLACEHOLDER = "<you>";

const YOU_PLACEHOLDER_BYTES = Buffer.byteLength(YOU_PLACEHOLDER, "utf8");

/**
 * The orders for one target that fit in one delivery, oldest first.
 *
 * Oldest first, so that no order starves behind newer ones. The first order is taken whatever its size, since skipping it is that starvation; if it exceeds the kernel's ceiling too, herdr refuses it and the refusal is printed. The budget is spent before the loop, and each order is charged its rendered size, because budgeting the authored text alone let many small orders render an argv the kernel refuses.
 *
 * @param handoffs the queued orders for one target
 * @param budget the byte budget the batch is filled within
 * @param options the batch's clock, and the width of the name its `<you>` carries
 * @param options.now the time, for the "queued ... ago" each order's heading states
 * @param options.labelBytes the width of the name `addressed` puts in this batch's `<you>`; the default charges no expansion, for a caller with no target
 */
export function fitBatch<T extends {prompt: string, queuedAt?: number}>(handoffs: readonly T[], budget: number, options: { now?: number; labelBytes?: number } = {}): { take: T[]; held: T[]; } {
  const { now = Date.now(), labelBytes = YOU_PLACEHOLDER_BYTES } = options;
  const queue = [...handoffs].sort(oldestFirst);
  const take = queue.slice(0, fittingCount({ queue, budget, now, labelBytes }));
  return { take, held: queue.slice(take.length) };
}

function fittingCount<T extends {prompt: string, queuedAt?: number}>({ queue, budget, now, labelBytes }: { queue: readonly T[]; budget: number; now: number; labelBytes: number; }): number {
  let used = BATCH_WRAPPER_BYTES;
  for (const [index, order] of queue.entries()) {
    if (index > 0 && used + chargeFor({ order, queued: queue.length, now, labelBytes }) > budget) return index;
    used += chargeFor({ order, queued: queue.length, now, labelBytes });
  }
  return queue.length;
}

/**
 * What one order adds to the rendered delivery: its own bytes as rendered, its heading and its separator.
 *
 * The heading is charged at its widest position, since over-charging costs a long batch its last entry at worst, while under-charging costs the delivery. `labelBytes` has no default here, since a default that charged no expansion would under-charge; `fitBatch`'s default is safe only because the path to `execFileSync` always supplies the real width.
 *
 * @param charge the order and the batch it is charged in
 * @param charge.order the queued order
 * @param charge.order.prompt the order's authored text
 * @param charge.order.queuedAt when it was queued, in milliseconds
 * @param charge.order.decision whether its sender declared it an ask for an answer
 * @param charge.queued how many orders the batch being filled holds
 * @param charge.now the time, for the waiting its heading states
 * @param charge.labelBytes the width of the name `addressed` puts in `<you>`
 */
function chargeFor(charge: { order: { prompt: string; queuedAt?: number; decision?: boolean; }; queued: number; now: number; labelBytes: number; }) {
  const { order, queued, now, labelBytes } = charge;
  return Buffer.byteLength(order.prompt, "utf8")
    + expansionBytes(order.prompt, labelBytes)
    + Buffer.byteLength(orderHeading({ order, index: queued - 1, total: queued, now }), "utf8")
    + ORDER_SEPARATOR_BYTES;
}

/**
 * One order's heading inside a batch, written by `batchedOrder` and charged by `fitBatch` from this one function, so the two cannot disagree about what an order costs.
 *
 * A budget counts the rendered argv, not the authored text, since the heading and wrapper ride on top of it and an argv past the kernel's ceiling is refused whole. A declared decision is tagged here as well as listed in the header, so a reader who reaches the order without the list still sees it.
 *
 * @param heading the order and its place in the batch
 * @param heading.order the queued order
 * @param heading.order.prompt the order's authored text
 * @param heading.order.queuedAt when it was queued, in milliseconds
 * @param heading.order.decision whether its sender declared it an ask for an answer
 * @param heading.index the order's place in its batch, from zero
 * @param heading.total how many orders the batch holds
 * @param heading.now the time, for the waiting it states
 */
function orderHeading(heading: { order: { prompt: string; queuedAt?: number; decision?: boolean; }; index: number; total: number; now: number; }) {
  const { order, index, total, now } = heading;
  const tag = declaresDecision(order) ? " (DECISION)" : "";
  return `--- ORDER ${index + 1} of ${total}${tag}, queued `
    + `${waitedFor(now - Number(order.queuedAt ?? now))} ago ---\n`;
}

/**
 * What an order gains when `addressed` substitutes a name of `labelBytes` for each `<you>`.
 *
 * It is zero, never negative, when the name is no wider than the placeholder: a shorter name renders a shorter argv, which under-spends the budget safely, while only growth can reach the kernel's ceiling.
 *
 * @param prompt the order's authored text
 * @param labelBytes the width of the name that replaces each `<you>`
 */
function expansionBytes(prompt: string, labelBytes: number): number {
  const grown = labelBytes - YOU_PLACEHOLDER_BYTES;
  if (grown <= 0) return 0;
  return (prompt.split(YOU_PLACEHOLDER).length - 1) * grown;
}
