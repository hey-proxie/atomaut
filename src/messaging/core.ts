import { HALF, announcementAsks, excerptOf, refusalEventOf } from "./audit.ts";
import { askFields, createAsks, firstLineOf, refusalFor } from "./asks.ts";
import type { FailureEvent } from "../failure-ledger.ts";
import { normalizeEvent, stateFingerprint } from "./event.ts";
import type { MessagingEvent } from "./event.ts";
import { RELEASE_GIVE_UP, giveUp, planAbandonment, type GiveUp, type GiveUpPlan } from "./give-up.ts";
import { STATUS, deliveredTimestamps, deliveryLine, describeError, foldLedger, applyLine } from "./ledger.ts";
import type { KeyRecord, createLedger } from "./ledger.ts";
import { AUDIENCE, AUDIENCES } from "./provider-contract.ts";
import { createRateLimiter, DEFAULT_RATE } from "./rate-limit.ts";
import { inFormFor, spokenForm } from "./spoken.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const ELLIPSIS = "…";
const DIGEST_KEY_PREFIX = "digest:";
const DIGEST_ENTRY_LIMIT = 200;

/**
 * THE AUDIENCE GUARD (a11ign#5112, agent-org#1222): with the flag ON, `deliver()` refuses an announcement whose text asks the chairman something, before any send.
 * `announcementAsks` (`audit.ts`) is the one predicate, so the guard and the detector cannot disagree about what an ask is. OFF, nothing is refused and the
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

/** What the plan reads: the resolved numbers, and whether the provider keeps the asks' record (it can edit AND pin, so an ask is listed and need not be reminded). */
type Config = ReturnType<typeof resolveConfig> & { asksKept?: boolean };

/** `audience` is what the kind declared, carried as it was found: an undeclared one is `undefined` here and is refused where it would be sent. */
type Plan = { action: "none"; why: string; }
  | { action: "send"; kind: "first" | "update" | "reminder" | "cleared"; reminder?: number; audience?: string; }
  | { action: "withdraw"; }
  | GiveUpPlan;

/**
 * `action` is what happened: sent, reminded, updated, cleared, digested,
 * deferred, failed, withdrawn, invalid, a sentence saying a message was given up, or a `none` reason (held, duplicate, resolved-before-sent, already-cleared,
 * abandoned).
 */
type Decision = { key: string; action: string; };

/** What the messenger's effects close over, handed to the functions that make them: the provider, the ledger writer and its fold, the asks, the rate limiter and the config. */
type Effects = {
  provider: any; limiter: ReturnType<typeof createRateLimiter>; record: (fields: Record<string, unknown>) => Record<string, any>;
  state: ReturnType<typeof foldLedger>; asks: ReturnType<typeof createAsks>; config: Config; now: () => number; maxText: number;
  refusedBefore: Set<string>; refusesAskingAnnouncements: boolean; onMisuse: (event: FailureEvent) => void;
};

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
export function createMessenger({ provider, ledger, now, config: overrides, refusesAskingAnnouncements = false, onMisuse = () => {} }: {
  provider: any; ledger: ReturnType<typeof createLedger>; now: () => number; config?: Parameters<typeof resolveConfig>[0];
  refusesAskingAnnouncements?: boolean; onMisuse?: (event: FailureEvent) => void;
}) {
  const resolved = resolveConfig(overrides);
  const maxText = provider.capabilities.maxText;
  const history = ledger.read();
  const state = foldLedger(history);
  const refusedBefore = new Set(history.filter((line) => line.misuse === HALF.question).map((line) => `${line.key}\t${line.stateHash}`));
  const asks = createAsks({
    provider, history, now, noteDelivered: () => limiter.noteDelivered(), append: (fields) => record(fields),
    audienceOf: (key) => resolved.kinds[key.split(":")[0]]?.audience,
  });
  const config: Config = { ...resolved, asksKept: asks.kept };
  const limiter = createRateLimiter({
    now, ratePerSecond: provider.capabilities.ratePerSecond, burst: config.rate.burst,
    hourlyCap: config.rate.hourlyCap, windowMs: config.rate.windowMs,
  });
  for (const at of deliveredTimestamps(history)) limiter.noteDelivered(at);

  const record = (fields: Record<string, unknown>): Record<string, any> => {
    const line = ledger.append(deliveryLine({ provider: provider.id, ...fields } as Parameters<typeof deliveryLine>[0]));
    applyLine(state, line);
    asks.apply(line);
    return line;
  };
  const ctx: Effects = { provider, limiter, record, state, asks, config, now, maxText, refusedBefore, refusesAskingAnnouncements, onMisuse };

  return {
    async tick(events: unknown[]): Promise<Decision[]> {
      const decisions = await flushDigest(ctx);
      for (const raw of events) {
        const read = readEvent(raw);
        decisions.push("event" in read ? await observeOne(ctx, read.event) : recordInvalid(ctx, raw, read.error));
      }
      decisions.push(...await asks.syncList());
      return decisions;
    },
  };
}

function readEvent(raw: unknown): { event: MessagingEvent; } | { error: unknown; } {
  try {
    return { event: normalizeEvent(raw) };
  } catch (error) {
    return { error };
  }
}

/** A malformed `raw` event is a watcher bug and must be loud (`error` says why, `record` writes it), but it must not stop the well-formed ones behind it. */
function recordInvalid({ record }: Effects, raw: unknown, error: unknown): Decision {
  const rawKey = (raw as { key?: unknown } | null | undefined)?.key;
  const key = typeof rawKey === "string" ? rawKey : null;
  record({ key, status: STATUS.invalid, error: describeError(error) });
  return { key: key ?? "", action: "invalid" };
}

/**
 * Returns the ONE digest line, once the hour has room for it. The digest is one message over both audiences, so it goes to the chairman's chat, where every message could always go: splitting it by audience would change the ledger.
 * @param ctx the messenger's effects
 */
async function flushDigest(ctx: Effects): Promise<Decision[]> {
  const { state, limiter, now, maxText } = ctx;
  const held = [...state.entries()].filter(([, entry]) => entry.pending).map(([key, entry]) => ({ key, ...entry.pending }));
  if (held.length === 0 || !limiter.hasHourlyRoom()) return [];
  const key = `${DIGEST_KEY_PREFIX}${new Date(now()).toISOString()}`;
  const message = inFormFor(ctx.provider.capabilities, { text: composeDigest(held as Parameters<typeof composeDigest>[0], maxText), silent: false, audience: AUDIENCE.ask });
  const { status } = await attemptSend(ctx, key, message, { kind: "digest", covers: held.map((entry) => entry.key), audience: AUDIENCE.ask });
  return [{ key, action: status === STATUS.sent ? "digest-sent" : `digest-${status}` }];
}

/**
 * The ONE digest line for everything the hourly cap held back. When the entries do not all fit in `maxText` the last line says how
 * many more there are; every one of them is still covered by this digest, so none is lost.
 * @param entries the held-back notifications, in order
 * @param maxText the longest text the provider takes
 */
export function composeDigest(entries: { kind: string; text: string; key: string; }[], maxText: number) {
  const head = `${entries.length} notification${entries.length === 1 ? "" : "s"} held back by the hourly cap:`;
  const lines = [head];
  for (const [index, entry] of entries.entries()) {
    lines.push(digestEntryLine(entry));
    if (overflows(lines, entries.length - index - 1, maxText)) return fit([...lines.slice(0, -1), overflowLine(entries.length - index)].join("\n"), maxText);
  }
  return fit(lines.join("\n"), maxText);
}

function digestEntryLine({ kind, text }: { kind: string; text: string; }): string {
  return `- ${kind === "cleared" ? "cleared: " : ""}${fit(text.split("\n")[0], DIGEST_ENTRY_LIMIT)}`;
}

/** Whether `lines`, followed by the line saying that `after` more are left, is longer than `maxText` */
function overflows(lines: string[], after: number, maxText: number): boolean {
  const trailer = after > 0 ? [overflowLine(after)] : [];
  return [...lines, ...trailer].join("\n").length > maxText;
}

function overflowLine(count: number): string {
  return `${ELLIPSIS}and ${count} more (see the delivery log)`;
}

function fit(body: string, maxText: number): string {
  return body.length <= maxText ? body : `${body.slice(0, Math.max(0, maxText - 1))}${ELLIPSIS}`;
}

/**
 * Asks the rate limiter, then the provider.
 * @param ctx the messenger's effects
 * @param key the ledger key the attempt is for
 * @param message the message to send
 * @param extra the fields the ledger line carries besides the outcome
 */
async function attemptSend(ctx: Effects, key: string, message: Record<string, any>, extra: Record<string, unknown>): Promise<{ status: string; line: Record<string, any>; }> {
  const gate = ctx.limiter.tryAcquire();
  if (!gate.ok) return recordHeldBack(ctx, gate.reason, { key, extra });
  return sendOrRecordFailure(ctx, message, { key, extra });
}

type Attempted = { key: string; extra: Record<string, unknown>; };
type SendResult = { status: string; line: Record<string, any>; };

function recordHeldBack({ record }: Effects, reason: "rate" | "hourly-cap", { key, extra }: Attempted): SendResult {
  const status = reason === "hourly-cap" ? STATUS.digested : STATUS.deferred;
  return { status, line: record({ key, status, reason, ...extra }) };
}

async function sendOrRecordFailure(ctx: Effects, message: Record<string, any>, { key, extra }: Attempted): Promise<SendResult> {
  try {
    return await sendAndRecord(ctx, message, { key, extra });
  } catch (error) {
    return { status: STATUS.failed, line: ctx.record({ key, status: STATUS.failed, error: describeError(error), ...extra }) };
  }
}

/**
 * Sends `message` by `provider`, tells the `limiter`, and has `record` write the line for `key`, with `extra`. `silent` is what the provider says it APPLIED, not what was asked: a bot
 * cannot read `disable_notification` back, so this line is the only evidence "was it silent" will ever have. A provider that returns none
 * is `null` (unknown), never `false` (loud).
 */
async function sendAndRecord({ provider, limiter, record }: Effects, message: Record<string, any>, { key, extra }: Attempted): Promise<SendResult> {
  const result = await provider.send(message);
  if (typeof result?.messageRef !== "string" || result.messageRef === "") throw new Error("provider returned no messageRef");
  limiter.noteDelivered();
  const silent = typeof result.silent === "boolean" ? result.silent : null;
  const cut = result.interrupted === true ? { interrupted: true } : {};
  return { status: STATUS.sent, line: record({ key, status: STATUS.sent, providerMessageId: result.messageRef, silent, ...cut, ...extra }) };
}

/**
 * Plans and acts on one observed event. A held or duplicate observation writes no line: it is not an attempt, and repeated ticks must not write one line each.
 * @param ctx the messenger's effects
 * @param event the observed event
 */
async function observeOne(ctx: Effects, event: MessagingEvent): Promise<Decision> {
  const { state, now, config, record } = ctx;
  const plan = planNotification(event, state.get(event.key), now(), config);
  if (plan.action === "none") return { key: event.key, action: plan.why };
  if (plan.action === "give-up") return giveUp(ctx, event, plan);
  if (plan.action === "withdraw") {
    record({ key: event.key, status: STATUS.withdrawn, kind: "withdrawn" });
    return { key: event.key, action: "withdrawn" };
  }
  return deliver(ctx, event, plan);
}

/**
 * What to do about one observed event. Pure: the same inputs always give the same plan.
 *
 * `record` is what the ledger says about this key. A plan to send carries the audience its kind declared.
 * @param event the observed event
 * @param record what the ledger says about its key, if anything
 * @param nowMs the current time, in epoch milliseconds
 * @param config the resolved numbers, and whether the provider keeps the asks' record
 */
export function planNotification(event: MessagingEvent, record: KeyRecord | undefined, nowMs: number, config: Config): Plan {
  const plan = planWhatToDo(event, record, nowMs, config);
  return plan.action === "send" ? { ...plan, audience: config.kinds[event.kind].audience } : plan;
}

/**
 * A stale observation of an episode that already ended is not a recurrence, and a new episode waits out its kind's hold-down, so a problem that clears in time is never announced.
 * @param event the observed event
 * @param record what the ledger says about its key, if anything
 * @param nowMs the current time, in epoch milliseconds
 * @param config the resolved numbers
 */
function planWhatToDo(event: MessagingEvent, record: KeyRecord | undefined, nowMs: number, config: Config): Plan {
  const open = record?.open ?? false;
  const clearedAt = record?.clearedAt ?? null;
  if (!open && clearedAt !== null && event.firstSeenAt <= clearedAt) return { action: "none", why: "already-cleared" };
  if (event.resolved) return planResolution(record, { open });
  const policy = config.kinds[event.kind];
  if (!open) return planAbandonment(record, policy.giveUp, nowMs) ?? planFirstSend(event, policy, nowMs);
  if (record && record.stateHash !== stateFingerprint(event)) return { action: "send", kind: "update" };
  return planReminder(record, policy, nowMs, config);
}

function planFirstSend({ firstSeenAt }: MessagingEvent, { holdDownMs }: { holdDownMs: number; }, nowMs: number): Plan {
  return nowMs - firstSeenAt < holdDownMs ? { action: "none", why: "held" } : { action: "send", kind: "first" };
}

/**
 * Resolved before the chairman was told anything, it tells him nothing: that is the point of the hold-down. If only an unsent digest names it, the event is withdrawn, since a cleared for something he never saw would be noise and the digest must stop naming it.
 * @param record what the ledger says about its key, if anything
 * @param state whether the event is open, and so was told
 * @param state.open whether the chairman was told and the episode is still open
 */
function planResolution(record: KeyRecord | undefined, { open }: { open: boolean; }): Plan {
  if (!open) return { action: "none", why: "resolved-before-sent" };
  return record?.pending ? { action: "withdraw" } : { action: "send", kind: "cleared" };
}

/**
 * A kept ask is listed in the pinned message rather than reminded, since a second message a day would be the growth the list replaces. Otherwise reminders stop at the maximum and then silence lasts until the state changes, and a release, milestone or watch is a fact rather than a condition, so it is told once and never reminded.
 * @param record what the ledger says about the key, if anything
 * @param policy the kind's policy
 * @param policy.remind whether the kind is reminded at all
 * @param policy.audience who the kind is for, when declared
 * @param nowMs the current time, in epoch milliseconds
 * @param config the resolved numbers, and whether the provider keeps the asks' record
 */
function planReminder(record: KeyRecord | undefined, policy: { remind: boolean; audience?: string; }, nowMs: number, config: Config): Plan {
  if (config.asksKept === true && policy.audience === AUDIENCE.ask) return { action: "none", why: "listed" };
  if (!record || !policy.remind || record.reminders >= config.reminders.max) return { action: "none", why: "duplicate" };
  if (nowMs - record.lastNotifiedAt < config.reminders.everyMs) return { action: "none", why: "duplicate" };
  return { action: "send", kind: "reminder", reminder: record.reminders + 1 };
}

/**
 * Delivers a planned send. An ask names a row, or its kind declares why it has none, or it is refused at send, so a ticked or listed ask has a record to point at.
 * @param ctx the messenger's effects
 * @param event the event to deliver
 * @param plan the send the event was planned as
 */
async function deliver(ctx: Effects, event: MessagingEvent, plan: Extract<Plan, { action: "send"; }>): Promise<Decision> {
  const { audience } = plan;
  const { config, provider, refusesAskingAnnouncements } = ctx;
  if (audience === undefined || !AUDIENCES.includes(audience)) return refuseUndeclared(ctx, event);
  if (refusesAskingAnnouncements && audience === AUDIENCE.announcement && announcementAsks(event.key, event.text)) return refuseAsking(ctx, event);
  const policy = config.kinds[event.kind]; const asked = audience === AUDIENCE.ask;
  const refusal = asked ? refusalFor({ key: event.key, rowLess: policy.rowLess }) : null;
  if (refusal !== null) return refuse(ctx, event, refusal);
  const told = provider.capabilities.spoken === true ? spokenEvent(event) : event;
  if (asked && plan.kind === "cleared") { const ticked = await tickInPlace(ctx, told); if (ticked !== null) return ticked; }
  return sendMessage({ ctx, event, plan, told, audience });
}

type SendBound = Readonly<{ ctx: Effects; event: MessagingEvent; plan: Extract<Plan, { action: "send"; }>; told: MessagingEvent; audience: string; }>;

type LedgerExtraBound = Readonly<{ ctx: Effects; event: MessagingEvent; plan: Extract<Plan, { action: "send"; }>; told: MessagingEvent; text: string; asked: boolean; }>;

/**
 * Sends one message for an event. A cleared notice replies under the message it clears, except in the one-way channel, where it stands alone and carries the text saying what it clears. With one destination, an announcement is in the chairman's chat and threads as it always did.
 * @param options the messenger's effects, the event, its plan, the spoken form of it and its audience
 * @param options.ctx the messenger's effects
 * @param options.event the event as observed
 * @param options.plan the plan the message was made from
 * @param options.told the event as it is said, which a voice may read differently
 * @param options.audience who the message is for
 */
async function sendMessage({ ctx, event, plan, told, audience }: SendBound): Promise<Decision> {
  const { state, maxText, config, provider } = ctx;
  const policy = config.kinds[event.kind];
  const known = state.get(event.key);
  const text = composeText(told, plan, maxText, config.reminders.max);
  const toChannel = audience === AUDIENCE.announcement && (provider.capabilities.destinations ?? 1) >= AUDIENCES.length;
  const repliesUnderOriginal = !toChannel && plan.kind === "cleared" && provider.capabilities.replies && known?.messageRef;
  const message = { text, silent: policy.silent, audience, replyTo: repliesUnderOriginal ? known.messageRef : undefined, ...buttonsFor(event, plan, provider.capabilities) };
  const extra = ledgerExtra({ ctx, event, plan, told, text, asked: audience === AUDIENCE.ask });
  const { status } = await attemptSend(ctx, event.key, message, extra);
  return { key: event.key, action: status === STATUS.sent ? { first: "sent", update: "updated", reminder: "reminded", cleared: "cleared" }[plan.kind] : status };
}

/**
 * The fields a delivery line carries besides its key. The ledger keeps the text AS SENT: what the chairman was shown is the one thing a later reading must not have to rebuild. An ask also keeps its record (`asks.ts`): which ask, which row, and for a clearing the outcome it ended with.
 * @param options the messenger's effects, the event, its plan, the spoken form, the text sent and whether it asks
 * @param options.ctx the messenger's effects
 * @param options.event the event as observed
 * @param options.plan the plan the message was made from
 * @param options.told the event as it is said
 * @param options.text the text as sent
 * @param options.asked whether the message asks the chairman something
 */
function ledgerExtra({ ctx, event, plan, told, text, asked }: LedgerExtraBound) {
  const { asks, config } = ctx;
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
 * @param ctx the messenger's effects
 * @param event the event whose kind declares no audience
 */
function refuseUndeclared(ctx: Effects, event: MessagingEvent): Decision {
  return refuse(ctx, event, `alert not sent: kind ${JSON.stringify(event.kind)} declares no audience (ask or announcement), and the sender never defaults one`);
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
export function buttonsFor(event: MessagingEvent, plan: Extract<Plan, { action: "send"; }>, capabilities: { buttons?: boolean; }): { actions?: { label: string; data: string; }[]; } {
  return plan.kind !== "cleared" && capabilities.buttons === true && event.actions.length > 0 ? { actions: [...event.actions] } : {};
}

/**
 * The words sent. The text is shortened to `maxText` BEFORE the provider sees it (a provider refuses over-length text; it does not
 * cut it), and it is the TEXT that gives way, never the links: a message that lost its link lost the one thing to act on.
 * @param event the event whose text and links are sent
 * @param plan the plan the text is made for, which sets the prefix
 * @param maxText the longest text the provider takes
 * @param reminderMax the most reminders a row gets
 */
export function composeText(event: MessagingEvent, plan: Extract<Plan, { action: "send"; }>, maxText: number, reminderMax: number) {
  const prefix = plan.kind === "cleared" ? "Cleared: " : plan.kind === "reminder" ? `Reminder ${plan.reminder} of ${reminderMax}: ` : "";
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
export function resolveConfig(overrides: { kinds?: Record<string, object>; reminders?: object; rate?: object; } = {}) {
  const kinds = Object.fromEntries(Object.entries(DEFAULT_CONFIG.kinds).map(([kind, policy]) =>
    [kind, { ...policy, ...(overrides.kinds?.[kind] ?? {}) }]));
  return {
    kinds,
    reminders: { ...DEFAULT_CONFIG.reminders, ...overrides.reminders },
    rate: { ...DEFAULT_CONFIG.rate, ...overrides.rate },
  };
}
