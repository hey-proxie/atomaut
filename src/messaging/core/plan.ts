/**
 * WHAT TO DO ABOUT ONE OBSERVED EVENT, from what the ledger says about its key. Pure: nothing here reads a clock or writes a line.
 */

import type { Config, HoldDown, OpenState, Plan, PlanSite, PlanTiming, ReminderSite } from "../core.types.ts";
import { planAbandonment } from "../give-up.ts";
import type { KeyRecord } from "../ledger/ledger.types.ts";
import { AUDIENCE } from "../providers/provider-contract/audience.ts";
import { stateFingerprint } from "../watch/event.ts";
import type { MessagingEvent } from "../watch/event.types.ts";

/**
 * What to do about one observed event. Pure: the same inputs always give the same plan.
 *
 * `record` is what the ledger says about this key. A plan to send carries the audience its kind declared.
 * @param event the observed event
 * @param record what the ledger says about its key, if anything
 * @param options the current time and the resolved configuration
 * @param options.nowMs the current time, in epoch milliseconds
 * @param options.config the resolved numbers, and whether the provider keeps the asks' record
 */
export function planNotification(event: MessagingEvent, record: KeyRecord | undefined, { nowMs, config }: PlanTiming): Plan {
  const plan = planWhatToDo({ event, record, nowMs, config });
  return plan.action === "send" ? { ...plan, audience: config.kinds[event.kind].audience } : plan;
}

/**
 * A stale observation of an episode that already ended is not a recurrence, and a new episode waits out its kind's hold-down, so a problem that clears in time is never announced.
 * @param options the observed event, what the ledger says about its key, the current time and the config
 * @param options.event the observed event
 * @param options.record what the ledger says about its key, if anything
 * @param options.nowMs the current time, in epoch milliseconds
 * @param options.config the resolved numbers
 */
function planWhatToDo({ event, record, nowMs, config }: PlanSite): Plan {
  const open = record?.open ?? false;
  const clearedAt = record?.clearedAt ?? null;
  if (!open && clearedAt !== null && event.firstSeenAt <= clearedAt) return { action: "none", why: "already-cleared" };
  if (event.resolved) return planResolution(record, { open });
  const policy = config.kinds[event.kind];
  if (!open) return planAbandonment(record, policy.giveUp, nowMs) ?? planFirstSend(event, policy, nowMs);
  if (record && record.stateHash !== stateFingerprint(event)) return { action: "send", kind: "update" };
  return planReminder({ record, policy, nowMs, config });
}

function planFirstSend({ firstSeenAt }: MessagingEvent, { holdDownMs }: HoldDown, nowMs: number): Plan {
  return nowMs - firstSeenAt < holdDownMs ? { action: "none", why: "held" } : { action: "send", kind: "first" };
}

/**
 * Resolved before the chairman was told anything, it tells him nothing: that is the point of the hold-down. If only an unsent digest names it, the event is withdrawn, since a cleared for something he never saw would be noise and the digest must stop naming it.
 * @param record what the ledger says about its key, if anything
 * @param state whether the event is open, and so was told
 * @param state.open whether the chairman was told and the episode is still open
 */
function planResolution(record: KeyRecord | undefined, { open }: OpenState): Plan {
  if (!open) return { action: "none", why: "resolved-before-sent" };
  return record?.pending ? { action: "withdraw" } : { action: "send", kind: "cleared" };
}

/**
 * An event still waiting for its digest has told nobody anything yet, so it is `held-back` and not a duplicate. A kept ask is listed in the pinned message rather than reminded, since a second message a day would be the growth the list replaces. Otherwise reminders stop at the maximum and then silence lasts until the state changes, and a release, milestone or watch is a fact rather than a condition, so it is told once and never reminded.
 * @param options the key's record, the kind's policy, the current time and the config
 * @param options.record what the ledger says about the key, if anything
 * @param options.policy the kind's policy
 * @param options.nowMs the current time, in epoch milliseconds
 * @param options.config the resolved numbers, and whether the provider keeps the asks' record
 */
function planReminder({ record, policy, nowMs, config }: ReminderSite): Plan {
  if (config.asksKept === true && policy.audience === AUDIENCE.ask) return { action: "none", why: "listed" };
  if (!record || !policy.remind || isReminderSpent(record, config, nowMs)) return { action: "none", why: record?.pending ? "held-back" : "duplicate" };
  return { action: "send", kind: "reminder", reminder: record.reminders + 1 };
}

/**
 * Whether the reminders for an open record are used up, or the last one was too recent.
 * @param record what the ledger says about the key
 * @param config the resolved numbers
 * @param nowMs the current time, in epoch milliseconds
 */
function isReminderSpent(record: KeyRecord, config: Config, nowMs: number): boolean {
  return record.reminders >= config.reminders.max || nowMs - record.lastNotifiedAt < config.reminders.everyMs;
}
