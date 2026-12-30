import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import type { DigestEntry, DigestPart } from "./answers/digest-text.types.ts";
import type { createAsks } from "./asks/asks.ts";
import type { resolveConfig } from "./core/config.ts";
import type { GiveUpPlan } from "./core/give-up.types.ts";
import type { createRateLimiter } from "./core/rate-limit.ts";
import type { createLedger, foldLedger } from "./ledger/ledger.ts";
import type { KeyRecord, LedgerLine } from "./ledger/ledger.types.ts";
import type { MessagingProvider } from "./providers/provider-contract.types.ts";
import type { MessagingEvent } from "./watch/event.types.ts";

/** What the plan reads: the resolved numbers, and whether the provider keeps the asks' record (it can edit AND pin, so an ask is listed and need not be reminded). */
export type Config = ReturnType<typeof resolveConfig> & { asksKept?: boolean };

/** `audience` is what the kind declared, carried as it was found: an undeclared one is `undefined` here and is refused where it would be sent. */
export type Plan =
  GiveUpPlan | { action: "none"; why: string } | { action: "send"; kind: "first" | "update" | "reminder" | "cleared"; reminder?: number; audience?: string } | { action: "withdraw" };

/** A plan to send, which is what a delivery is made from. */
export type SendPlan = Extract<Plan, { action: "send" }>;

/**
 * `action` is what happened: sent, reminded, updated, cleared, digested,
 * deferred, failed, withdrawn, invalid, digest-sent or digest- and a status (a digest's own key, one for each audience), a sentence saying a message was given up, or a `none` reason (held, held-back,
 * duplicate, resolved-before-sent, already-cleared, abandoned).
 */
export type Decision = { key: string; action: string };

/** What a messenger is built from: the provider, the ledger, the clock and the overrides. */
export type MessengerOptions = {
  provider: MessagingProvider;
  ledger: ReturnType<typeof createLedger>;
  now: () => number;
  config?: Parameters<typeof resolveConfig>[0];
  refusesAskingAnnouncements?: boolean;
  onMisuse?: (event: FailureEvent) => void;
};

/** What the messenger's effects close over, handed to the functions that make them: the provider, the ledger writer and its fold, the asks, the rate limiter and the config. */
export type Effects = {
  provider: MessagingProvider;
  limiter: ReturnType<typeof createRateLimiter>;
  record: (fields: Record<string, unknown>) => LedgerLine;
  state: ReturnType<typeof foldLedger>;
  asks: ReturnType<typeof createAsks>;
  config: Config;
  now: () => number;
  maxText: number;
  refusedBefore: Set<string>;
  refusesAskingAnnouncements: boolean;
  onMisuse: (event: FailureEvent) => void;
};

/** One attempt to send: the ledger key it is for and the fields its ledger line carries besides the outcome. */
export type Attempted = { key: string; extra: Record<string, unknown> };

/** One entry waiting for a digest, with the audience whose digest it goes in. */
export type HeldEntry = DigestEntry & { audience?: string };

/** One digest to send: its ledger key, its audience, its text and the entries the text holds. */
export type DigestSend = { key: string; audience: string; text: string; covered: HeldEntry[]; parts?: DigestPart[] };

/** One raw event of a tick and what reading it gave. */
export type Observation = { raw: unknown; read: EventRead };

/** Whether something holds of one observation. */
export type ObservationTest = (observation: Observation) => boolean;

/** What a send wrote: its status and the ledger line it wrote. */
export type SendResult = { status: string; line: LedgerLine };

/** What a message is sent for: the messenger's effects, the event, its plan, the spoken form of the event and its audience. */
export type SendBound = Readonly<{ context: Effects; event: MessagingEvent; plan: SendPlan; told: MessagingEvent; audience: string }>;

/** What the fields of a delivery line are made from: the messenger's effects, the event, its plan, the spoken form and the text sent. */
export type LedgerExtraBound = Readonly<{ context: Effects; event: MessagingEvent; plan: SendPlan; told: MessagingEvent; text: string; asked: boolean }>;

/** The result of reading one raw event: the event, or the error that said it is malformed. */
export type EventRead = { event: MessagingEvent } | { error: unknown };

/** What the ledger writer is built from: the ledger, the provider, the fold of the ledger and the asks. */
export type LedgerWriterSite = {
  ledger: ReturnType<typeof createLedger>;
  provider: Effects["provider"];
  state: ReturnType<typeof foldLedger>;
  asks: ReturnType<typeof createAsks>;
};

/** What the rate limiter is built from: the provider's rate, the config and the history of the ledger. */
export type LimiterSite = {
  provider: Effects["provider"];
  config: Config;
  now: () => number;
  history: ReturnType<ReturnType<typeof createLedger>["read"]>;
};

/** What one event's plan is made from: the event, what the ledger says about its key, the time and the config. */
export type PlanSite = { event: MessagingEvent; record: KeyRecord | undefined; nowMs: number; config: Config };

/** The time and the config a plan is made at. */
export type PlanTiming = { nowMs: number; config: Config };

/** The hold-down a kind waits out before its first send. */
export type HoldDown = { holdDownMs: number };

/** Whether an episode is still open, which is whether the chairman was told of it. */
export type OpenState = { open: boolean };

/** What a reminder is planned from: the key's record, the kind's policy, the time and the config. */
export type ReminderSite = { record: KeyRecord | undefined; policy: { remind: boolean; audience?: string }; nowMs: number; config: Config };

/** The buttons a message carries, if any. */
export type ButtonsOf = { actions?: { label: string; data: string }[] };

/** What the provider draws, as far as buttons go. */
export type ButtonCapability = { buttons?: boolean };

/** The limits a message's text is shortened to. */
export type TextLimits = { maxText: number; reminderMax: number };

/** The overrides a messenger's config may take: each kind's policy, the reminder limits and the rate limits. */
export type ConfigOverrides = { kinds?: Record<string, object>; reminders?: object; rate?: object };

/** What a provider's `send` is handed. */
export type OutgoingSend = Parameters<MessagingProvider["send"]>[0];
