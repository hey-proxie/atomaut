import { createAsks } from "./asks/asks.ts";
import type { Decision, Effects, EventRead, LedgerWriterSite, LimiterSite, MessengerOptions, Observation, ObservationTest } from "./core.types.ts";
import { kindOf, resolveConfig } from "./core/config.ts";
import { deliver } from "./core/deliver.ts";
import { flushAnnouncements, flushAsks, heldAnnouncements, isAnnouncement } from "./core/digests.ts";
import { giveUp } from "./core/give-up.ts";
import { planNotification } from "./core/plan.ts";
import { createRateLimiter } from "./core/rate-limit.ts";
import { HALF } from "./ledger/audit.ts";
import type { createLedger } from "./ledger/ledger.ts";
import { applyLine, deliveredTimestamps, deliveryLine, describeError, foldLedger,STATUS } from "./ledger/ledger.ts";
import type { LedgerLine } from "./ledger/ledger.types.ts";
import { normalizeEvent } from "./watch/event.ts";
import type { MessagingEvent } from "./watch/event.types.ts";

export { composeDigest } from "./answers/digest-text.ts";

/**
 * THE AUDIENCE GUARD (a11ign#5112, agent-org#1222): with the flag ON, `deliver()` refuses an announcement whose text asks the chairman something, before any send.
 * `isAnnouncementAsking` (`audit.ts`) is the one predicate, so the guard and the detector cannot disagree about what an ask is. OFF, nothing is refused and the
 * detector alone records, as it always did. A machinery flag (`machinery-flag.ts`), read by the caller, which passes the answer in: this module reads no state file.
 */
export const REFUSE_ASKING_ANNOUNCEMENTS_FLAG = "messaging.refuseAskingAnnouncements";

/**
 * `now` returns epoch milliseconds. Nothing else in the core reads the clock, the filesystem path or the network.
 * The hourly cap survives a restart, since the hour's allowance is what the ledger says went out. An event still open after a refusal is asked again on the next tick, and one held text is one line because the refusals already written are read back.
 * @param options the provider, ledger, clock and overrides the messenger is built from
 * @param options.provider the messaging provider, with its capabilities
 * @param options.ledger the delivery ledger
 * @param options.now the clock, in epoch milliseconds
 * @param options.config overrides for the default kinds, reminders and rate
 * @param options.refusesAskingAnnouncements whether an announcement that asks is refused
 * @param options.onMisuse called with each refusal, for the failure ledger
 */
export function createMessenger({ provider, ledger, now, config: overrides, refusesAskingAnnouncements = false, onMisuse = () => {} }: MessengerOptions) {
  const resolved = resolveConfig(overrides);
  const { history, state, refusedBefore } = readLedger(ledger);
  const asks = createAsks({
    provider, history, now, noteDelivered: () => limiter.noteDelivered(), append: (fields) => record(fields),
    audienceOf: (key) => resolved.kinds[kindOf(key)]?.audience,
  });
  const limiter = limiterFor({ provider, config: resolved, now, history });
  const record = ledgerWriter({ ledger, provider, state, asks });
  const context: Effects = { provider, limiter, record, state, asks, config: { ...resolved, asksKept: asks.kept }, now, maxText: provider.capabilities.maxText, refusedBefore, refusesAskingAnnouncements, onMisuse };
  return { tick: (events: unknown[]) => tickAll(context, events) };
}

function readLedger(ledger: ReturnType<typeof createLedger>) {
  const history = ledger.read();
  const state = foldLedger(history);
  const refusedBefore = new Set(history.filter((line) => line.misuse === HALF.question).map((line) => `${line.key}\t${line.stateHash}`));
  return { history, state, refusedBefore };
}

function limiterFor({ provider, config, now, history }: LimiterSite) {
  const limiter = createRateLimiter({
    now, ratePerSecond: provider.capabilities.ratePerSecond, burst: config.rate.burst,
    hourlyCap: config.rate.hourlyCap, windowMs: config.rate.windowMs,
  });
  for (const at of deliveredTimestamps(history)) limiter.noteDelivered(at);
  return limiter;
}

function ledgerWriter({ ledger, provider, state, asks }: LedgerWriterSite) {
  return (fields: Record<string, unknown>): LedgerLine => {
    const line = ledger.append(deliveryLine({ provider: provider.id, ...fields } as Parameters<typeof deliveryLine>[0]));
    applyLine(state, line);
    asks.apply(line);
    return line;
  };
}

/**
 * One tick: the asks' digest, the events, the announcements' digest, the open-asks list. While announcements wait for their digest, the announcements this tick observes are
 * observed after it: so a free slot goes to a new ask before the backlog, and a held announcement's digest has gone before it is observed again.
 * @param context the messenger's effects
 * @param events the raw events the tick observes
 */
async function tickAll(context: Effects, events: unknown[]): Promise<Decision[]> {
  const asked = await flushAsks(context);
  const observed = events.map((raw) => ({ raw, read: readEvent(raw) }));
  const isAfterDigest = afterDigestOf(context);
  return [
    ...asked,
    ...(await observeAll(context, observed.filter((each) => !isAfterDigest(each)))),
    ...(await flushAnnouncements(context)),
    ...(await observeAll(context, observed.filter(isAfterDigest))),
    ...(await context.asks.syncList()),
  ];
}

/** Whether an observation is made after the announcements' digest: an announcement's, while announcements wait. Read from `context` before the tick's events, which may add to them. */
function afterDigestOf(context: Effects): ObservationTest {
  const isBacklogged = heldAnnouncements(context).length > 0;
  return ({ read }) => isBacklogged && isAnnouncement(context, read);
}

async function observeAll(context: Effects, observed: Observation[]): Promise<Decision[]> {
  const decisions: Decision[] = [];
  for (const { raw, read } of observed) {
    decisions.push("event" in read ? await observeOne(context, read.event) : recordInvalid(context, raw, read.error));
  }
  return decisions;
}

function readEvent(raw: unknown): EventRead {
  try {
    return { event: normalizeEvent(raw) };
  } catch (error) {
    return { error };
  }
}

/** A malformed `raw` event is a watcher bug and must be loud (`error` says why, `record` writes it), but it must not stop the well-formed ones behind it. */
function recordInvalid({ record }: Effects, raw: unknown, error: unknown): Decision {
  const rawKey = raw !== null && typeof raw === "object" && "key" in raw ? raw.key : undefined;
  const key = typeof rawKey === "string" ? rawKey : null;
  record({ key, status: STATUS.invalid, error: describeError(error) });
  return { key: key ?? "", action: "invalid" };
}

/**
 * Plans and acts on one observed event. A held or duplicate observation writes no line: it is not an attempt, and repeated ticks must not write one line each.
 * @param context the messenger's effects
 * @param event the observed event
 */
async function observeOne(context: Effects, event: MessagingEvent): Promise<Decision> {
  const { state, now, config, record } = context;
  const plan = planNotification(event, state.get(event.key), { nowMs: now(), config });
  if (plan.action === "none") return { key: event.key, action: plan.why };
  if (plan.action === "give-up") return giveUp(context, event, plan);
  if (plan.action === "withdraw") {
    record({ key: event.key, status: STATUS.withdrawn, kind: "withdrawn" });
    return { key: event.key, action: "withdrawn" };
  }
  return deliver(context, event, plan);
}
