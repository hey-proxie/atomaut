/**
 * The asks of open pull requests that no live session owns: which red or long-approved pull request is asked of `orchestrator`, and the order that carries each ask.
 * The flag that turns the asks on is read where the orders are decided, so this module makes an ask only when it is called.
 */
import { CAUSE_OF_STALL, STALL_REASON } from "./pr-orders/pr-gate-readings.ts";
import type { OwnerlessAsk, UnarmedOrder } from "./ownerless-asks.types.ts";

/** The flag `prs.ownerlessAsk`, default off. With it on, a red pull request the chairman opened with no session on it keeps its red build's order, addressed to `OWNERLESS_ASK_SESSION` instead of being withheld. */
export const OWNERLESS_ASK_FLAG = "prs.ownerlessAsk";
/** The reader an ownerless red pull request is asked of: `orchestrator` can re-lane it to a session that should fix it, or close it. */
export const OWNERLESS_ASK_SESSION = "orchestrator";
/**
 * The order re-addressed to the reader of an ownerless pull request. Its causeKey moves with the session, as `toDependencyBotWorker`'s
 * does, from the session the order was made to (`ceo`, or `product-manager` for a dead owner). Its prompt OPENS WITH the ask: the pull request, the owner source
 * it was found under and the minutes it has held, so the reader needs no history to act on it.
 * @param order the order the gate made
 * @param ask the ask the pull request is under
 */
export function toOrchestrator(order: any, ask: OwnerlessAsk) {
  return { ...order, session: OWNERLESS_ASK_SESSION, prompt: `${askSentence(ask)} ${order.prompt}`, causeKey: order.causeKey.replace(`${order.session}/`, () => `${OWNERLESS_ASK_SESSION}/`) };
}

/**
 * The sentence that opens every ask: the pull request, its owner source and how long it has held.
 * @param ask the ask to describe
 */
function askSentence(ask: OwnerlessAsk): string {
  const held = ask.minutes === null ? "for a time no read gives" : `for ${ask.minutes} min`;
  const state = ask.reason === STALL_REASON.UNARMED ? "approved and out of the merge queue" : "stalled on its own checks";
  return `ASKED OF YOU, the reader, because no live session owns ${ask.mention}: its owner source is \`${ask.source}\`, and it has been ${state} ${held}.`;
}

/**
 * The order for an approved pull request out of the queue, addressed to `OWNERLESS_ASK_SESSION`, one per asked pull request. `decide` makes no
 * per-pull-request order for `pr-green-unarmed`: `greenUnarmedOrders` makes ONE order for the machine, to product-manager, naming every unarmed pull request at once.
 * So an approved pull request nobody owns would otherwise reach no reader it could act for. The aggregate is left as it was. Nothing here is withheld, because the
 * ask IS the order. PURE.
 * @param asks the asks of this tick, keyed by subject
 */
export function ownerlessUnarmedOrders(asks: Map<string, OwnerlessAsk>): UnarmedOrder[] {
  const cause = (CAUSE_OF_STALL as Record<string, string>)[STALL_REASON.UNARMED];
  return [...asks].filter(([, ask]) => ask.reason === STALL_REASON.UNARMED).map(([subject, ask]) => ({
    session: OWNERLESS_ASK_SESSION,
    cause,
    subject,
    discriminator: STALL_REASON.UNARMED,
    prompt: `${askSentence(ask)} It is green on every required check and not held, and nothing has armed it. Arm it with `
      + `\`node packages/agent-org/src/pulls/arm-pr.ts --pr=${ask.number} --repo=${ask.repo}\` if it should merge, or put a \`hold:\` label on it if it should not.`,
    causeKey: `${OWNERLESS_ASK_SESSION}/${cause}/${subject}`,
  }));
}
