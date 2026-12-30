/**
 * A planned send, delivered: refused when it cannot be routed, ticked where it stands when a resolved ask can be, and otherwise sent.
 */

import { firstLineOf } from "../asks/ask-fold.ts";
import { askFields, refusalFor } from "../asks/ask-row.ts";
import type { Decision, Effects, LedgerExtraBound, SendBound, SendPlan } from "../core.types.ts";
import { isAnnouncementAsking } from "../ledger/audit.ts";
import { STATUS } from "../ledger/ledger.ts";
import { AUDIENCE, AUDIENCES } from "../providers/provider-contract/audience.ts";
import { stateFingerprint } from "../watch/event.ts";
import type { MessagingEvent } from "../watch/event.types.ts";
import { attemptSend } from "./attempt-send.ts";
import { buttonsFor, composeText, spokenEvent } from "./compose.ts";
import { refuse, refuseAsking, refuseUndeclared } from "./refusals.ts";

/**
 * Delivers a planned send. An ask names a row, or its kind declares why it has none, or it is refused at send, so a ticked or listed ask has a record to point at.
 * @param context the messenger's effects
 * @param event the event to deliver
 * @param plan the send the event was planned as
 */
export async function deliver(context: Effects, event: MessagingEvent, plan: SendPlan): Promise<Decision> {
  const { audience } = plan;
  const { config, provider, refusesAskingAnnouncements } = context;
  if (audience === undefined || !AUDIENCES.includes(audience)) return refuseUndeclared(context, event);
  if (refusesAskingAnnouncements && audience === AUDIENCE.announcement && isAnnouncementAsking(event.key, event.text)) return refuseAsking(context, event);
  const policy = config.kinds[event.kind]; const isAsked = audience === AUDIENCE.ask;
  const refusal = isAsked ? refusalFor({ key: event.key, rowLess: policy.rowLess }) : null;
  if (refusal !== null) return refuse(context, event, refusal);
  const told = provider.capabilities.spoken === true ? spokenEvent(event) : event;
  if (isAsked && plan.kind === "cleared") { const ticked = await tickInPlace(context, told); if (ticked !== null) return ticked; }
  return sendMessage({ context, event, plan, told, audience });
}

/**
 * Sends one message for an event. A cleared notice replies under the message it clears, except in the one-way channel, where it stands alone and carries the text saying what it clears. With one destination, an announcement is in the chairman's chat and threads as it always did.
 * @param options the messenger's effects, the event, its plan, the spoken form of it and its audience
 * @param options.context the messenger's effects
 * @param options.event the event as observed
 * @param options.plan the plan the message was made from
 * @param options.told the event as it is said, which a voice may read differently
 * @param options.audience who the message is for
 */
async function sendMessage({ context, event, plan, told, audience }: SendBound): Promise<Decision> {
  const { state, maxText, config, provider } = context;
  const policy = config.kinds[event.kind];
  const known = state.get(event.key);
  const text = composeText(told, plan, { maxText, reminderMax: config.reminders.max });
  const isToChannel = audience === AUDIENCE.announcement && (provider.capabilities.destinations ?? 1) >= AUDIENCES.length;
  const repliesUnderOriginal = !isToChannel && plan.kind === "cleared" && provider.capabilities.replies && known?.messageRef;
  const message = { text, silent: policy.silent, audience, replyTo: repliesUnderOriginal ? known?.messageRef ?? undefined : undefined, ...buttonsFor(event, plan, provider.capabilities) };
  const extra = ledgerExtra({ context, event, plan, told, text, asked: audience === AUDIENCE.ask });
  const { status } = await attemptSend(context, message, { key: event.key, extra });
  return { key: event.key, action: status === STATUS.sent ? { first: "sent", update: "updated", reminder: "reminded", cleared: "cleared" }[plan.kind] : status };
}

/**
 * The fields a delivery line carries besides its key. The ledger keeps the text AS SENT: what the chairman was shown is the one thing a later reading must not have to rebuild. An ask also keeps its record (`asks/ask-row.ts`): which ask, which row, and for a clearing the outcome it ended with.
 * @param options the messenger's effects, the event, its plan, the spoken form, the text sent and whether it asks
 * @param options.context the messenger's effects
 * @param options.event the event as observed
 * @param options.plan the plan the message was made from
 * @param options.told the event as it is said
 * @param options.text the text as sent
 * @param options.asked whether the message asks the chairman something
 */
function ledgerExtra({ context, event, plan, told, text, asked }: LedgerExtraBound) {
  const { asks, config } = context;
  const policy = config.kinds[event.kind];
  const askRecord = asked ? askFields(asks.state, { key: event.key, kind: plan.kind, rowLess: policy.rowLess }) : {};
  const outcome = plan.kind === "cleared" ? { outcome: firstLineOf(told.text) } : {};
  return { kind: plan.kind, stateHash: stateFingerprint(event), reminder: plan.reminder ?? null, text, audience: plan.audience, ...askRecord, ...outcome };
}

/**
 * A resolved ask is TICKED where it stands and sends nothing (#4745). When it cannot be (no provider edit, no message the ledger knows, or the edit
 * failed and said so on a line), the old "cleared" message is the answer, so a resolved ask is never left unticked AND unannounced.
 * @param effects the messenger's effects
 * @param effects.asks the asks kept by the provider
 * @param event the resolved event to tick
 */
async function tickInPlace({ asks }: Effects, event: MessagingEvent): Promise<Decision | null> {
  const outcome = firstLineOf(event.text);
  return (await asks.tickResolved({ key: event.key, outcome })) ? { key: event.key, action: "cleared" } : null;
}
