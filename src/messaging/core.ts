import { composeAnnouncementDigest, composeDigest, fit } from "./answers/digest-text.ts";
import { inFormFor, spokenForm } from "./answers/spoken.ts";
import { firstLineOf } from "./asks/ask-fold.ts";
import { askFields, refusalFor } from "./asks/ask-row.ts";
import { createAsks } from "./asks/asks.ts";
import type { Attempted, ButtonCapability, ButtonsOf, Config, ConfigOverrides, Decision, DigestSend, Effects, EventRead, HeldEntry, HoldDown, LedgerExtraBound, LedgerWriterSite, LimiterSite, MessengerOptions, Observation, ObservationTest, OpenState, OutgoingSend, Plan, PlanSite, PlanTiming, ReminderSite, SendBound, SendPlan, SendResult, TextLimits } from "./core.types.ts";
import type { GiveUp } from "./give-up.ts";
import { giveUp, planAbandonment, RELEASE_GIVE_UP } from "./give-up.ts";
import { excerptOf, HALF, isAnnouncementAsking, refusalEventOf } from "./ledger/audit.ts";
import type { createLedger } from "./ledger/ledger.ts";
import { applyLine, deliveredTimestamps, deliveryLine, describeError, foldLedger, STATUS } from "./ledger/ledger.ts";
import type { KeyRecord, LedgerLine } from "./ledger/ledger.types.ts";
import { AUDIENCE, AUDIENCES } from "./providers/provider-contract/audience.ts";
import { createRateLimiter, DEFAULT_RATE } from "./rate-limit.ts";
import { normalizeEvent, stateFingerprint } from "./watch/event.ts";
import type { MessagingEvent } from "./watch/event.types.ts";
export { composeDigest } from "./answers/digest-text.ts";


const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DIGEST_KEY_PREFIX = "digest:";

/**
 * THE AUDIENCE GUARD (a11ign#5112, agent-org#1222): with the flag ON, `deliver()` refuses an announcement whose text asks the chairman something, before any send.
 * `isAnnouncementAsking` (`audit.ts`) is the one predicate, so the guard and the detector cannot disagree about what an ask is. OFF, nothing is refused and the
 * detector alone records, as it always did. A machinery flag (`machinery-flag.ts`), read by the caller, which passes the answer in: this module reads no state file.
 */
export const REFUSE_ASKING_ANNOUNCEMENTS_FLAG = "messaging.refuseAskingAnnouncements";

/**
 * A request needs the chairman and is a row's, so it is an ask that is refused without a row; everything else is told to him and asks nothing.
 * The summary is the only silent message, since there are no quiet hours, and a release, milestone or watch is news, so it is not silent.
 */
export const DEFAULT_CONFIG = Object.freeze({
  kinds: Object.freeze({
    request: Object.freeze({ holdDownMs: 0, remind: true, silent: false, audience: AUDIENCE.ask, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    incident: Object.freeze({ holdDownMs: 30 * MINUTE_MS, remind: true, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    summary: Object.freeze({ holdDownMs: 0, remind: false, silent: true, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    release: Object.freeze({ holdDownMs: 0, remind: false, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: RELEASE_GIVE_UP as GiveUp | null }),
    milestone: Object.freeze({ holdDownMs: 0, remind: false, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    watch: Object.freeze({ holdDownMs: 0, remind: false, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
  }),
  reminders: Object.freeze({ max: 3, everyMs: 24 * HOUR_MS }),
  rate: Object.freeze({ burst: DEFAULT_RATE.burst, hourlyCap: DEFAULT_RATE.hourlyCap, windowMs: HOUR_MS }),
});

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

const isAnnouncement = ({ config }: Effects, read: EventRead): boolean => "event" in read && config.kinds[read.event.kind]?.audience === AUDIENCE.announcement;

const heldAnnouncements = (context: Effects): HeldEntry[] => heldEntries(context).filter((entry) => entry.audience === AUDIENCE.announcement);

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

/** Whether a digest of `held` goes now. Each asks the `limiter` for room itself, just before it is sent: without it the digest would be written `digested`, as an event is. */
const hasRoomFor = ({ limiter }: Pick<Effects, "limiter">, held: HeldEntry[]): boolean => held.length > 0 && limiter.hasHourlyRoom();

/**
 * Sends the digest of the asks the hourly cap held back, one line each, to the chairman's chat, once the hour has room for it.
 * @param context the messenger's effects
 */
async function flushAsks(context: Effects): Promise<Decision[]> {
  const held = heldEntries(context).filter((entry) => entry.audience !== AUDIENCE.announcement);
  if (!hasRoomFor(context, held)) return [];
  const key = `${DIGEST_KEY_PREFIX}${new Date(context.now()).toISOString()}`;
  return [await sendDigest(context, { key, audience: AUDIENCE.ask, text: composeDigest(held, context.maxText), covered: held })];
}

/**
 * Sends held announcements whole to their own destination, once the hour has room. Those that do not fit stay pending for the next digest. The line keeps what each entry
 * said, for the audit to read: an announcement that asks is flagged however it went out.
 * @param context the messenger's effects
 */
async function flushAnnouncements(context: Effects): Promise<Decision[]> {
  const held = heldAnnouncements(context);
  if (!hasRoomFor(context, held)) return [];
  const key = `${DIGEST_KEY_PREFIX}${AUDIENCE.announcement}:${new Date(context.now()).toISOString()}`;
  const { text, covered } = composeAnnouncementDigest(held, context.maxText);
  const parts = covered.map((entry) => ({ key: entry.key, text: entry.text }));
  return [await sendDigest(context, { key, audience: AUDIENCE.announcement, text, covered, parts })];
}

/** What waits for a digest, in the order of the `state` fold. A line that names no audience takes the one its key's kind declares in `config`; one with neither goes with the asks. */
function heldEntries({ state, config }: Effects): HeldEntry[] {
  return state.entries().flatMap(([key, { pending }]) => (pending === null ? [] : [{ ...pending, key, audience: pending.audience ?? config.kinds[kindOf(key)]?.audience }])).toArray();
}

const kindOf = (key: string): string => key.split(":", 1)[0];

/**
 * Sends one digest, silent only when the kind of every entry it holds is.
 * @param context the messenger's effects
 * @param digest the ledger key, the audience, the text and the entries the text holds
 * @param digest.key the digest's ledger key
 * @param digest.audience who it goes to
 * @param digest.text the message
 * @param digest.covered the entries the message holds
 * @param digest.parts what each entry of an announcements' digest said
 */
async function sendDigest(context: Effects, { key, audience, text, covered, parts }: DigestSend): Promise<Decision> {
  const silent = covered.every((entry) => context.config.kinds[kindOf(entry.key)]?.silent === true);
  const message = inFormFor(context.provider.capabilities, { text, silent, audience });
  const { status } = await attemptSend(context, message, { key, extra: { kind: "digest", covers: covered.map((entry) => entry.key), audience, ...(parts !== undefined && { parts }) } });
  return { key, action: status === STATUS.sent ? "digest-sent" : `digest-${status}` };
}


/**
 * Asks the rate limiter, then the provider.
 * @param context the messenger's effects
 * @param message the message to send
 * @param attempt the ledger key the attempt is for, and the fields the ledger line carries besides the outcome
 */
async function attemptSend(context: Effects, message: OutgoingSend, attempt: Attempted): Promise<SendResult> {
  const gate = context.limiter.tryAcquire();
  if (!gate.ok) return recordHeldBack(context, gate.reason, attempt);
  return sendOrRecordFailure(context, message, attempt);
}

function recordHeldBack({ record }: Effects, reason: "rate" | "hourly-cap", { key, extra }: Attempted): SendResult {
  const status = reason === "hourly-cap" ? STATUS.digested : STATUS.deferred;
  return { status, line: record({ key, status, reason, ...extra }) };
}

async function sendOrRecordFailure(context: Effects, message: OutgoingSend, { key, extra }: Attempted): Promise<SendResult> {
  try {
    return await sendAndRecord(context, message, { key, extra });
  } catch (error) {
    return { status: STATUS.failed, line: context.record({ key, status: STATUS.failed, error: describeError(error), ...extra }) };
  }
}

/**
 * Sends `message` by `provider`, tells the `limiter`, and has `record` write the line for `key`, with `extra`. `silent` is what the provider says it APPLIED, not what was asked: a bot
 * cannot read `disable_notification` back, so this line is the only evidence "was it silent" will ever have. A provider that returns none
 * is `null` (unknown), never `false` (loud).
 */
async function sendAndRecord({ provider, limiter, record }: Effects, message: OutgoingSend, { key, extra }: Attempted): Promise<SendResult> {
  const result = await provider.send(message);
  if (typeof result?.messageRef !== "string" || result.messageRef === "") throw new Error("provider returned no messageRef");
  limiter.noteDelivered();
  const silent = typeof result.silent === "boolean" ? result.silent : null;
  const cut = result.interrupted === true ? { interrupted: true } : {};
  return { status: STATUS.sent, line: record({ key, status: STATUS.sent, providerMessageId: result.messageRef, silent, ...cut, ...extra }) };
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

/**
 * Delivers a planned send. An ask names a row, or its kind declares why it has none, or it is refused at send, so a ticked or listed ask has a record to point at.
 * @param context the messenger's effects
 * @param event the event to deliver
 * @param plan the send the event was planned as
 */
async function deliver(context: Effects, event: MessagingEvent, plan: SendPlan): Promise<Decision> {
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
 * `event` as a voice can say it (messaging contract 1.2): its text without URLs, and no links. A text that was nothing but a link is named by its key,
 * since a provider refuses an empty one and the event would fail on every tick. The event as observed stays what is judged and fingerprinted.
 */
function spokenEvent(event: MessagingEvent): MessagingEvent {
  return { ...event, text: spokenForm(event.text) || event.key, links: [] };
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

/**
 * An announcement that asks is refused with the flag on (agent-org#1222), and the refusal names the remedy: an ask has a row and a record, an announcement has
 * neither. Written ONCE per held text and counted once in the failure ledger, under the kind the audit uses.
 */
/**
 * Refused by the audience guard, with the flag on.
 * @param effects the messenger's effects
 * @param effects.refusedBefore the held texts already refused, as key and state
 * @param effects.record writes one line to the delivery ledger
 * @param effects.onMisuse called with the refusal, for the failure ledger
 * @param event the announcement that asks
 */
function refuseAsking({ refusedBefore, record, onMisuse }: Effects, event: MessagingEvent): Decision {
  const stateHash = stateFingerprint({ state: event.text });
  if (refusedBefore.has(`${event.key}\t${stateHash}`)) return { key: event.key, action: "duplicate" };
  refusedBefore.add(`${event.key}\t${stateHash}`);
  record({
    key: event.key, status: STATUS.invalid, misuse: HALF.question, stateHash, held: excerptOf(event.text),
    error: `announcement not sent: ${JSON.stringify(event.key)} asks the chairman something, and an announcement asks nothing. Put the ask on a row with needs:chairman and a BRIEF (#3409), so it has a row and a record to be ticked against.`,
  });
  onMisuse(refusalEventOf(event.key, event.text));
  return { key: event.key, action: "invalid" };
}

/**
 * Refused BEFORE the rate limiter is asked: a kind that cannot be routed spends none of the hour's allowance.
 * @param effects the messenger's effects
 * @param effects.record writes one line to the delivery ledger
 * @param event the event refused
 * @param error why it is refused
 */
function refuse({ record }: Effects, event: MessagingEvent, error: string): Decision {
  record({ key: event.key, status: STATUS.invalid, error });
  return { key: event.key, action: "invalid" };
}

/**
 * A kind with no audience is refused, never defaulted: a default would put a message in the chairman's ask list or in a channel nobody answers, and the first sign would be a missing ask.
 * @param context the messenger's effects
 * @param event the event whose kind declares no audience
 */
function refuseUndeclared(context: Effects, event: MessagingEvent): Decision {
  return refuse(context, event, `alert not sent: kind ${JSON.stringify(event.kind)} declares no audience (ask or announcement), and the sender never defaults one`);
}

/**
 * The buttons a message carries: the event's own, on a message that still asks something, and only for a provider that draws them. A cleared notice asks
 * nothing, so it carries none: a button under it would answer a request that is already gone. The key is ABSENT (not empty) otherwise, so a provider
 * that never heard of `actions` is handed the message it always was.
 * @param event the event the message is about
 * @param plan the plan the message was made from
 * @param capabilities what the provider draws
 * @param capabilities.buttons whether the provider draws buttons
 */
export function buttonsFor(event: MessagingEvent, plan: SendPlan, capabilities: ButtonCapability): ButtonsOf {
  return plan.kind !== "cleared" && capabilities.buttons === true && event.actions.length > 0 ? { actions: [...event.actions] } : {};
}

/**
 * The words sent. The text is shortened to `maxText` BEFORE the provider sees it (a provider refuses over-length text; it does not
 * cut it), and it is the TEXT that gives way, never the links: a message that lost its link lost the one thing to act on.
 * @param event the event whose text and links are sent
 * @param plan the plan the text is made for, which sets the prefix
 * @param options the length limits of the text
 * @param options.maxText the longest text the provider takes
 * @param options.reminderMax the most reminders a row gets
 */
export function composeText(event: MessagingEvent, plan: SendPlan, { maxText, reminderMax }: TextLimits) {
  const prefix = plan.kind === "cleared" ? "Cleared: " : (plan.kind === "reminder" ? `Reminder ${plan.reminder} of ${reminderMax}: ` : "");
  const tail = event.links.length > 0 ? `\n${event.links.join("\n")}` : "";
  if (prefix.length + tail.length >= maxText) return fit(`${prefix}${event.text}${tail}`, maxText);
  return `${fit(`${prefix}${event.text}`, maxText - tail.length)}${tail}`;
}

/**
 * All the numbers are config with the design's defaults. A partial override merges per kind, so overriding the incident hold-down
 * does not silently remove the request policy.
 * @param overrides the config overrides
 * @param overrides.kinds overrides for each kind's policy, merged per kind
 * @param overrides.reminders overrides for the reminder limits
 * @param overrides.rate overrides for the rate limits
 */
export function resolveConfig(overrides: ConfigOverrides = {}) {
  const kinds = Object.fromEntries(Object.entries(DEFAULT_CONFIG.kinds).map(([kind, policy]) =>
    [kind, { ...policy, ...overrides.kinds?.[kind] }]));
  return {
    kinds,
    reminders: { ...DEFAULT_CONFIG.reminders, ...overrides.reminders },
    rate: { ...DEFAULT_CONFIG.rate, ...overrides.rate },
  };
}
