// @ts-check
/**
 * How many of one target's queued orders fit in one delivery, each charged at its rendered size. It imports no row-mode module (see `handoff-batch.ts`).
 *
 * @module
 */
import { declaresDecision, waitedFor } from "../handoff-queue.ts";
import type { FitBatchOptions, FittableOrder, FittedBatch, FittingArguments, OrderCharge, OrderHeading,QueuedAt } from "./fitting.types.ts";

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

const oldestFirst = (a: QueuedAt, b: QueuedAt) => Number(a.queuedAt ?? 0) - Number(b.queuedAt ?? 0);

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
export function fitBatch<T extends FittableOrder>(handoffs: readonly T[], budget: number, options: FitBatchOptions = {}): FittedBatch<T> {
  const { now = Date.now(), labelBytes = YOU_PLACEHOLDER_BYTES } = options;
  const queue = [...handoffs].toSorted(oldestFirst);
  const take = queue.slice(0, fittingCount({ queue, budget, now, labelBytes }));
  return { take, held: queue.slice(take.length) };
}

function fittingCount<T extends FittableOrder>({ queue, budget, now, labelBytes }: FittingArguments<T>): number {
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
function chargeFor(charge: OrderCharge) {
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
export function orderHeading(heading: OrderHeading) {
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
